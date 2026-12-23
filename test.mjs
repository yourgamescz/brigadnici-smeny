import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import assert from "node:assert/strict";
import { assets } from "./build.mjs";

const {default:worker} = await import("./dist/server/index.js");
const RealDate = Date;
const fixtureNow = Date.parse("2026-12-22T12:00:00Z");
globalThis.Date = class extends RealDate {
  constructor(...args) { super(...(args.length ? args : [fixtureNow])); }
  static now() { return fixtureNow; }
};
const db = new DatabaseSync(":memory:");
for (const name of ["0000_email_login","0001_schedule","0002_email_identity"]) db.exec(readFileSync("drizzle/"+name+".sql","utf8"));
const DB={
  prepare(sql){return {bind(...values){
    const query=db.prepare(sql);
    return {first:()=>query.get(...values),run:()=>query.run(...values)};
  }}},
  batch(statements) {
    db.exec("BEGIN");
    try {
      const results = statements.map(statement=>statement.run());
      db.exec("COMMIT");
      return results;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
};
const env={DB,TEST_SKIP_AVAILABILITY_WINDOW:"yes",ROSTER_SECONDARY_EMAIL:"account@example.invalid",RESEND_API_KEY:"example",TEST_LOGIN_EMAIL:"trial@example.invalid"};
let code;
const mails=[];
globalThis.fetch=async (_,options)=>{
  const mail=JSON.parse(options.body);
  if(!options.headers["Idempotency-Key"].startsWith("roster-trial/")){
    mails.push(mail);
    return {ok:true};
  }
  code=mail.text.match(/[0-9]{6}/)[0];
  return {ok:true};
};
const origin="https://test.invalid";
function call(data,cookie="",path="/api/schedule",extra={}){
  const headers={cookie,origin,"Content-Type":"application/json",...extra};
  return worker.fetch(new Request(origin+path,{headers,method:data?"POST":"GET",body:JSON.stringify(data)}),env);
}
async function login(){
  db.exec("DELETE FROM login_codes");
  const {challenge}=await (await call({email:env.TEST_LOGIN_EMAIL},"","/api/trial/code")).json();
  const response=await call({challenge,code},"","/api/trial/verify");
  return response.headers.get("set-cookie").split(";")[0];
}
const phone=await login(), desktop=await login();
assert.equal((await call()).status,401);
// Identity comes only from the session. Headers of a former hosting gateway must not grant anything.
const forged={"oai-authenticated-user-id":"test","oai-authenticated-user-email":env.TEST_LOGIN_EMAIL};
for(const path of ["/api/schedule","/api/mine"]) assert.equal((await call(undefined,"",path,forged)).status,401);
const read=async cookie=>(await call(undefined,cookie)).json();
const day="2027-01-15", times={day,start:"08:00",end:"15:00"};
async function write(cookie,action,data={},status=200){
  const {revision}=await read(cookie);
  const result=await call({revision,action,...data},cookie,["availability","withdraw","absence","accept","requestOffer","withdrawOffer"].includes(action)?"/api/mine":"/api/schedule");
  assert.equal(result.status,status,await result.clone().text());
  return result.json();
}
await write(phone,"availability",{...times,day:"2027-02-29"},400);
assert.equal(mails.length,0);
assert.equal((await write(phone,"availability",{...times,email:"other@example.invalid"})).notification,"sent");
assert.equal(mails.length,1);
assert.match(mails[0].subject,/Vedoucí .*08:00–15:00/);
assert.match(mails[0].text,/pohled=vedouci&den=2027-01-15/);
const slot=(await read(desktop)).availability[0];
await write(desktop,"shift",{...times,id:slot.id,revision:0},409);
await write(desktop,"shift",{...times,id:slot.id,end:"16:00"},400);
await write(desktop,"shift",{...times,id:slot.id,end:"13:00"});
assert.equal(mails.length,2);
assert.match(mails[1].subject,/Brigádník .*08:00–13:00/);
assert.match(mails[1].text,/pohled=brigadnik&den=2027-01-15/);
for (const mail of mails) assert.deepEqual(mail.to,[env.TEST_LOGIN_EMAIL]);
const shift=(await read(phone)).shifts[0];
const id=shift.id;
assert.equal(shift.end-shift.start,300);
await write(phone,"actual",{...times,id,end:"12:30"});
assert.equal((await read(desktop)).shifts[0].actual.end,750);
await write(desktop,"clearActual",{id});
for(const note of ["","   ",null,"a".repeat(251)]) await write(phone,"absence",{id,note},400);
assert.equal(mails.length,2);
const missing=await write(phone,"absence",{id,note:"private note"});
assert.equal(missing.notification,"sent");
assert.deepEqual(mails[2].to,[env.TEST_LOGIN_EMAIL]);
assert.match(mails[2].subject,/Žádost o zrušení směny .*08:00–13:00/);
assert.ok(mails[2].text.includes("den=2027-01-15&vypadek="+id));
assert.ok(mails[2].text.includes("private note"));
assert.match(mails[2].text,/Obsazenost dne: 1\/4/);
assert.ok(!missing.requests);
assert.ok(!missing.replacements && !missing.members);
const pending=await read(desktop);
assert.equal(pending.shifts[0].status,"confirmed");
assert.equal(pending.replacements[id],undefined);
const requestId=pending.shifts[0].pending;
assert.ok(requestId);
await write(phone,"absence",{id,note:"again"},400);
await write(desktop,"remove",{id},400);
await write(desktop,"actual",{id,...times},400);
await write(desktop,"grantCancellation",{id,requestId:"stale"},400);
await write(desktop,"grantCancellation",{id,requestId});
assert.deepEqual((await read(desktop)).replacements[id],[]);
assert.equal((await read(desktop)).shifts[0].status,"open");
await write(phone,"accept",{id},400);
const removedOffer=await write(desktop,"remove",{id});
assert.ok(!removedOffer.shifts.some(s=>s.id===id));
assert.equal((await (await call(undefined,phone,"/api/mine")).json()).outcomes,undefined);
assert.equal((await read(phone)).shifts.length,0);
console.log("Two sessions, schedule sync, validation, conflict, hours, absence and removal OK");
import vm from "node:vm";
for (const mode of ["vedouci","brigadnik"]) {
  const handlers={};
  const view={classList:{toggle(){}},querySelector:()=>null,addEventListener(type,fn){handlers[type]=fn}};
  const document={querySelector:()=>view,addEventListener(){}};
  const context={document,history:{replaceState(){}},location:{search:"?pohled="+mode+"&den="+shift.day},URLSearchParams,AbortSignal,window:document,setInterval(){},fetch:async()=>({ok:true,json:async()=>({revision:1,shifts:[shift],availability:[]})})};
  vm.runInNewContext(assets["app.js"],context);
  await new Promise(resolve=>setImmediate(resolve));
  assert.match(view.innerHTML,/5 h/);
  assert.match(view.innerHTML,/08:00–13:00/);
  if(mode==="vedouci"){
    assert.doesNotMatch(view.innerHTML.split("manager-detail")[0],/08:00–13:00/);
    assert.match(view.innerHTML.split("manager-detail")[1],/Balení/);
  }
  if(mode==="brigadnik"){
    assert.match(view.innerHTML,/Nejbližší potvrzená směna/);
    const next=vm.runInNewContext(`
      nextConfirmedShift([
        {day:"2027-01-15",start:480,end:780,status:"confirmed"},
        {day:"2027-01-16",start:480,end:780,status:"open"},
        {day:"2027-02-01",start:540,end:840,status:"confirmed",duty:"labels"}
      ],"2027-01-15","13:00").day`,context);
    assert.equal(next,"2027-02-01");
    const correction=vm.runInNewContext(`workerMonthHours([{
      day:"2027-01-15",start:480,end:900,reported:{start:480,end:900},
      actual:{start:480,end:870},approved:true,actualReason:"Směna skončila dřív."
    }])`,context);
    assert.match(correction,/Odpracováno<strong>7 h/);
    assert.match(correction,/Schváleno<strong>6,5 h/);
    assert.match(correction,/Původní zápis.*08:00–15:00/s);
    assert.match(correction,/Schválený čas.*08:00–14:30/s);
    assert.match(correction,/Směna skončila dřív/);

    vm.runInNewContext(`state.crew={
      "2027-01-15":{people:[{name:"Test A",duties:["packing"]}],packing:1,limit:4,openings:{labels:1}},
      "2027-01-16":{people:[{name:"Test B",duties:["returns"]}],packing:0,limit:0,openings:{returns:1}}
    };draw()`,context);
    assert.match(view.innerHTML,/Potvrzení na směně · 1/);
    assert.match(view.innerHTML,/Test A/);
    assert.doesNotMatch(view.innerHTML,/Test B/);
    handlers.click({target:{closest:()=>({hasAttribute:()=>false,dataset:{pick:"2027-01-16"}})}});
    assert.match(view.innerHTML,/Test B/);
    assert.doesNotMatch(view.innerHTML,/Test A/);
    assert.equal(vm.runInNewContext("draft.size",context),0);
    handlers.click({target:{closest:()=>({hasAttribute:()=>false,dataset:{action:"toggleDraftDay",id:"2027-01-16"}})}});
    assert.equal(vm.runInNewContext("draft.size",context),1);

  }

}
await write(desktop,"shift",times);
assert.equal(mails.length,3);
globalThis.fetch=async()=>{throw new Error("offline")};
assert.equal((await write(phone,"availability",{...times,day:"2027-01-16"})).notification,"failed");
assert.equal((await read(desktop)).availability[0].day,"2027-01-16");
console.log("Both notifications, recipient, time, links, duplicate prevention and offline save OK");
const batch=[];
globalThis.fetch=async (_,options)=>{batch.push(JSON.parse(options.body));return {ok:true}};
const entries=Array.from({length:28},(_,i)=>({...times,day:"2027-02-"+String(i+1).padStart(2,"0")}));
const baseline=await read(phone);
for (const invalid of [[],[entries[0],{...entries[1],start:""}],[entries[0],{...entries[1],end:"07:00"}],[entries[0],entries[0]],[entries[0],{...times,day:"2027-01-16"}]]) {
  await write(phone,"availability",{entries:invalid},400);
  assert.deepEqual(await read(desktop),baseline);
}
assert.equal(batch.length,0);
entries.push({day:"2027-03-01",start:"13:30",end:"17:00"});
await write(phone,"availability",{entries});
assert.equal(batch.length,1);
assert.equal((await read(desktop)).availability.length,baseline.availability.length+29);
assert.equal(batch[0].text.match(/08:00–15:00/g).length,28);
assert.match(batch[0].text,/13:30–17:00/);
assert.match(batch[0].text,/den=2027-02-01/);
console.log("29 days across two months, one digest, invalid batches fully rejected OK");
{
  const view={classList:{toggle(){}},addEventListener(){}};
  const document={querySelector:()=>view,addEventListener(){}};
  const context=vm.createContext({document,history:{replaceState(){}},location:{search:"?pohled=brigadnik"},URLSearchParams,AbortSignal,window:document,setInterval(){},fetch:async()=>({ok:true,json:async()=>({revision:1,shifts:[],availability:[]})})});
  const run=source=>vm.runInContext(source,context);
  run(assets["app.js"]);
  await new Promise(resolve=>setImmediate(resolve));
  run('for(const day of ["2027-01-30","2027-02-02"]) draft.set(day,{day,start:"",end:""}); draw()');
  assert.match(view.innerHTML,/Použít pro všechny dny \(2\)/);
  assert.equal(run('sharedTime.start="08:00"; applySharedTime()'),false);
  assert.equal(run('sharedTime.end="07:00"; applySharedTime()'),false);
  assert.equal(run('sharedTime.end="14:00"; applySharedTime()'),true);
  assert.equal(run('ordered().every(e=>e.start==="08:00" && e.end==="14:00" && !problem(e))'),true);
  run('draft.get("2027-02-02").end="12:30";draw()');
  assert.equal(run('ordered().map(e=>e.end).join(",")'),"14:00,12:30");
  assert.equal(run('sharedTime.end'),"14:00");
  assert.equal(run('state.availability.length'),0);
  console.log("Shared times, separate overrides, validation and unsent draft OK");
}
{
  const before=await read(desktop);
  const review=before.availability.filter(a=>a.day>="2027-02-01");
  const input=review.map((a,i)=>({id:a.id,start:entries[i].start,end:entries[i].end}));
  input[1].start="09:30";
  input[1].end="12:45";
  for(const bad of [[],[input[0],input[0]],[input[0],{...input[1],end:"16:30"}],[input[0],{...input[1],start:""}]]) {
    await write(desktop,"approve",{entries:bad},400);
    assert.deepEqual(await read(phone),before);
  }
  assert.equal(batch.length,1);
  const view={classList:{toggle(){}},addEventListener(){}};
  const document={querySelector:()=>view,addEventListener(){}};
  const context=vm.createContext({document,history:{replaceState(){}},location:{search:"?pohled=vedouci"},URLSearchParams,AbortSignal,window:document,setInterval(){},fetch:async()=>({ok:true,json:async()=>before})});
  const run=source=>vm.runInContext(source,context);
  run(assets["app.js"]);
  await new Promise(resolve=>setImmediate(resolve));
  assert.match(view.innerHTML,/Potvrdit všechny směny \(30\)/);
  run('reviewRows()[0].e.selected=false;reviewRows()[2].e.start="09:30";reviewRows()[2].e.end="12:45";draw()');
  assert.match(view.innerHTML,/Potvrdit vybrané směny \(29\) · 195,75 h/);
  assert.equal(run('reviewRows()[2].e.end="17:00";approvalSummary(reviewRows()).invalid'),true);
  run('const original=state; state={...state,members:[{id:"fixture-a",name:"Test A"},{id:"fixture-b",name:"Test B"}],availability:state.availability.slice(0,2).map((a,i)=>({...a,id:"group-"+i,worker:i?"fixture-b":"fixture-a"}))};draw()');
  assert.match(view.innerHTML,/data-worker="fixture-a"/);
  assert.match(view.innerHTML,/data-worker="fixture-b"/);
  assert.equal((view.innerHTML.match(/Potvrdit všechny směny \(1\)/g)||[]).length,2);
  assert.doesNotMatch(view.innerHTML,/Potvrdit všechny směny \(2\)/);
  assert.match(run('const slot=reviewRows()[0];packingProjection(slot.a,{...slot.e,duty:"labels"})'),/Štítky \+1/);
  assert.doesNotMatch(run('packingProjection(slot.a,{...slot.e,duty:"labels",selected:false})'),/Štítky \+1/);
  assert.equal(run(`state={...state,shifts:[{worker:"fixture-a",status:"confirmed",day:"2027-01-05",actual:{start:0,end:4500}}]};
    month="2027-01";internalCounters({id:"fixture-a",hourlyRate:170}).monthAlert`),true);
  assert.equal(run(`internalCounters({id:"fixture-a"}).monthAlert`),true);
  assert.equal(run(`internalCounters({id:"fixture-a"}).yearAlert`),false);
  const dayGroups=run(`selectedDay="2027-01-05";groupedDayShifts([
    {id:"packing-shift",day:selectedDay,status:"confirmed",worker:"fixture-a",start:480,end:750},
    {id:"labels-shift",day:selectedDay,status:"confirmed",worker:"fixture-b",start:480,end:750,duty:"labels"}
  ])`);
  assert.match(dayGroups,/Balení \(1\).*Štítky \(1\).*Vratky \(0\)/s);
  assert.equal((dayGroups.match(/<summary>Upravit<\/summary>/g)||[]).length,2);
  run("state=original");
  await write(desktop,"approve",{entries:input});
  const after=await read(phone);
  assert.equal(after.revision,before.revision+1);
  assert.deepEqual(after.availability,before.availability.filter(a=>a.day<"2027-02-01"));
  assert.equal(after.shifts.length,before.shifts.length+29);
  assert.equal(after.shifts.find(s=>s.day==="2027-02-02").end,765);
  assert.equal(batch.length,2);
  assert.match(batch[1].subject,/Potvrzené směny · 29 směn/);
  assert.match(batch[1].text,/09:30–12:45/);
  assert.equal(batch[1].text.match(/08:00–15:00/g).length,27);
  await write(desktop,"approve",{revision:before.revision,entries:input},409);
  assert.equal(batch.length,2);
  console.log("Manager review, edited duration, skip, atomic approval, digest, stale requests OK");
}
for (const path of ["/","/prihlaseni"]) {
  const page=await (await call(undefined,phone,path)).text();
  assert.match(page,/aria-label="YourGames.cz"/);
  assert.match(page,/href="\/yourgames.webp"/);
}
const logo=await call(undefined,phone,"/yourgames.webp");
assert.equal(logo.headers.get("Content-Type"),"image/webp");
assert.deepEqual(Buffer.from(await logo.arrayBuffer()),readFileSync("web/yourgames.webp"));
globalThis.fetch=async (_,options)=>{
  const mail=JSON.parse(options.body);
  assert.deepEqual(mail.to,[env.ROSTER_SECONDARY_EMAIL]);
  code=mail.text.match(/[0-9]{6}/)[0];
  return {ok:true};
};
const challenge=(await (await call({email:" Account@example.invalid "},"","/api/trial/code")).json()).challenge;
const verified=await call({challenge,code},"","/api/trial/verify");
assert.equal((await call({challenge,code},"","/api/trial/verify")).status,400);
const managerCookie=verified.headers.get("set-cookie").split(";")[0];
assert.deepEqual(await read(managerCookie),await read(phone));
console.log("Shared private roster, second manager with own code and forged identity rejection OK");
{
  // Unknown addresses are told to ask for a registration link. No e-mail is sent and the address is not stored.
  const sent=[];
  const previousFetch=globalThis.fetch;
  globalThis.fetch=async(_,options)=>{sent.push(JSON.parse(options.body));code=sent.at(-1).text.match(/[0-9]{6}/)[0];return {ok:true}};
  const ask=(email,extra)=>call({email},"","/api/trial/code",extra);
  db.exec("DELETE FROM login_codes");
  assert.equal((await ask("stranger@example.invalid")).status,403);
  env.STAFF_LOGIN_ENABLED="yes";
  for(let i=0;i<2;i++) {
    const unknown=await ask("stranger@example.invalid");
    assert.equal(unknown.status,404);
    assert.match((await unknown.json()).error,/požádej vedoucího o registrační odkaz/);
  }
  assert.equal(db.prepare("SELECT COUNT(*) n FROM login_codes WHERE used=0 OR email LIKE '%@%'").get().n,0);
  const known=await ask(env.TEST_LOGIN_EMAIL);
  assert.equal(known.status,200);
  assert.deepEqual(sent.map(mail=>mail.to[0]),[env.TEST_LOGIN_EMAIL]);
  assert.equal((await ask(env.TEST_LOGIN_EMAIL)).status,429);
  assert.equal((await ask("not-an-email")).status,400);
  // Five wrong attempts use up a code.
  const first=(await known.json()).challenge, wrong=code==="000000"?"000001":"000000";
  for(let i=0;i<5;i++) assert.equal((await call({challenge:first,code:wrong},"","/api/trial/verify")).status,400);
  assert.equal((await call({challenge:first,code},"","/api/trial/verify")).status,400);
  // Ten codes a day per address, sixty an hour per client.
  db.exec("DELETE FROM login_codes");
  for(let i=0;i<10;i++) {
    assert.equal((await ask(env.TEST_LOGIN_EMAIL)).status,200);
    db.exec("UPDATE login_codes SET issued=issued-61");
  }
  assert.equal((await ask(env.TEST_LOGIN_EMAIL)).status,429);
  db.exec("DELETE FROM login_codes");
  const client={"CF-Connecting-IP":"192.0.2.1"};
  for(let i=0;i<60;i++) assert.equal((await ask("person"+i+"@example.invalid",client)).status,404);
  assert.equal((await ask("person60@example.invalid",client)).status,429);
  assert.equal((await ask("person60@example.invalid",{"CF-Connecting-IP":"192.0.2.2"})).status,404);
  db.exec("DELETE FROM login_codes");
  delete env.STAFF_LOGIN_ENABLED;
  globalThis.fetch=previousFetch;
  console.log("Friendly refusal of unknown addresses, attempt, daily and client limits OK");
}
// Isolated SQLite only. No invitations or real emails.
const staff=(n,data,cookie="",path="/api/mine")=>call(data,cookie,path);
const profile=n=>({name:"Test "+n,email:"test"+n+"@example.invalid"});
await write(desktop,"addMember",profile(1));
await write(desktop,"addMember",profile(2));
await write(desktop,"addMember",profile(2),400);
await write(desktop,"addMember",{...profile(3),email:env.TEST_LOGIN_EMAIL},400);
assert.equal((await staff(1,undefined)).status,401);
const [a,b]=(await read(desktop)).members;
await write(desktop,"editMember",{...profile(2),id:b.id,name:"Test 02"});
assert.equal((await call({action:"addMember",...profile(3)},phone,"/api/mine")).status,403);
assert.equal((await (await call(undefined,phone,"/api/mine")).json()).members,undefined);
env.STAFF_LOGIN_ENABLED="yes";
const outbound=[];
const staffMail=[];
globalThis.fetch=async(_,options)=>{
 const mail=JSON.parse(options.body);outbound.push(mail.to[0]);
 staffMail.push(mail);
 code=mail.text.match(/[0-9]{6}/)?.[0];
 return {ok:true};
};
async function staffLogin(n,details={}){
 const {challenge}=await (await staff(n,{email:profile(n).email,...details},"","/api/trial/code")).json();
 assert.equal(outbound.at(-1),profile(n).email);
 const res=await staff(n,{challenge,code},"","/api/trial/verify");
 return res.headers.get("set-cookie").split(";")[0];
}
const one=await staffLogin(1), two=await staffLogin(2);
const mine=async(n,cookie)=>(await staff(n,undefined,cookie)).json();
const act=async(n,cookie,data,status=200)=>{
 const revision=(await mine(n,cookie)).revision;
 const response=await staff(n,{revision,...data},cookie);
 assert.equal(response.status,status,await response.clone().text());
 return response.json();
};
assert.equal((await staff(1,undefined,one,"/api/schedule")).status,403);
assert.equal((await mine(1,one)).canManage,false);
assert.deepEqual((await (await call(undefined,phone,"/api/mine")).json()).crew["2027-01-04"].people,[]);
assert.equal((await (await call(undefined,phone,"/api/mine")).json()).crew["2027-01-04"].limit,4);
for(const action of ["addMember","archive","shift","setDuty","approve","remove","editMember","restore","deleteMember"])
 await act(1,one,{action,id:b.id,role:"manager"},403);
const entry={action:"availability",...times,day:"2027-06-01",worker:b.id};
const own=(await act(1,one,entry)).availability[0];
assert.equal(own.worker,a.id);
assert.equal((await mine(2,two)).availability.length,0);
await act(2,two,{action:"withdraw",id:own.id},403);
const other=(await act(2,two,entry)).availability[0];
const beforeStaffApproval=staffMail.length;
env.APP_BASE_URL="https://rozpis.example.invalid";
await write(desktop,"approve",{entries:[
  {id:own.id,start:"08:00",end:"12:00"},
  {id:other.id,start:"09:00",end:"13:00"}
]});
delete env.APP_BASE_URL;
const confirmations=staffMail.slice(beforeStaffApproval);
assert.equal(confirmations.length,2);
assert.deepEqual(confirmations.map(m=>m.to),[[profile(1).email],[profile(2).email]]);
assert.match(confirmations[0].text,/08:00–12:00 · Balení/);
assert.doesNotMatch(confirmations[0].text,/09:00–13:00/);
assert.match(confirmations[1].text,/09:00–13:00 · Balení/);
assert.doesNotMatch(confirmations[1].text,/08:00–12:00/);
assert.match(confirmations[1].text,/https:\/\/rozpis\.example\.invalid\/\?pohled=brigadnik/);
const first=await mine(1,one);
assert.equal(first.shifts.filter(s=>s.status==="confirmed").length,1);
assert.ok(!JSON.stringify(first).includes(b.id) && !first.members);
assert.ok(first.crew[entry.day]);
assert.equal(first.crew[entry.day].people.length,2);
assert.equal(first.crew[entry.day].packing,2);
assert.equal(first.crew[entry.day].limit,6);
assert.ok(first.crew[entry.day].people.some(person=>person.name==="Test 02"));
assert.ok(first.crew[entry.day].people.every(person=>Object.keys(person).sort().join(",")==="duties,name"));
const target=first.shifts.find(s=>s.status==="confirmed");
for(const action of ["actual","clearActual","absence"]) await act(2,two,{action,id:target.id,...times},403);
await act(1,one,{action:"actual",id:target.id,...times});
await act(1,one,{action:"clearActual",id:target.id});
await act(1,one,{action:"absence",id:target.id,note:"private"});
assert.ok(!JSON.stringify(await mine(2,two)).includes("private"));
const firstRequest=(await read(desktop)).requests.at(-1);
for(const action of ["grantCancellation","denyCancellation"])
 await act(1,one,{action,id:target.id,requestId:firstRequest.id},403);
await write(desktop,"denyCancellation",{id:target.id,requestId:firstRequest.id});
const retained=(await mine(1,one)).shifts.find(s=>s.id===target.id);
assert.ok(retained.denied && !retained.pending && retained.status==="confirmed");
await act(1,one,{action:"absence",id:target.id,note:"new reason"});
const secondRequest=(await read(desktop)).requests.at(-1);
await write(desktop,"grantCancellation",{id:target.id,requestId:firstRequest.id},400);
await write(desktop,"grantCancellation",{id:target.id,requestId:secondRequest.id});
assert.deepEqual((await read(desktop)).requests.slice(-2).map(r=>r.status),["denied","approved"]);
assert.ok(!(await mine(1,one)).requests);
await write(desktop,"archive",{id:a.id});
assert.equal((await staff(1,undefined,one)).status,403);
await write(desktop,"restore",{id:a.id});
assert.equal((await staff(1,undefined,one)).status,401);
await write(desktop,"deleteMember",{id:a.id},400);
await write(desktop,"addMember",profile(3));
await write(desktop,"deleteMember",{id:(await read(desktop)).members.at(-1).id});
assert.equal((await read(desktop)).members.length,2);
console.log("Team CRUD, private gate, role boundaries, parallel shifts, per-person data and session revocation OK");
await write(desktop,"addMember",{email:profile(4).email});
const four=await staffLogin(4);
const profilePending=await mine(4,four);
assert.deepEqual(Object.keys(profilePending).sort(),["canManage","needsName","revision","role"]);
assert.equal(profilePending.needsName,true);
await act(4,four,entry,403);
const complete={action:"completeProfile",name:" Test   4 "};
for(const name of ["   ","123",profile(1).email,"a".repeat(81)]) await act(4,four,{...complete,name},400);
await act(4,four,{...complete,id:b.id},403);
await act(4,four,{...complete,email:profile(1).email},403);
const completed=await act(4,four,complete);
assert.ok(!completed.needsName && !completed.members && !JSON.stringify(completed).includes("@"));
const savedMember=(await read(desktop)).members.at(-1);
assert.equal(savedMember.email,profile(4).email);
assert.equal(savedMember.name,profile(4).name);
await act(4,four,complete,403);
db.exec("DELETE FROM login_codes");
assert.ok(!(await mine(4,await staffLogin(4))).needsName);
{
 const view={classList:{toggle(){}},addEventListener(){}};
 const document={querySelector:()=>view,addEventListener(){}};
 const ctx=vm.createContext({document,history:{replaceState(){}},location:{search:"?pohled=brigadnik"},URLSearchParams,AbortSignal,window:document,setInterval(){},fetch:async(_,opts)=>({ok:true,json:async()=>opts.body?completed:profilePending})});
 vm.runInContext(assets["app.js"],ctx);
 await new Promise(resolve=>setImmediate(resolve));
 assert.match(view.innerHTML,/Jméno a příjmení/);
 assert.doesNotMatch(view.innerHTML,/Moje směny|@/);
 await vm.runInContext('sync({action:"completeProfile"})',ctx);
 assert.match(view.innerHTML,/Moje směny/);
 assert.doesNotMatch(view.innerHTML,/completeProfile|@/);
}
assert.ok(!JSON.stringify(await mine(2,two)).includes("@"));
console.log("First login, verified profile binding and private email directory OK");
const partial=(await act(4,four,{...entry,start:"09:00"})).availability[0];
assert.deepEqual((await read(desktop)).replacements[target.id],[]);
await write(desktop,"replace",{id:target.id,slot:partial.id},400);
await act(4,four,{action:"withdraw",id:partial.id});
const full=(await act(4,four,entry)).availability[0];
const ready=await read(desktop);
assert.deepEqual(ready.replacements[target.id],[full.id]);
assert.ok(!JSON.stringify(await mine(2,two)).includes(full.id));
await act(4,four,{action:"replace",id:target.id,slot:full.id},403);
await write(desktop,"replace",{id:target.id,slot:full.id,revision:ready.revision-1},409);
const filled=await write(desktop,"replace",{id:target.id,slot:full.id});
const assigned=filled.shifts.find(s=>s.id===target.id);
assert.equal(assigned.worker,full.worker);
assert.equal(assigned.status,"confirmed");
assert.ok(!assigned.note && !assigned.absent && !filled.replacements[target.id]);
assert.equal(filled.shifts.length,ready.shifts.length);
assert.ok(!filled.availability.some(a=>a.id===full.id));
assert.equal(filled.notification,"sent");
assert.deepEqual(staffMail.at(-1).to,[profile(4).email]);
assert.match(staffMail.at(-1).text,/Vedoucí ti potvrdil směnu/);
await write(desktop,"replace",{id:target.id,slot:full.id},400);
globalThis.fetch=async()=>{throw Error("offline")};
const offline=await act(4,four,{action:"absence",id:target.id,note:"offline"});
assert.equal(offline.notification,"failed");
const waiting=(await read(desktop)).shifts.find(s=>s.id===target.id);
assert.equal(waiting.status,"confirmed");
assert.ok(waiting.pending);
console.log("Absence mail, note privacy, full coverage, permissions, stale revision, assignment and offline save OK");
{
 const view={classList:{toggle(){}},addEventListener(){}};
 const document={querySelector:()=>view,addEventListener(){}};
 const ctx=vm.createContext({document,history:{replaceState(){}},location:{search:"?pohled=vedouci&den=2027-06-01"},URLSearchParams,AbortSignal,window:document,setInterval(){},fetch:async()=>({ok:true,json:async()=>ready})});
 vm.runInContext(assets["app.js"],ctx);
 await new Promise(resolve=>setImmediate(resolve));
 assert.match(view.innerHTML,/Najít náhradu \(1\)/);
 assert.match(view.innerHTML,/Potvrdit náhradu/);
 assert.ok(view.innerHTML.includes('data-slot="'+full.id+'"'));
}
{
 const initial=await read(desktop);
 assert.deepEqual(initial.capacity.week,[[2,2],[4,2],[4,2],[4,2],[2,2],[0,0],[0,0]]);
 const changedWeek=structuredClone(initial.capacity.week);
 changedWeek[0]=[3,2];
 await write(desktop,"dayCapacity",{day:"2027-01-04",pair:[1,1]});
 const adjusted=await write(desktop,"weekCapacity",{week:changedWeek});
 assert.deepEqual(adjusted.capacity.days["2027-01-04"],[1,1]);
 assert.ok(!(await mine(2,two)).capacity);
 await act(2,two,{action:"weekCapacity",week:changedWeek},403);
 await write(desktop,"dayCapacity",{day:"2027-02-29",pair:[1,1]},400);
 await write(desktop,"dayCapacity",{day:"2027-04-04",pair:[-1,2]},400);
 const reset=await write(desktop,"resetCapacity",{day:"2027-01-04"});
 assert.ok(!reset.capacity.days["2027-01-04"]);
 const assigned=(await mine(2,two)).shifts.find(s=>s.status==="confirmed");
 const data={id:assigned.id,start:"08:00",end:"16:00"};
 await act(2,two,{...data,action:"actual",approved:true});
 await act(2,two,{...data,action:"approveHours"},403);
 const edited=await write(desktop,"actual",{...data,end:"15:45",reason:"Oprava podle docházky"});
 const item=edited.shifts.find(s=>s.id===assigned.id);
 assert.equal(item.actual.end-item.actual.start,465);
 assert.equal(item.reported.end,960);
 assert.ok(!item.approved);
 const approved=await write(desktop,"approveHours",{id:assigned.id});
 assert.ok((await mine(2,two)).shifts.find(s=>s.id===assigned.id).approved);
 for(const action of ["actual","clearActual"]) await act(2,two,{...data,action},400);
 await act(2,two,{...data,action:"reopenHours"},403);
 const view={classList:{toggle(){}},addEventListener(){}};
 const document={querySelector:()=>view,addEventListener(){}};
 const ctx=vm.createContext({document,history:{replaceState(){}},location:{search:"?pohled=vedouci&den="+assigned.day},URLSearchParams,AbortSignal,window:document,setInterval(){},fetch:async()=>({ok:true,json:async()=>approved})});
 vm.runInContext(assets["app.js"],ctx);
 await new Promise(resolve=>setImmediate(resolve));
 assert.match(view.innerHTML,/Schváleno<strong>7,75 h/);
 assert.match(view.innerHTML,/Odemknout docházku/);
 assert.match(view.innerHTML,/Původní zápis/);
 const split=vm.runInContext('coverage("2027-01-04",["packing","packing","packing","packing","labels","returns"].map((duty,worker)=>({day:"2027-01-04",status:"confirmed",worker,duty})))',ctx);
 assert.equal(split.count,4);
 assert.equal(split.extra,2);
 assert.equal(vm.runInContext('coverage("2027-01-04",[]).goal',ctx),5);
 assert.equal(vm.runInContext('coverage("2027-01-05",[]).goal',ctx),6);
 assert.equal(vm.runInContext('coverage("2027-01-08",[]).goal',ctx),4);
 assert.equal(vm.runInContext('coverage("2027-01-09",[]).goal',ctx),0);
 assert.equal(vm.runInContext('coverage("2027-01-04",Array(2).fill({day:"2027-01-04",worker:"same",status:"confirmed"})).count',ctx),1);
 await write(desktop,"reopenHours",{id:assigned.id});
 await act(2,two,{...data,action:"actual"});
 console.log("Weekly and daily capacity, unique count, no breaks, corrections, approval lock and totals OK");
}
for(const [mode,plan] of [["vedouci",pending],["brigadnik",missing]]) {
 const view={classList:{toggle(){}},addEventListener(){}};
 const document={querySelector:()=>view,addEventListener(){}};
 const ctx=vm.createContext({document,history:{replaceState(){}},location:{search:"?pohled="+mode+"&den=2027-01-15"},URLSearchParams,AbortSignal,window:document,setInterval(){},fetch:async()=>({ok:true,json:async()=>plan})});
 vm.runInContext(assets["app.js"],ctx);
 await new Promise(resolve=>setImmediate(resolve));
 if(mode==="vedouci"){
   assert.match(view.innerHTML,/Schválit zrušení/);
   assert.match(view.innerHTML,/Zamítnout/);
   assert.match(view.innerHTML,/private note/);
   assert.doesNotMatch(view.innerHTML,/Najít náhradu/);
 }else{
   assert.match(view.innerHTML,/Směna zatím platí/);
   assert.doesNotMatch(view.innerHTML,/Schválit zrušení|private note/);
   assert.match(vm.runInContext("absenceForm(state.shifts[0])",ctx),/textarea required/);
 }
}
console.log("Mandatory reason, pending/approved/denied requests and private history OK");
{
 const month="2027-07",day=month+"-01";
 const member=(await read(desktop)).members.find(m=>m.id===b.id);
 const offer=(await act(2,two,{action:"availability",...times,day,end:"16:00"})).availability.find(s=>s.day===day);
 const assigned=(await write(desktop,"shift",{id:offer.id,day,start:"08:00",end:"15:30"})).shifts.find(s=>s.day===day);
 const id=assigned.id;
 const download=async()=>{
   const revision=(await read(desktop)).revision;
   const res=await call({revision,action:"exportHours",month},desktop);
   assert.equal(res.status,200);
   assert.match(res.headers.get("content-disposition"),/YourGames_Cervenec_2027/);
   return Buffer.from(await res.arrayBuffer());
 };
 await write(desktop,"closeMonth",{month},400);
 await act(2,two,{action:"actual",id,start:"08:00",end:"15:30"});
 await write(desktop,"closeMonth",{month},400);
 const pre=await download();
 const approved=await write(desktop,"approveHours",{id});
 const before=await download();
 assert.equal(approved.reports[month].rows.find(r=>r.name===member.name).approved,450);
 for(const action of ["closeMonth","reopenMonth","exportHours"]) await act(2,two,{action,month},403);
 const closed=await write(desktop,"closeMonth",{month});
 assert.ok(closed.closed[month]);
 const final=await download();
 assert.ok(!final.equals(before));
 const workerView=await mine(2,two);
 assert.equal(workerView.closed[month],true);
 assert.ok(!workerView.reports&&!workerView.monthLog);
 await write(desktop,"reopenHours",{id,day:"2027-08-01"},423);
 await write(desktop,"shift",{day,start:"16:00",end:"17:00"},423);
 await write(desktop,"dayCapacity",{day,pair:[1,1]},423);
 const rev=(await read(desktop)).revision;
 await act(2,two,{action:"availability",entries:[{...times,day:"2027-08-02"},{...times,day:"2027-07-02"}]},423);
 assert.equal((await read(desktop)).revision,rev);
 await write(desktop,"editMember",{id:b.id,name:"Changed",email:member.email});
 assert.ok(final.equals(await download()));
 await write(desktop,"reopenMonth",{month,reason:"  "},400);
 const reopened=await write(desktop,"reopenMonth",{month,reason:"Oprava"});
 assert.equal(reopened.monthLog.at(-1).reason,"Oprava");
 await write(desktop,"reopenHours",{id});
 if(process.env.CHECK_REPORT_DIR) {
   const {writeFileSync}=await import("node:fs");
   for(const [name,bytes] of Object.entries({pre,before,final})) writeFileSync(process.env.CHECK_REPORT_DIR+"/"+name+".xlsx",bytes);
 }
 console.log("Monthly checks, Excel permissions, frozen report, mixed-month writes and audited reopening OK");
}
{
 globalThis.fetch=async(_,options)=>{
   const mail=JSON.parse(options.body);
   outbound.push(mail.to[0]);
   code=mail.text.match(/[0-9]{6}/)?.[0];
   return {ok:true};
 };
 const openInvite=async token=>(await call(undefined,"","/registrace"+(token===undefined?"":"/"+token))).status;
 const askCode=async details=>(await staff(8,{email:profile(8).email,name:profile(8).name,...details},"","/api/trial/code")).status;
 await write(desktop,"rotateInvite",{},400);
 env.SELF_REGISTRATION="yes";
 for(const token of [undefined,"","undefined"]) assert.equal(await openInvite(token),404);
 assert.equal(await askCode({invite:"undefined"}),403);
 await act(2,two,{action:"rotateInvite"},403);
 const oldInvite=(await write(desktop,"rotateInvite")).invite;
 const {invite}=await write(desktop,"rotateInvite");
 assert.match(invite,/^[A-Za-z0-9_-]{32}$/);
 assert.notEqual(invite,oldInvite);
 assert.equal(await openInvite(oldInvite),404);
 assert.equal(await openInvite(invite),200);
 assert.ok(!JSON.stringify(await mine(2,two)).includes(invite));
 env.STAFF_LOGIN_ENABLED="no";
 assert.equal(await openInvite(invite),404);
 assert.equal(await askCode({invite}),403);
 env.STAFF_LOGIN_ENABLED="yes";
 const beforeInvite=outbound.length;
 assert.equal(await askCode({invite:oldInvite}),403);
 assert.equal(await askCode({invite,name:"  "}),400);
 assert.equal(await askCode({}),404);
 assert.equal(outbound.length,beforeInvite);
 db.exec("DELETE FROM login_codes");
 const applicant=await staffLogin(8,{invite,name:profile(8).name});
 const notices=[];
 const otpFetch=globalThis.fetch;
 globalThis.fetch=async(url,options)=>{
   const key=options.headers["Idempotency-Key"];
   if(key.startsWith("roster-trial/")) return otpFetch(url,options);
   notices.push({key,...JSON.parse(options.body)});
   return {ok:true};
 };
 const fresh=await mine(8,applicant);
 assert.equal(fresh.registration,"new");
 assert.deepEqual(Object.keys(fresh).sort(),["canManage","registration","revision"]);
 const registration={action:"register",name:profile(8).name};
 await act(8,applicant,{...registration,email:profile(2).email},403);
 await act(8,applicant,{...registration,name:" "},400);
 const waiting=await act(8,applicant,registration);
 assert.equal(waiting.registration,"pending");
 assert.equal(waiting.notification,"sent");
 assert.equal((await act(8,applicant,registration)).registration,"pending");
 assert.equal(notices.length,1);
 assert.deepEqual(notices[0].to,[env.TEST_LOGIN_EMAIL]);
 assert.match(notices[0].text,/pohled=vedouci/);
 assert.ok(!notices[0].text.includes(registration.name));
 assert.equal((await staff(8,undefined,applicant,"/api/schedule")).status,403);
 await act(8,applicant,entry,403);
 const queue=await read(desktop);
 assert.equal(queue.registrations.length,1);
 const {id,email}=queue.registrations[0];
 assert.equal(email,profile(8).email);
 assert.ok(!queue.members.some(m=>m.email===email));
 assert.ok(!JSON.stringify(await mine(2,two)).includes(email));
 await act(8,applicant,{action:"approveRegistration",id},403);
 await act(2,two,{action:"approveRegistration",id},403);
 await write(desktop,"addMember",profile(8),400);
 for(const [data,pattern] of [[fresh,/Odeslat žádost/],[waiting,/Žádost odeslána/],[queue,/Schválit.*Zamítnout/]]){
   const view={classList:{toggle(){}},addEventListener(){}};
   const document={querySelector:()=>view,addEventListener(){}};
   const ctx=vm.createContext({document,history:{replaceState(){}},location:{search:"?pohled="+(data===queue?"vedouci":"brigadnik")},URLSearchParams,AbortSignal,window:document,setInterval(){},fetch:async()=>({ok:true,json:async()=>data})});
   vm.runInContext(assets["app.js"],ctx);
   await new Promise(resolve=>setImmediate(resolve));
   assert.match(view.innerHTML,pattern);
   if(data!==queue) assert.doesNotMatch(view.innerHTML,/Moje směny|@/);
 }
 await write(desktop,"rejectRegistration",{id});
 assert.equal(notices.length,1);
 assert.equal((await mine(8,applicant)).registration,"new");
 await act(8,applicant,registration);
 await write(desktop,"approveRegistration",{id},409);
 const current=(await read(desktop)).registrations[0];
 assert.equal(notices.length,2);
 const accepted=await write(desktop,"approveRegistration",{id:current.id,email:profile(2).email});
 assert.equal(accepted.notification,"sent");
 assert.equal(notices.length,3);
 assert.deepEqual(notices[2].to,[email]);
 assert.match(notices[2].text,/pohled=brigadnik/);
 assert.ok(!notices[2].text.includes(registration.name));
 assert.equal(new Set(notices.map(m=>m.key)).size,3);
 await write(desktop,"approveRegistration",{id:current.id},409);
 assert.equal(notices.length,3);
 assert.equal(accepted.registrations.length,0);
 assert.equal(accepted.members.filter(p=>p.email===email).length,1);
 // The approved applicant continues in the same session.
 const active=await mine(8,applicant);
 // An approved person who opens the registration link again just signs in and keeps the approved name.
 {
  db.exec("DELETE FROM login_codes");
  const {challenge,registered}=await (await staff(8,{email,invite,name:"Someone Else"},"","/api/trial/code")).json();
  assert.equal(registered,true);
  const again=(await staff(8,{challenge,code},"","/api/trial/verify")).headers.get("set-cookie").split(";")[0];
  assert.equal((await mine(8,again)).role,"worker");
  const roster=await read(desktop);
  assert.equal(roster.members.find(p=>p.email===email).name,registration.name);
  assert.equal(roster.registrations.length,0);
 }
 assert.equal(active.role,"worker");
 assert.ok(!active.members && !active.registrations && !active.canManage);
 await write(desktop,"archive",{id:accepted.members.find(p=>p.email===email).id});
 const archivedId=accepted.members.find(p=>p.email===email).id;
 assert.equal((await staff(8,undefined,applicant)).status,403);
 assert.equal(await askCode({invite}),403);
 await write(desktop,"restore",{id:archivedId});
 assert.equal((await staff(8,undefined,applicant)).status,401);
 await write(desktop,"archive",{id:archivedId});
 const another=await staffLogin(9,{invite,name:profile(9).name});
 globalThis.fetch=async()=>{throw Error("offline")};
 const stored=await act(9,another,{action:"register",name:profile(9).name});
 assert.equal(stored.notification,"failed");
 const saved=(await read(desktop)).registrations[0];
 globalThis.fetch=async()=>({ok:false});
 const approvedOffline=await write(desktop,"approveRegistration",{id:saved.id});
 assert.equal(approvedOffline.notification,"failed");
 assert.ok(approvedOffline.members.some(m=>m.email===profile(9).email));
 console.log("Invite creation, rotation, gate and secrecy OK");
 console.log("Registration mail recipients, links, deduplication and offline state OK");
 console.log("Registration gate, isolated waiting room, manager approval/rejection, session continuity and archive OK");
}
{
 env.SELF_REGISTRATION="no";
 env.STAFF_LOGIN_ENABLED="no";
 const before=await read(desktop);
 const sent=[];
 globalThis.fetch=async(_,options)=>{sent.push(JSON.parse(options.body));return {ok:true}};
 const trial="/api/mine?test=1", review="/api/schedule?test=1";
 const get=async path=>(await call(undefined,desktop,path)).json();
 const post=async(path,data,status=200)=>{
   const response=await call({revision:(await get(path)).revision,...data},phone,path);
   assert.equal(response.status,status);
   return response.json();
 };
 assert.equal((await call(undefined,"",trial)).status,401);
 assert.equal((await staff(2,undefined,two,trial)).status,403);
 await post(review,{action:"addMember",...profile(7)},403);
 await post(trial,{action:"approveRegistration"},403);
 const start=await get(trial);
 assert.equal(start.registration,"new");
 const pending=await post(trial,{action:"register"});
 assert.equal(pending.registration,"pending");
 await post(trial,{action:"register"});
 const queue=await get(review);
 assert.equal(queue.registrations.length,1);
 assert.ok(!JSON.stringify(queue).includes("@"));
 const id=queue.registrations[0].id;
 const done=await post(review,{action:"approveRegistration",id,email:profile(7).email});
 assert.equal(done.registration,"approved");
 assert.equal((await get(trial)).registration,"approved");
 assert.equal(sent.length,2);
 for(const mail of sent) assert.deepEqual(mail.to,[env.TEST_LOGIN_EMAIL]);
 assert.match(sent[0].text,/pohled=vedouci&test=1/);
 assert.match(sent[1].text,/pohled=brigadnik&test=1/);
 for(const [data,pattern] of [[start,/Odeslat žádost/],[pending,/Přejít ke schválení/],[queue,/Schválit.*Zamítnout/],[done,/Vynulovat zkoušku/]]){
   const view={classList:{toggle(){}},addEventListener(){}};
   const document={querySelector:()=>view,addEventListener(){}};
   const ctx=vm.createContext({document,history:{replaceState(){}},location:{search:"?test=1&pohled="+(data.registrations?"vedouci":"brigadnik")},URLSearchParams,AbortSignal,window:document,setInterval(){},fetch:async()=>({ok:true,json:async()=>data})});
   vm.runInContext(assets["app.js"],ctx);
   await new Promise(resolve=>setImmediate(resolve));
   assert.match(view.innerHTML,pattern);
 }
 await post(review,{action:"resetTrial"});
 assert.equal((await get(trial)).registration,"new");
 assert.deepEqual(await read(desktop),before);
 console.log("Private rehearsal, both email links, two devices, reset and untouched roster OK");
}
{
 const testDay="2027-12-13";
 await write(desktop,"setDayClosed",{day:testDay,closed:true});
 await write(phone,"availability",{...times,day:testDay},400);
 await write(desktop,"setDayClosed",{day:testDay,closed:false});
 await write(phone,"availability",{...times,day:testDay});
 const saved=(await read(desktop)).availability.find(row=>row.day===testDay);
 const revised=await call({action:"editAvailability",revision:(await read(desktop)).revision,
   id:saved.id,day:testDay,start:"08:30",end:"13:00"},phone,"/api/mine");
 assert.equal(revised.status,200);
 const roster=await write(desktop,"shift",{id:saved.id,day:testDay,start:"08:30",end:"13:00"});
 const shift=roster.shifts.find(row=>row.day===testDay);
 await write(desktop,"cancelShift",{id:shift.id,reason:""},400);
 const outbound=[];
 globalThis.fetch=async(_,options)=>{outbound.push(JSON.parse(options.body));return {ok:true}};
 const canceled=await write(desktop,"cancelShift",{id:shift.id,reason:"Málo práce na balení"});
 assert.equal(canceled.notification,"sent");
 assert.match(outbound[0].text,/Málo práce na balení/);
 assert.equal(outbound[0].reply_to,env.TEST_LOGIN_EMAIL);
 const record=canceled.outcomes.at(-1);
 const self=await (await call(undefined,phone,"/api/mine")).json();
 assert.ok(self.ownOutcomes.some(row=>row.day===testDay&&row.reason==="Málo práce na balení"));
 assert.equal(self.outcomes,undefined);
 assert.equal((await write(desktop,"resendCancellation",{id:record.id})).notification,"sent");
 console.log("Closed days, availability edits, manager cancellation, reason and resend OK");
}
{
 const offerDay="2027-12-16";
 await write(desktop,"dayCapacity",{day:offerDay,pair:[2,2]});
 const offered=await write(desktop,"shift",{day:offerDay,start:"08:00",end:"12:00",duty:"labels"});
 const mineView=async()=>(await (await call(undefined,phone,"/api/mine")).json());
 const day=(await mineView()).crew[offerDay];
 assert.equal(day.limit,4);
 assert.equal(day.packing,0);
 assert.deepEqual(day.openings,{labels:1,returns:0});
 assert.deepEqual(day.people,[]);
 assert.equal((await mineView()).shifts.find(s=>s.id===offered.shifts.at(-1).id).duty,"labels");
 await write(desktop,"setDayClosed",{day:offerDay,closed:true});
 assert.deepEqual((await mineView()).crew[offerDay].openings,{labels:0,returns:0});
 console.log("Worker sees actual duty openings and no offers on closed days");
}

{
  const outbound=[];
  globalThis.fetch=async(_,options)=>{
    outbound.push(JSON.parse(options.body));
    return {ok:true};
  };
  env.STAFF_LOGIN_ENABLED="yes";
  const offer={day:"2027-07-12",start:"09:00",end:"13:30",duty:"labels"};
  const created=await write(desktop,"shift",offer);
  const open=created.shifts.at(-1);
  assert.equal(open.status,"open");
  const requested=await act(2,two,{action:"requestOffer",id:open.id});
  const first=requested.offerRequests.at(-1);
  assert.equal(first.status,"pending");
  assert.equal(requested.shifts.find(s=>s.id===open.id).status,"open");
  assert.equal(outbound.length,0);
  await act(2,two,{action:"requestOffer",id:open.id},400);
  const second=(await act(4,four,{action:"accept",id:open.id})).offerRequests.at(-1);
  assert.equal(second.status,"pending");
  await act(4,four,{action:"withdrawOffer",id:first.id},403);
  const withdrawn=await act(4,four,{action:"withdrawOffer",id:second.id});
  assert.ok(!withdrawn.offerRequests.some(r=>r.id===second.id));
  const pending=(await act(4,four,{action:"requestOffer",id:open.id})).offerRequests.at(-1);
  const inQueue=await read(desktop);
  assert.deepEqual(inQueue.replacements[open.id],[first.id,pending.id]);
  const chosen=await write(desktop,"replace",{id:open.id,slot:first.id});
  assert.equal(chosen.shifts.find(s=>s.id===open.id).worker,b.id);
  assert.equal(chosen.notification,"sent");
  await write(desktop,"archive",{id:b.id},400);
  const declined=await mine(4,four);
  assert.equal(declined.offerRequests.find(r=>r.id===pending.id).status,"closed");
  assert.ok(!declined.shifts.some(s=>s.id===open.id));
  assert.ok(!JSON.stringify(declined.offerRequests).includes(b.id));
  assert.deepEqual(outbound.map(m=>m.to),[[profile(2).email]]);
  assert.match(outbound[0].text,/09:00–13:30 · Štítky/);
  await write(desktop,"replace",{id:open.id,slot:pending.id},400);
  const empty=(await write(desktop,"shift",{...offer,day:"2027-07-13"})).shifts.at(-1);
  const canceled=(await act(4,four,{action:"requestOffer",id:empty.id})).offerRequests.at(-1);
  await write(desktop,"remove",{id:empty.id});
  assert.equal((await mine(4,four)).offerRequests.find(r=>r.id===canceled.id).status,"closed");
  assert.equal(outbound.length,1);
  console.log("Volná směna čeká na vedoucího, stažení a výběr fungují, ostatní dostanou anonymní stav.");
}

{
  const {revision}=await read(desktop);
  const largePayload=await call({revision,action:"addMember",name:"á".repeat(34_000)},desktop);
  assert.equal(largePayload.status,413);
  const malformed=await call([],desktop);
  assert.equal(malformed.status,400);
  assert.equal((await read(desktop)).revision,revision);
  console.log("Limity délky JSON se měří v bajtech, odmítnuté požadavky nemění rozpis.");
}
{
  const controls = new Map();
  const handlers = {};
  const view={querySelector:()=>null,addEventListener(){}};
  const document={
    hidden:false,
    querySelector(selector) {
      if(selector==="#view")return view;
      if(!controls.has(selector))controls.set(selector,{
        hidden:true,classList:{toggle(){}},addEventListener(type,fn){handlers[selector+type]=fn}
      });
      return controls.get(selector);
    },
    addEventListener(){}
  };
  const loader={revision:1,canManage:false,shifts:[],availability:[],crew:{}};
  const remote={...loader,revision:2};
  let active=loader;
  const context=vm.createContext({
    document,history:{replaceState(){}},location:{search:"?pohled=brigadnik"},
    URLSearchParams,AbortSignal,window:document,setInterval(){},
    fetch:async(_,opts)=>opts.method
      ? {ok:false,status:409,json:async()=>({error:"Rozpis se změnil."})}
      : {ok:true,status:200,json:async()=>active}
  });
  const run=source=>vm.runInContext(source,context);
  run(assets["app.js"]);
  await new Promise(resolve=>setImmediate(resolve));
  run('dirty=true; draft.set("2027-01-03",{day:"2027-01-03",start:"08:00",end:"09:00"})');
  await run('sync({action:"availability"})');
  assert.equal(run("dirty"),true);
  assert.equal(controls.get("#refresh-schedule").hidden,false);
  active=remote;
  await run("sync()");
  assert.equal(run("state.revision"),1);
  await run("sync(undefined,{applyRemote:true})");
  assert.equal(run("state.revision"),2);
  assert.equal(run('draft.get("2027-01-03").start'),"08:00");
  assert.equal(controls.get("#refresh-schedule").hidden,true);
  console.log("Souběžná změna nevymaže rozpracovanou žádost a lze ji načíst bez opakovaného zápisu.");
}

{
  delete env.TEST_SKIP_AVAILABILITY_WINDOW;
  const regular=await act(2,two,{action:"availability",day:"2027-01-21",start:"08:15",end:"09:45"});
  assert.ok(regular.availability.some(a=>a.day==="2027-01-21" && a.start===495 && a.end===585));
  await act(2,two,{action:"availability",day:"2027-02-21",start:"08:15",end:"09:45"},400);
  const later=(await write(desktop,"shift",{day:"2027-02-22",start:"08:00",end:"12:00",duty:"returns"})).shifts.at(-1);
  assert.ok(!(await mine(2,two)).shifts.some(s=>s.id===later.id));
  await act(2,two,{action:"requestOffer",id:later.id},400);
  console.log("Běžný brigádník může plánovat v povoleném období a pozdější nabídky nevidí.");
}

{
  const {revision}=await read(desktop);
  const contenders=["2027-08-03","2027-08-04"].map(day=>({...times,day,revision,action:"shift"}));
  const outcomes=await Promise.all(contenders.map(entry=>call(entry,desktop)));
  assert.deepEqual(outcomes.map(result=>result.status).sort(),[200,409]);
  const after=await read(desktop);
  assert.equal(after.revision,revision+1);
  assert.equal(after.shifts.filter(s=>contenders.some(entry=>entry.day===s.day)).length,1);
  console.log("Dva souběžné zápisy stejné revize neuloží dva výsledky ani nepřepíšou jeden druhého.");
}

{
  // A bug in our own code must not look like a lost connection, and the server log must help without leaking data.
  async function open(fetch) {
    const controls=new Map(), logged=[];
    const view={querySelector:()=>null,addEventListener(){}};
    const document={hidden:false,addEventListener(){},querySelector(selector){
      if(selector==="#view")return view;
      if(!controls.has(selector))controls.set(selector,{hidden:true,classList:{toggle(){}},addEventListener(){}});
      return controls.get(selector);
    }};
    const context=vm.createContext({document,history:{replaceState(){}},location:{search:"?pohled=brigadnik"},
      URLSearchParams,AbortSignal,window:document,setInterval(){},console:{error:error=>logged.push(error)},fetch});
    vm.runInContext(assets["app.js"],context);
    await new Promise(resolve=>setImmediate(resolve));
    return {label:controls.get("#sync").textContent,text:controls.get("#feedback").textContent,logged:logged.length};
  }
  const broken=await open(async()=>({ok:true,status:200,json:async()=>({revision:1})}));
  assert.equal(broken.label,"Chyba aplikace");
  assert.match(broken.text,/Obnov stránku/);
  assert.equal(broken.logged,1);
  const offline=await open(async()=>{throw new TypeError("Failed to fetch")});
  assert.equal(offline.label,"Bez spojení");
  assert.equal(offline.logged,0);

  const lines=[], originalError=console.error;
  console.error=(...parts)=>lines.push(parts.join(" "));
  try {
    const failing={...env,DB:{prepare(){throw new Error("database is locked")}}};
    const response=await worker.fetch(new Request(origin+"/registrace/tajny-token"),failing);
    assert.equal(response.status,500);
    assert.ok(!(await response.text()).includes("database"));
    globalThis.fetch=async()=>({ok:false,status:403});
    db.exec("DELETE FROM login_codes");
    assert.equal((await call({email:env.TEST_LOGIN_EMAIL},"","/api/trial/code")).status,502);
  } finally {console.error=originalError;}
  assert.match(lines[0],/GET \/registrace\/….*database is locked/s);
  assert.match(lines[1],/Resend odpověděl 403/);
  assert.ok(!lines.join().includes("tajny-token") && !lines.join().includes("@example"));
  console.log("Program errors differ from lost connection and the server log is useful without personal data OK");
}
