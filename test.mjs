import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import assert from "node:assert/strict";
import { assets } from "./build.mjs";
import { addManager, migrate } from "./db.mjs";

const {default:worker} = await import("./dist/server/index.js");
const RealDate = Date;
let fixtureNow = Date.parse("2026-12-22T12:00:00Z");
globalThis.Date = class extends RealDate {
  constructor(...args) { super(...(args.length ? args : [fixtureNow])); }
  static now() { return fixtureNow; }
};
const db = new DatabaseSync(":memory:");
db.exec("PRAGMA foreign_keys=ON");
migrate(db);
const boss="trial@example.invalid", second="account@example.invalid", helperEmail="helper@example.invalid";
addManager(db,{email:" Trial@example.invalid ",name:"Vedoucí"});
const workers=plan=>plan.members.filter(person=>person.role==="worker" && person.email!==helperEmail);
// Every test replaces fetch to catch the messages.
// A failed message does not stop anything, so what is wrong with it is checked at the end.
const wrongMails=[], looks=new Set();
function checkMail({text,html}) {
  // Both versions say the same and nothing written by people gets into the code of the page. The only picture is the logo.
  assert.doesNotMatch(text+html,/undefined|\bnull\b|NaN|\[object/);
  assert.match(html,/Rozpis Směn<br>/);
  assert.doesNotMatch(html.replace('<img src="https://rozpis.example.invalid/ikona-192.png" alt=""',""),/<(img|script|b)\b/);
  const plain=html.slice(html.indexOf("<table")).replace(/<!--.*?-->/gs,"").replace(/<a href="([^"]*)"/g,"$1 <a").replace(/<[^>]*>/g," ")
    .replaceAll("&nbsp;"," ").replaceAll("&lt;","<").replaceAll("&gt;",">").replaceAll("&quot;",'"').replaceAll("&amp;","&");
  for(const word of text.split(/\s+/)) assert.ok(word==="·"||plain.includes(word.replace(/[:.]$/,"")),word+" is missing in "+plain);
  looks.add(html.match(/<title>(.*?)<\/title>/)[1]);
}
async function sendMail({to,replyTo,subject,text,html,key}) {
  try { checkMail({text,html}); } catch(error) { wrongMails.push(error.message); }
  const response=await globalThis.fetch("mail",{headers:{"Idempotency-Key":key},body:JSON.stringify({to:[to],reply_to:replyTo,subject,text,html})});
  if(!response.ok) throw new Error("Odesílatel odpověděl "+response.status);
}
const env={DB:db,STAFF_LOGIN_ENABLED:"yes",TEST_SKIP_AVAILABILITY_WINDOW:"yes",SESSION_SECRET:"example",APP_BASE_URL:"https://rozpis.example.invalid",sendMail};
let code;
const mails=[];
globalThis.fetch=async (_,options)=>{
  const mail=JSON.parse(options.body);
  if(!options.headers["Idempotency-Key"].startsWith("login/")){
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
async function login(email=boss){
  db.exec("DELETE FROM login_codes");
  const {challenge}=await (await call({email},"","/api/trial/code")).json();
  const response=await call({challenge,code},"","/api/trial/verify");
  return response.headers.get("set-cookie").split(";")[0];
}
const phone=await login(), desktop=await login();
assert.equal((await call()).status,401);
// Identity comes only from the session. Headers of a former hosting gateway must not grant anything.
const forged={"oai-authenticated-user-id":"test","oai-authenticated-user-email":boss};
for(const path of ["/api/schedule","/api/mine"]) assert.equal((await call(undefined,"",path,forged)).status,401);
// The helper is a worker, everyone else who reads the roster here is a manager.
let helper;
const pathOf=cookie=>cookie===helper?"/api/mine":"/api/schedule";
const read=async cookie=>(await call(undefined,cookie,pathOf(cookie))).json();
const day="2027-01-15", times={day,start:"08:00",end:"15:00"};
async function write(cookie,action,data={},status=200){
  const {revision}=await read(cookie);
  const result=await call({revision,action,...data},cookie,pathOf(cookie));
  assert.equal(result.status,status,await result.clone().text());
  const saved=await result.json();
  // What the server answers right after a change is what it reads back from the tables.
  if(status===200 && saved.role) {
    const {notification,...answer}=saved;
    assert.deepEqual(await read(cookie),answer);
  }
  return saved;
}
await write(desktop,"addMember",{email:helperEmail,name:"Pomocník"});
helper=await login(helperEmail);
{
  // Everyone has one view. A manager is told to use theirs and cannot act as a worker.
  const refused=await call(undefined,desktop,"/api/mine");
  assert.equal(refused.status,403);
  assert.equal((await refused.json()).role,"manager");
  const {revision}=await read(desktop);
  assert.equal((await call({revision,action:"availability",...times},desktop,"/api/mine")).status,403);
  const worker=await call(undefined,helper);
  assert.equal(worker.status,403);
  assert.equal((await worker.json()).role,undefined);
  assert.equal((await read(helper)).role,"worker");
}
await write(helper,"availability",{...times,day:"2027-02-29"},400);
assert.equal(mails.length,0);
assert.equal((await write(helper,"availability",{...times,email:"other@example.invalid"})).notification,"sent");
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
assert.deepEqual(mails.map(mail=>mail.to[0]),[boss,helperEmail]);
const shift=(await read(helper)).shifts[0];
const id=shift.id;
assert.equal(shift.end-shift.start,300);
await write(phone,"actual",{...times,id,end:"12:30"});
assert.equal((await read(desktop)).shifts[0].actual.end,750);
await write(desktop,"clearActual",{id});
for(const note of ["","   ",null,"a".repeat(251)]) await write(helper,"absence",{id,note},400);
assert.equal(mails.length,2);
const missing=await write(helper,"absence",{id,note:"private note"});
assert.equal(missing.notification,"sent");
assert.deepEqual(mails[2].to,[boss]);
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
await write(helper,"absence",{id,note:"again"},400);
await write(desktop,"remove",{id},400);
await write(desktop,"actual",{id,...times},400);
await write(desktop,"grantCancellation",{id,requestId:"stale"},400);
assert.equal((await write(desktop,"grantCancellation",{id,requestId})).notification,"sent");
// The worker is told how it ended, the reason stays with the manager.
assert.deepEqual(mails[3].to,[helperEmail]);
assert.match(mails[3].subject,/Zrušení směny schváleno .*08:00–13:00/);
assert.match(mails[3].text,/Už na ni nechoď.*pohled=brigadnik&den=2027-01-15/s);
assert.ok(!mails[3].text.includes("private note"));
assert.deepEqual((await read(desktop)).replacements[id],[]);
assert.equal((await read(desktop)).shifts[0].status,"open");
await write(helper,"accept",{id},400);
const removedOffer=await write(desktop,"remove",{id});
assert.ok(!removedOffer.shifts.some(s=>s.id===id));
assert.equal((await read(helper)).outcomes,undefined);
assert.equal((await read(phone)).shifts.length,0);
console.log("Two sessions, schedule sync, validation, conflict, hours, absence and removal OK");
import vm from "node:vm";
const bounds={firstDay:"2027-01-01",lastDay:"2027-12-31",openUntil:"2027-02-28"};
// The page in a browser without a screen. "answer" is the state from the server, or a function used as fetch.
async function openPage(search,answer,extra={}) {
  const elements=new Map(), handlers={};
  const element=name=>{
    if(!elements.has(name)) elements.set(name,{hidden:true,textContent:"",innerHTML:"",classList:{toggle(){}},querySelector:()=>null,
      addEventListener(type,fn){handlers[name+" "+type]=fn}});
    return elements.get(name);
  };
  const document={hidden:false,querySelector:element,addEventListener(){}};
  const context=vm.createContext({document,window:document,history:{replaceState(){},pushState(){}},location:{search},URLSearchParams,AbortSignal,Date,
    setInterval(){},setTimeout(){},clearTimeout(){},fetch:typeof answer==="function"?answer:async()=>({ok:true,status:200,json:async()=>answer}),...extra});
  const run=source=>vm.runInContext(source,context);
  run(assets["app.js"]);
  await new Promise(resolve=>setImmediate(resolve));
  const tap=dataset=>handlers["#view click"]({target:{closest:()=>({hasAttribute:()=>false,getAttribute:()=>null,dataset})}});
  return {run,tap,document,element,view:element("#view")};
}
for (const mode of ["vedouci","brigadnik"]) {
  const {run,tap,view}=await openPage("?pohled="+mode+(mode==="vedouci"?"&cast=kalendar":"")+"&den="+shift.day,{...bounds,revision:1,shifts:[shift],availability:[]});
  assert.match(view.innerHTML,/08:00–13:00/);
  if(mode==="vedouci"){
    assert.match(view.innerHTML,/5 h/);
    assert.doesNotMatch(view.innerHTML.split("manager-detail")[0],/08:00–13:00/);
    assert.match(view.innerHTML.split("manager-detail")[1],/Balení/);
  }
  if(mode==="brigadnik"){
    assert.match(view.innerHTML,/Nejbližší směna/);
    assert.equal(run(`[
      {day:"2027-01-15",start:480,end:780},{day:"2027-01-15",start:480,end:781},{day:"2027-02-01",start:0,end:60}
    ].map(s=>shiftOver(s,{day:"2027-01-15",time:"13:00"})).join()`),"true,false,false");
    // A correction shows both times and the reason.
    const hoursOf=`[{id:"c",day:"2027-01-15",start:480,end:900,reported:{start:480,end:900},
      actual:{start:480,end:870},approved:true,actualReason:"Směna skončila dřív."}]`;
    assert.match(run(`workerMonthHours(${hoursOf})`),/Odpracováno<strong>7 h.*Schváleno<strong>6,5 h/s);
    const correction=run(`workedLine(${hoursOf}[0])`);
    assert.match(correction,/Tvůj zápis<\/dt><dd>08:00–15:00/);
    assert.match(correction,/Opravil vedoucí<\/dt><dd>08:00–14:30/);
    assert.match(correction,/Směna skončila dřív/);
    assert.doesNotMatch(correction,/<form/);

    // One tap selects a free day. Other days only show their detail and are added with a button.
    run(`state.crew={
      "2027-01-15":{people:[{name:"Test D",duties:["labels"]},{name:"Ty",duties:["packing"]},{name:"Test A",duties:["packing"]}],limit:4},
      "2027-01-18":{people:[{name:"Test B",duties:["returns"]}],limit:4},
      "2027-01-19":{people:[{name:"Test C",duties:["packing"]}],limit:1},"2027-01-20":{people:[],limit:4,closed:true}
    };tab="pridat";draw()`);
    assert.match(view.innerHTML,/data-pick="2027-01-21"[^>]*disabled/);
    assert.doesNotMatch(view.innerHTML,/Test A|Vybrat čas/);
    // The calendar shows free places and own times without opening the day. Everybody takes a place, whatever they do.
    const cell=day=>view.innerHTML.match(new RegExp(`data-pick="${day}"[^>]*>.*?</button>`,"s"))[0];
    assert.match(cell("2027-01-18"),/3 volná místa".*"slot free"><svg.*?<\/svg>3</s);
    assert.match(cell("2027-01-19"),/je plno".*>plno</s);
    // A shift offered on a full day is a free place again and does not say what the work will be.
    run('globalThis.kept=state.shifts;state.shifts=[...kept,{id:"offer",day:"2027-01-19",start:480,end:780,status:"open",canRequest:true}];draw()');
    assert.match(cell("2027-01-19"),/1 volné místo".*"slot free"/s);
    assert.match(view.innerHTML,/Volné směny.*08:00–13:00.*<small><span class="unbroken">5 h<\/span><\/small>.*Požádat/s);
    run('state.shifts=kept;draw()');
    assert.match(cell("2027-01-15"),/moje směna, 08:00–13:00".*>8–13</s);
    assert.doesNotMatch(cell("2027-01-20"),/slot/);
    tap({pick:"2027-01-15"});
    assert.match(view.innerHTML,/Obsazeno <strong>3\/4<\/strong>.*1 volné místo.*Balení<\/span> 2<.*<li class="ok"><span class="duty".*?<\/span>Ty<\/li><li ><span class="duty".*?<\/span>Test A<\/li><li ><span class="duty" role="img" aria-label="Štítky".*?<\/span>Test D</s);
    assert.equal(run("draft.size"),0);
    tap({pick:"2027-01-18"});
    assert.match(view.innerHTML,/Obsazeno <strong>1\/4<\/strong>.*3 volná místa.*Vratky<\/span> 1<.*<li ><span class="duty" role="img" aria-label="Vratky".*?<\/span>Test B</s);
    assert.doesNotMatch(view.innerHTML,/Test A/);
    assert.match(view.innerHTML,/Můžeš vybrat víc dnů<.*Čas pak zadáš pro všechny najednou.*Zadávat jde do/s);
    // Only a free day has a circle to tick, the chosen one is ticked. How full it is stays visible in both.
    for(const day of ["2027-01-18","2027-01-19"]) assert.match(cell(day),/class="meter"/);
    assert.match(view.innerHTML,/<span><span class="meter".*?<\/span>obsazenost/s);
    assert.match(cell("2027-01-18"),/aria-pressed="true".*class="tick on"><svg/s);
    assert.doesNotMatch(cell("2027-01-19"),/class="tick/);
    assert.match(view.innerHTML,/Vybráno: 18\. 1\.<.*Klepni i na další dny.*Vybrat čas/s);
    tap({pick:"2027-01-18"});
    assert.equal(run("draft.size"),0);
    assert.match(cell("2027-01-18"),/class="tick "><\/i>/);
    for(const day of ["2027-01-19","2027-01-20"]) tap({pick:day});
    assert.equal(run("draft.size"),0);
    for(const day of ["2027-01-19","2027-01-20","2027-01-21"]) tap({action:"toggleDraftDay",id:day});
    assert.equal(run("[...draft.keys()].join()"),"2027-01-19");


  }

}
await write(desktop,"shift",times);
assert.equal(mails.length,4);
await write(desktop,"setDayClosed",{day:"2027-01-16",closed:false});
globalThis.fetch=async()=>{throw new Error("offline")};
assert.equal((await write(helper,"availability",{...times,day:"2027-01-16"})).notification,"later");
assert.equal((await read(desktop)).availability[0].day,"2027-01-16");
console.log("Both notifications, recipient, time, links, duplicate prevention and offline save OK");
const batch=[];
globalThis.fetch=async (_,options)=>{batch.push(JSON.parse(options.body));return {ok:true}};
const entries=Array.from({length:28},(_,i)=>({...times,day:"2027-02-"+String(i+1).padStart(2,"0")}));
for(const {day} of entries.filter((_,index)=>index%7>=5)) await write(desktop,"setDayClosed",{day,closed:false});
const baseline=await read(phone);
for (const invalid of [[],[entries[0],{...entries[1],start:""}],[entries[0],{...entries[1],end:"07:00"}],[entries[0],entries[0]],[entries[0],{...times,day:"2027-01-16"}]]) {
  await write(helper,"availability",{entries:invalid},400);
  assert.deepEqual(await read(desktop),baseline);
}
assert.equal(batch.length,0);
entries.push({day:"2027-03-01",start:"13:30",end:"17:00"});
await write(helper,"availability",{entries});
// The message from the outage goes first.
assert.match(batch.shift().subject,/16. ledna 2027/);
assert.equal(batch.length,1);
assert.equal((await read(desktop)).availability.length,baseline.availability.length+29);
assert.equal(batch[0].text.match(/08:00–15:00/g).length,28);
assert.match(batch[0].text,/13:30–17:00/);
assert.match(batch[0].text,/den=2027-02-01/);
console.log("29 days across two months, one digest, invalid batches fully rejected OK");
{
  // Weeks which are over are folded, the other days which are over are crossed out and do not look like a shift ahead.
  const {run,view}=await openPage("?pohled=brigadnik",{...bounds,revision:1,shifts:[],availability:[]});
  const cell=day=>view.innerHTML.match(new RegExp(`<button[^>]*data-pick="${day}"[^>]*>.*?</button>`,"s"))[0];
  const at=(day,month=day.slice(0,7))=>run(`pragueTime=()=>({day:"${day}",time:"10:00"}); month="${month}"; draw()`);
  run(`state.shifts=[13,19,21].map(day=>({id:"s"+day,day:"2027-01-"+day,start:480,end:780,status:"confirmed"}));
    state.crew=Object.fromEntries(["2027-01-13","2027-01-19","2027-01-20","2027-01-21","2027-02-01"].map(day=>[day,{people:[],limit:4}])); tab="pridat"`);
  at("2027-01-20");
  assert.match(view.innerHTML,/data-keep="gone-days" ><summary>.*Uplynulé dny \(1\.–17\.\)<\/summary>/s);
  assert.equal((view.innerHTML.match(/class="day [^"]*gone"/g)||[]).length,17);
  assert.match(cell("2027-01-13"),/class="day mine +past gone".*>8–13</s);
  assert.match(cell("2027-01-18"),/class="day off +past ".*uplynulý den/s);
  assert.match(cell("2027-01-19"),/class="day mine +past "/);
  for(const day of ["2027-01-20","2027-01-21"]) assert.doesNotMatch(cell(day),/past|gone/);
  assert.match(cell("2027-01-20"),/class="tick "/);
  // The tip can be closed for good, this browser remembers it.
  const stored=new Map(), localStorage={getItem:key=>stored.get(key)??null,setItem:(key,value)=>stored.set(key,value)};
  const answer={...bounds,revision:1,shifts:[],availability:[]};
  const first=await openPage("?pohled=brigadnik&cast=pridat",answer,{localStorage});
  first.run(`state.crew={[month+"-28"]:{people:[],limit:4}}; draw()`);
  assert.match(first.view.innerHTML,/class="tip".*data-close-tip="several" aria-label="Zavřít nápovědu"/s);
  first.tap({closeTip:"several"});
  assert.doesNotMatch(first.view.innerHTML,/class="tip"/);
  const later=await openPage("?pohled=brigadnik&cast=pridat",answer,{localStorage});
  later.run(`state.crew={[month+"-28"]:{people:[],limit:4}}; draw()`);
  assert.doesNotMatch(later.view.innerHTML,/class="tip"/);
  assert.match(later.view.innerHTML,/Zadávat jde do/);
  // Nothing is folded in the first week of a month and in the months ahead.
  at("2027-01-02");
  assert.doesNotMatch(view.innerHTML,/gone/);
  at("2027-01-20","2027-02");
  assert.doesNotMatch(view.innerHTML,/gone|past/);
  console.log("Past days are folded or crossed out in the worker calendar OK");
}
{
  const {run,view}=await openPage("?pohled=brigadnik",{...bounds,revision:1,shifts:[],availability:[]});
  run('for(const day of ["2027-01-30","2027-02-02"]) draft.set(day,{day,start:"",end:""}); tab="cas"; draw()');
  assert.match(view.innerHTML,/Pro všechny dny/);
  assert.match(view.innerHTML,/class="primary send" disabled>.*Odeslat 2 žádosti/);
  run('sharedTime={start:"08:00",end:"07:00"}; applySharedTime()');
  assert.equal(run('ordered().every(e=>problem(e))'),true);
  run('sharedTime.end="14:00"; applySharedTime()');
  assert.equal(run('ordered().every(e=>e.start==="08:00" && e.end==="14:00" && !problem(e))'),true);
  assert.doesNotMatch(view.innerHTML,/Přidat další dny/);
  // A day with its own time keeps it.
  run('Object.assign(draft.get("2027-02-02"),{end:"12:30",own:true}); sharedTime.start="09:00"; applySharedTime(); draw()');
  assert.equal(run('ordered().map(e=>e.start+e.end).join()'),"09:0014:00,08:0012:30");
  assert.match(view.innerHTML,/class="primary send" >.*Odeslat 2 žádosti/);
  assert.equal(run('state.availability.length'),0);
  // Whoever chose only one day can come back for more and all of them get the time which is already written.
  run('draft.clear(); sharedTime={start:"",end:""}; state.crew=Object.fromEntries(["2027-01-28","2027-01-29","2027-02-01"].map(day=>[day,{people:[],limit:4}]))');
  run('toggleDraft("2027-01-28"); Object.assign(draft.get("2027-01-28"),{start:"10:00",end:"15:00",own:true}); tab="cas"; draw()');
  assert.match(view.innerHTML,/data-tab="pridat"><svg.*?<\/svg>Přidat další dny se stejným časem.*Odeslat 1 žádost/s);
  run('toggleDraft("2027-01-29"); toggleDraft("2027-02-01"); draw()');
  assert.equal(run('ordered().map(e=>e.start+e.end).join()'),"10:0015:00,10:0015:00,10:0015:00");
  assert.match(view.innerHTML,/Pro všechny dny.*value="10:00".*value="15:00"/s);
  run('sharedTime.end="14:00"; applySharedTime()');
  assert.equal(run('ordered().every(e=>e.end==="14:00")'),true);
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
  const {run,view}=await openPage("?pohled=vedouci",before);
  assert.match(view.innerHTML,/Potvrdit všechny směny \(30\)/);
  assert.equal((view.innerHTML.match(/data-action="rejectAvailability"/g)||[]).length,30);
  assert.match(view.innerHTML,/Zamítnout všechny zbývající \(30\)/);
  run('reviewRows()[0].e.selected=false;reviewRows()[2].e.start="09:30";reviewRows()[2].e.end="12:45";draw()');
  assert.match(view.innerHTML,/Potvrdit vybrané směny \(29\) · 195,75 h/);
  assert.equal(run('reviewRows()[2].e.end="17:00";approvalSummary(reviewRows()).invalid'),true);
  run('const original=state; state={...state,members:[{id:"fixture-a",name:"Test A",role:"worker"},{id:"fixture-b",name:"Test B",role:"worker"}],availability:state.availability.slice(0,2).map((a,i)=>({...a,id:"group-"+i,worker:i?"fixture-b":"fixture-a"}))};draw()');
  assert.match(view.innerHTML,/data-worker="fixture-a"/);
  assert.match(view.innerHTML,/data-worker="fixture-b"/);
  assert.equal((view.innerHTML.match(/Potvrdit všechny směny \(1\)/g)||[]).length,2);
  assert.doesNotMatch(view.innerHTML,/Potvrdit všechny směny \(2\)/);
  // Labels take a place just like packing.
  assert.match(run('const slot=reviewRows()[0];dayProjection(slot.a,{...slot.e,duty:"labels"})'),/Obsazeno 0\/(\d+) → 1\/\1<.*Štítky 1/s);
  assert.doesNotMatch(run('dayProjection(slot.a,{...slot.e,duty:"labels",selected:false})'),/→ 1|Štítky/);
  assert.equal(run(`state={...state,shifts:[{worker:"fixture-a",status:"confirmed",day:"2027-01-05",actual:{start:0,end:4500}}]};
    month="2027-01";internalCounters({id:"fixture-a",hourlyRate:170}).monthAlert`),true);
  assert.equal(run(`internalCounters({id:"fixture-a"}).monthAlert`),true);
  assert.equal(run(`internalCounters({id:"fixture-a"}).yearAlert`),false);
  // An icon before a name says what the person does, those with the same duty stay together. There are no headings.
  run(`selectedDay="2027-01-05";globalThis.grouped=[
    {id:"labels-shift",day:selectedDay,status:"confirmed",worker:"fixture-b",start:420,end:750,duty:"labels"},
    {id:"packing-shift",day:selectedDay,status:"confirmed",worker:"fixture-a",start:480,end:750}
  ]`);
  const dayGroups=run('dayShifts(grouped,"")');
  assert.match(dayGroups,/^<article id="shift-packing-shift">.*?aria-label="Balení".*?<span>Test A<.*<article id="shift-labels-shift">.*?aria-label="Štítky".*?<span>Test B</s);
  assert.doesNotMatch(dayGroups.split('class="line-body"')[0],/<h3>/);
  assert.match(run('dayPeople(grouped)'),/aria-label="Balení".*Test A.*aria-label="Štítky".*Test B/s);
  // Only when somebody asks for a shift above them, a heading tells who is confirmed.
  assert.match(run('dayShifts(grouped,"Zájemci")'),/^<h3>Směny<span class="count">2</);
  for(const id of ["packing","labels"]) assert.ok(dayGroups.includes(`<details class="line " data-keep="shift-${id}-shift"`));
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
  assert.match(page,/<strong>Rozpis směn<\/strong>/);
  assert.match(page,/src="\/gorila.webp"/);
}
const logo=await call(undefined,phone,"/gorila.webp");
assert.equal(logo.headers.get("Content-Type"),"image/webp");
assert.deepEqual(Buffer.from(await logo.arrayBuffer()),readFileSync("web/gorila.webp"));
await write(desktop,"addMember",{email:second,name:"Druhý vedoucí",role:"manager"});
globalThis.fetch=async (_,options)=>{
  const mail=JSON.parse(options.body);
  assert.deepEqual(mail.to,[second]);
  code=mail.text.match(/[0-9]{6}/)[0];
  return {ok:true};
};
const challenge=(await (await call({email:" Account@example.invalid "},"","/api/trial/code")).json()).challenge;
const verified=await call({challenge,code},"","/api/trial/verify");
assert.equal((await call({challenge,code},"","/api/trial/verify")).status,400);
const managerCookie=verified.headers.get("set-cookie").split(";")[0];
{
  const {account,...theirs}=await read(managerCookie), {account:own,...mine}=await read(phone);
  assert.deepEqual(theirs,mine);
  // Both get notices. Nobody can lock themselves out, a lost role ends the session at once.
  const notices=[], previousFetch=globalThis.fetch;
  globalThis.fetch=async(_,options)=>{notices.push(JSON.parse(options.body));return {ok:true}};
  const added=await write(helper,"availability",{day:"2027-11-02",start:"08:00",end:"12:00"});
  assert.deepEqual(notices.map(mail=>mail.to[0]),[boss,second]);
  await write(helper,"withdraw",{id:added.availability.at(-1).id});
  globalThis.fetch=previousFetch;
  const self=mine.members.find(person=>person.id===own), other=mine.members.find(person=>person.id===account);
  for(const change of [{role:"worker"},{email:"new@example.invalid"}]) await write(desktop,"editMember",{id:own,name:self.name,email:boss,...change},400);
  for(const action of ["archive","deleteMember"]) await write(desktop,action,{id:own},400);
  await write(desktop,"editMember",{id:own,name:"Hlavní vedoucí",email:boss});
  await write(desktop,"editMember",{id:account,name:other.name,email:second,role:"owner"},400);
  await write(desktop,"editMember",{id:account,name:other.name,email:second,role:"worker"});
  assert.equal((await call(undefined,managerCookie)).status,403);
  await write(desktop,"editMember",{id:account,name:other.name,email:second,role:"manager"});
  assert.equal((await call(undefined,managerCookie)).status,401);
  await write(desktop,"archive",{id:account});
  assert.equal((await call(undefined,managerCookie)).status,403);
  await write(desktop,"deleteMember",{id:account});
  assert.deepEqual((await read(desktop)).members.map(person=>[person.email,person.role]),[[boss,"manager"],[helperEmail,"worker"]]);
}
console.log("Shared private roster, second manager with own code and forged identity rejection OK");
{
  // Unknown addresses are told to ask for a registration link. No e-mail is sent and the address is not stored.
  const sent=[];
  const previousFetch=globalThis.fetch;
  globalThis.fetch=async(_,options)=>{sent.push(JSON.parse(options.body));code=sent.at(-1).text.match(/[0-9]{6}/)[0];return {ok:true}};
  const ask=(email,extra)=>call({email},"","/api/trial/code",extra);
  db.exec("DELETE FROM login_codes");
  delete env.STAFF_LOGIN_ENABLED;
  assert.equal((await ask("stranger@example.invalid")).status,403);
  env.STAFF_LOGIN_ENABLED="yes";
  for(let i=0;i<2;i++) {
    const unknown=await ask("stranger@example.invalid");
    assert.equal(unknown.status,404);
    assert.match((await unknown.json()).error,/požádej vedoucího o registrační odkaz/);
  }
  assert.equal(db.prepare("SELECT COUNT(*) n FROM login_codes WHERE used=0 OR email LIKE '%@%'").get().n,0);
  const known=await ask(boss);
  assert.equal(known.status,200);
  assert.deepEqual(sent.map(mail=>mail.to[0]),[boss]);
  assert.equal((await ask(boss)).status,429);
  assert.equal((await ask("not-an-email")).status,400);
  // Five wrong attempts use up a code.
  const first=(await known.json()).challenge, wrong=code==="000000"?"000001":"000000";
  for(let i=0;i<5;i++) assert.equal((await call({challenge:first,code:wrong},"","/api/trial/verify")).status,400);
  assert.equal((await call({challenge:first,code},"","/api/trial/verify")).status,400);
  // One client gets ten codes a day for an address, others are not affected until there are thirty. Sixty requests an hour per client.
  db.exec("DELETE FROM login_codes");
  for(const [ip,limit] of [["198.51.100.1",10],["198.51.100.2",10],["198.51.100.3",10],["198.51.100.4",0]]) {
    const from={"CF-Connecting-IP":ip};
    for(let i=0;i<limit;i++) {
      assert.equal((await ask(boss,from)).status,200);
      db.exec("UPDATE login_codes SET issued=issued-61");
    }
    assert.equal((await ask(boss,from)).status,429);
  }
  db.exec("DELETE FROM login_codes");
  const client={"CF-Connecting-IP":"192.0.2.1"};
  for(let i=0;i<60;i++) assert.equal((await ask("person"+i+"@example.invalid",client)).status,404);
  assert.equal((await ask("person60@example.invalid",client)).status,429);
  assert.equal((await ask("person60@example.invalid",{"CF-Connecting-IP":"192.0.2.2"})).status,404);
  db.exec("DELETE FROM login_codes");
  globalThis.fetch=previousFetch;
  console.log("Friendly refusal of unknown addresses, attempt, daily and client limits OK");
}
// Isolated SQLite only. No invitations or real emails.
const staff=(n,data,cookie="",path="/api/mine")=>call(data,cookie,path);
const profile=n=>({name:"Test "+n,email:"test"+n+"@example.invalid"});
await write(desktop,"addMember",profile(1));
await write(desktop,"addMember",profile(2));
await write(desktop,"addMember",profile(2),400);
await write(desktop,"addMember",{...profile(3),email:boss},400);
// Everybody is either a girl or a boy, without a choice a boy.
assert.deepEqual(workers(await read(desktop)).map(p=>p.group),["boys","boys"]);
for(const group of ["","x"]) await write(desktop,"addMember",{...profile(3),group},400);
assert.equal((await staff(1,undefined)).status,401);
const [a,b]=workers(await read(desktop));
await write(desktop,"editMember",{...profile(2),id:b.id,name:"Test 02"});
assert.equal((await call({action:"addMember",...profile(3)},phone,"/api/mine")).status,403);
assert.equal((await read(helper)).members,undefined);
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
assert.deepEqual((await read(helper)).crew["2027-01-04"].people,[]);
assert.equal((await read(helper)).crew["2027-01-04"].limit,4);
for(const action of ["addMember","archive","shift","setDuty","approve","remove","editMember","restore","deleteMember"])
 await act(1,one,{action,id:b.id,role:"manager"},403);
const entry={action:"availability",...times,day:"2027-06-01",worker:b.id};
const own=(await act(1,one,entry)).availability[0];
assert.equal(own.worker,a.id);
assert.equal((await mine(2,two)).availability.length,0);
await act(2,two,{action:"withdraw",id:own.id},403);
const other=(await act(2,two,entry)).availability[0];
const beforeStaffApproval=staffMail.length;
await write(desktop,"approve",{entries:[
  {id:own.id,start:"08:00",end:"12:00"},
  {id:other.id,start:"09:00",end:"13:00"}
]});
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
// A worker cannot become a manager while shifts are waiting, nor give the role to themselves.
await act(1,one,{action:"editMember",...profile(1),id:a.id,role:"manager"},403);
await write(desktop,"archive",{id:a.id});
assert.equal((await staff(1,undefined,one)).status,403);
await write(desktop,"restore",{id:a.id});
assert.equal((await staff(1,undefined,one)).status,401);
await write(desktop,"deleteMember",{id:a.id},400);
await write(desktop,"addMember",profile(3));
await write(desktop,"deleteMember",{id:(await read(desktop)).members.at(-1).id});
assert.equal(workers(await read(desktop)).length,2);
console.log("Team CRUD, private gate, role boundaries, parallel shifts, per-person data and session revocation OK");
await write(desktop,"addMember",{email:profile(4).email});
const four=await staffLogin(4);
const profilePending=await mine(4,four);
assert.deepEqual(Object.keys(profilePending).sort(),["needsName","revision","role"]);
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
 const {run,view}=await openPage("?pohled=brigadnik",async(_,opts)=>({ok:true,json:async()=>opts.body?completed:profilePending}));
 assert.match(view.innerHTML,/Jméno a příjmení/);
 assert.doesNotMatch(view.innerHTML,/Moje směny|@/);
 await run('sync({action:"completeProfile"})');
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
assert.equal(offline.notification,"later");
const waiting=(await read(desktop)).shifts.find(s=>s.id===target.id);
assert.equal(waiting.status,"confirmed");
assert.ok(waiting.pending);
console.log("Absence mail, note privacy, full coverage, permissions, stale revision, assignment and offline save OK");
{
 // The replacement can be confirmed in the overview and in the calendar.
 // The same words in the overview and in the calendar.
 for(const [part,pattern] of [["prehled",/Nemůže přijít.*1 zájemce.*Potvrdit náhradu/s],["kalendar",/manager-detail.*Nemůže přijít.*1 zájemce.*Potvrdit náhradu/s]]) {
  const {view}=await openPage(`?pohled=vedouci&cast=${part}&den=${target.day}`,ready);
  assert.match(view.innerHTML,pattern);
  assert.ok(view.innerHTML.includes('data-slot="'+full.id+'"'));
 }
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
 const {run,view}=await openPage("?pohled=vedouci&cast=kalendar&den="+assigned.day,approved);
 assert.match(view.innerHTML,/Odemknout docházku/);
 assert.match(view.innerHTML,/Původní zápis/);
 run('tab="hodiny";draw()');
 assert.match(view.innerHTML,/Schváleno<strong>7,75 h/);
 const split=run('coverage("2027-01-04",["packing","packing","packing","packing","labels","returns"].map((duty,worker)=>({day:"2027-01-04",status:"confirmed",worker,duty})))');
 assert.equal(split.count,6);
 assert.equal(run('coverage("2027-01-04",[]).goal'),5);
 assert.equal(run('coverage("2027-01-05",[]).goal'),6);
 assert.equal(run('coverage("2027-01-08",[]).goal'),4);
 assert.equal(run('coverage("2027-01-09",[]).goal'),0);
 assert.equal(run('coverage("2027-01-04",Array(2).fill({day:"2027-01-04",worker:"same",status:"confirmed"})).count'),1);
 await write(desktop,"reopenHours",{id:assigned.id});
 await act(2,two,{...data,action:"actual"});
 console.log("Weekly and daily capacity, unique count, no breaks, corrections, approval lock and totals OK");
}
for(const [mode,plan] of [["vedouci",pending],["brigadnik",missing]]) {
 const {run,view}=await openPage("?pohled="+mode+"&den=2027-01-15",plan);
 if(mode==="vedouci"){
   assert.match(view.innerHTML,/Schválit zrušení/);
   assert.match(view.innerHTML,/Zamítnout/);
   assert.match(view.innerHTML,/private note/);
   assert.doesNotMatch(view.innerHTML,/Nemůže přijít|Potvrdit náhradu/);
 }else{
   assert.match(view.innerHTML,/Do té doby směna platí/);
   assert.doesNotMatch(view.innerHTML,/Schválit zrušení|private note/);
   assert.match(run("absenceForm(state.shifts[0])"),/textarea required/);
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
 // Not before the last day, people could not ask for the rest of the month.
 const before30=fixtureNow;
 db.exec("UPDATE sessions SET expires=expires+40000000");
 fixtureNow=Date.parse("2027-07-30T12:00:00Z");
 assert.match((await write(desktop,"closeMonth",{month},400)).error,/až od jeho posledního dne/);
 fixtureNow=Date.parse("2027-07-31T12:00:00Z");
 const closed=await write(desktop,"closeMonth",{month});
 fixtureNow=before30;
 assert.ok(closed.closed[month]);
 const final=await download();
 assert.ok(!final.equals(before));
 const workerView=await mine(2,two);
 assert.equal(workerView.closed[month],true);
 assert.ok(!workerView.reports&&!workerView.monthLog);
 await write(desktop,"reopenHours",{id,day:"2027-08-01"},423);
 await write(desktop,"shift",{day,start:"16:00",end:"17:00"},423);
 await write(desktop,"dayCapacity",{day,pair:[1,1]},423);
 await write(desktop,"setDayClosed",{day:"2027-07-31",closed:false},423);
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
 // What did not leave in the tests above would come along.
 db.exec("DELETE FROM outbox");
 const otpFetch=globalThis.fetch;
 globalThis.fetch=async(url,options)=>{
   const key=options.headers["Idempotency-Key"];
   if(key.startsWith("login/")) return otpFetch(url,options);
   notices.push({key,...JSON.parse(options.body)});
   return {ok:true};
 };
 const fresh=await mine(8,applicant);
 assert.equal(fresh.registration,"new");
 assert.deepEqual(Object.keys(fresh).sort(),["registration","revision"]);
 const registration={action:"register",name:profile(8).name,group:"girls"};
 await act(8,applicant,{...registration,email:profile(2).email},403);
 await act(8,applicant,{...registration,name:" "},400);
 for(const group of [undefined,"","x"]) await act(8,applicant,{...registration,group},400);
 const waiting=await act(8,applicant,registration);
 assert.equal(waiting.registration,"pending");
 assert.equal(waiting.notification,"sent");
 assert.equal((await act(8,applicant,registration)).registration,"pending");
 assert.equal(notices.length,1);
 assert.deepEqual(notices[0].to,[boss]);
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
   const {view}=await openPage("?pohled="+(data===queue?"vedouci":"brigadnik"),data);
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
 // What the newcomer chose is known from the first shift and cannot be cleared.
 assert.equal(queue.registrations[0].group,"girls");
 assert.deepEqual(accepted.members.filter(p=>p.email===email).map(p=>p.group),["girls"]);
 await write(desktop,"editMember",{id:accepted.members.find(p=>p.email===email).id,name:registration.name,email,group:""},400);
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
 assert.ok(!active.members && !active.registrations && active.role==="worker");
 await write(desktop,"archive",{id:accepted.members.find(p=>p.email===email).id});
 const archivedId=accepted.members.find(p=>p.email===email).id;
 assert.equal((await staff(8,undefined,applicant)).status,403);
 assert.equal(await askCode({invite}),403);
 await write(desktop,"restore",{id:archivedId});
 assert.equal((await staff(8,undefined,applicant)).status,401);
 await write(desktop,"archive",{id:archivedId});
 const another=await staffLogin(9,{invite,name:profile(9).name});
 globalThis.fetch=async()=>{throw Error("offline")};
 const stored=await act(9,another,{action:"register",name:profile(9).name,group:"boys"});
 assert.equal(stored.notification,"later");
 const saved=(await read(desktop)).registrations[0];
 globalThis.fetch=async()=>({ok:false});
 const approvedOffline=await write(desktop,"approveRegistration",{id:saved.id});
 assert.equal(approvedOffline.notification,"later");
 assert.ok(approvedOffline.members.some(m=>m.email===profile(9).email));
 db.exec("DELETE FROM outbox");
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
 for(const mail of sent) assert.deepEqual(mail.to,[boss]);
 assert.match(sent[0].text,/pohled=vedouci&test=1/);
 assert.match(sent[1].text,/pohled=brigadnik&test=1/);
 for(const [data,pattern] of [[start,/Odeslat žádost/],[pending,/Přejít ke schválení/],[queue,/Schválit.*Zamítnout/],[done,/Vynulovat zkoušku/]]){
   const {view}=await openPage("?test=1&pohled="+(data.registrations?"vedouci":"brigadnik"),data);
   assert.match(view.innerHTML,pattern);
 }
 await post(review,{action:"resetTrial"});
 assert.equal((await get(trial)).registration,"new");
 assert.deepEqual(await read(desktop),before);
 console.log("Private rehearsal, both email links, two devices, reset and untouched roster OK");
}
{
 // A person in the wrong view goes to their own one. Someone without access stays and gets a message.
 const open=async(search,refusal)=>{
  const went=[];
  const {element}=await openPage(search,async()=>({ok:false,status:403,json:async()=>refusal}),{location:{search,replace:url=>went.push(url)}});
  return [went.join(),element("#feedback").textContent];
 };
 assert.deepEqual(await open("",{error:"x"}),["/?pohled=brigadnik",""]);
 assert.deepEqual(await open("?pohled=brigadnik",{error:"x",role:"manager"}),["/?pohled=vedouci",""]);
 const [went,text]=await open("?pohled=brigadnik",{error:"x"});
 assert.equal(went,"");
 assert.match(text,/nemá přístup k rozpisu/);
 console.log("Everyone ends up in the view of their role OK");
}
env.STAFF_LOGIN_ENABLED="yes";
{
 const testDay="2027-12-13";
 await write(desktop,"setDayClosed",{day:testDay,closed:true});
 await write(helper,"availability",{...times,day:testDay},400);
 await write(desktop,"setDayClosed",{day:testDay,closed:false});
 await write(helper,"availability",{...times,day:testDay});
 const saved=(await read(desktop)).availability.find(row=>row.day===testDay);
 await write(helper,"editAvailability",{id:saved.id,day:testDay,start:"08:30",end:"13:00"});
 const roster=await write(desktop,"shift",{id:saved.id,day:testDay,start:"08:30",end:"13:00"});
 const shift=roster.shifts.find(row=>row.day===testDay);
 await write(desktop,"cancelShift",{id:shift.id,reason:""},400);
 const outbound=[];
 globalThis.fetch=async(_,options)=>{outbound.push(JSON.parse(options.body));return {ok:true}};
 const canceled=await write(desktop,"cancelShift",{id:shift.id,reason:"Málo práce na balení"});
 assert.equal(canceled.notification,"sent");
 assert.match(outbound[0].text,/Málo práce na balení/);
 assert.equal(outbound[0].reply_to,boss);
 const record=canceled.outcomes.at(-1);
 const self=await read(helper);
 assert.ok(self.ownOutcomes.some(row=>row.day===testDay&&row.reason==="Málo práce na balení"));
 assert.equal(self.outcomes,undefined);
 assert.equal((await write(desktop,"resendCancellation",{id:record.id})).notification,"sent");
 console.log("Closed days, availability edits, manager cancellation, reason and resend OK");
}
{
 const offerDay="2027-12-16";
 await write(desktop,"dayCapacity",{day:offerDay,pair:[2,2]});
 const offered=await write(desktop,"shift",{day:offerDay,start:"08:00",end:"12:00",duty:"labels"});
 const mineView=async()=>(await read(helper));
 const day=(await mineView()).crew[offerDay];
 assert.equal(day.limit,4);
 assert.deepEqual(day.people,[]);
 const {id}=offered.shifts.at(-1), offer=async()=>(await mineView()).shifts.find(s=>s.id===id);
 // Which duty it will be is up to the manager, the worker does not get it until the shift is confirmed.
 assert.equal(offered.shifts.at(-1).duty,"labels");
 assert.ok((await offer()).canRequest);
 assert.ok(!("duty" in await offer()));
 await write(desktop,"setDayClosed",{day:offerDay,closed:true});
 assert.equal(await offer(),undefined);
 console.log("Worker sees free shifts without a duty and none on closed days OK");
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
  assert.ok(!("duty" in first));
  assert.equal(requested.shifts.find(s=>s.id===open.id).status,"open");
  // The manager hears about it and the link leads straight to the shift.
  assert.deepEqual(outbound.map(m=>m.to),[[boss]]);
  assert.match(outbound[0].subject,/Zájem o volnou směnu .*09:00–13:30/);
  assert.ok(outbound[0].text.includes("Changed má zájem") && outbound[0].text.includes("den=2027-07-12&vypadek="+open.id));
  await act(2,two,{action:"requestOffer",id:open.id},400);
  assert.equal(outbound.length,1);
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
  await write(desktop,"editMember",{...profile(2),id:b.id,role:"manager"},400);
  const declined=await mine(4,four);
  assert.equal(declined.offerRequests.find(r=>r.id===pending.id).status,"closed");
  assert.ok(!declined.shifts.some(s=>s.id===open.id));
  assert.ok(!JSON.stringify(declined.offerRequests).includes(b.id));
  assert.deepEqual(outbound.map(m=>m.to),[[boss],[boss],[boss],[profile(2).email]]);
  assert.match(outbound[3].text,/09:00–13:30 · Štítky/);
  await write(desktop,"replace",{id:open.id,slot:pending.id},400);
  const empty=(await write(desktop,"shift",{...offer,day:"2027-07-13"})).shifts.at(-1);
  const canceled=(await act(4,four,{action:"requestOffer",id:empty.id})).offerRequests.at(-1);
  await write(desktop,"remove",{id:empty.id});
  assert.equal((await mine(4,four)).offerRequests.find(r=>r.id===canceled.id).status,"closed");
  assert.equal(outbound.length,5);
  console.log("Volná směna čeká na vedoucího, stažení a výběr fungují, ostatní dostanou anonymní stav.");
}

{
  // Everybody turns off the e-mails they do not want, the others and the app itself work as before.
  const outbound=[];
  globalThis.fetch=async(_,options)=>{outbound.push(JSON.parse(options.body));return {ok:true}};
  const slot={day:"2027-08-10",start:"09:00",end:"13:00"};
  const ask=async(day=slot.day)=>(await act(2,two,{action:"availability",...slot,day})).availability.at(-1).id;
  const sentTo=async work=>{outbound.length=0;const result=await work();return [result.notification,outbound.map(m=>m.to[0])]};
  assert.deepEqual([(await mine(2,two)).muted,(await read(desktop)).muted],[[],[]]);

  // Only the own ones, only those of the own role and never what comes as a surprise.
  for(const notice of ["availability","reschedule","cancel","registration","login",undefined,["decision"]]) await act(2,two,{action:"setNotice",notice,on:false},400);
  for(const on of [undefined,"false",0]) await act(2,two,{action:"setNotice",notice:"decision",on},400);
  for(const notice of ["confirmation","decision"]) await write(desktop,"setNotice",{notice,on:false},400);
  assert.deepEqual((await act(2,two,{action:"setNotice",notice:"confirmation",on:false,id:a.id,worker:a.id})).muted,["confirmation"]);
  assert.deepEqual((await read(desktop)).members.filter(p=>p.muted.length).map(p=>p.id),[b.id]);

  const confirm=async id=>write(desktop,"approve",{entries:[{id,start:slot.start,end:slot.end}]});
  const first=await ask();
  assert.deepEqual(await sentTo(()=>confirm(first)),["off",[]]);
  const shift=(await read(desktop)).shifts.at(-1);
  assert.equal(shift.worker,b.id);
  assert.deepEqual(await sentTo(()=>write(desktop,"reschedule",{id:shift.id,...slot,start:"10:00"})),["sent",[profile(2).email]]);
  await act(2,two,{action:"setNotice",notice:"decision",on:false});
  await act(2,two,{action:"absence",id:shift.id,note:"Nemůžu"});
  const requestId=(await read(desktop)).requests.at(-1).id;
  assert.deepEqual(await sentTo(()=>write(desktop,"denyCancellation",{id:shift.id,requestId})),["off",[]]);
  assert.deepEqual((await act(2,two,{action:"setNotice",notice:"decision",on:true})).muted,["confirmation"]);
  await act(2,two,{action:"absence",id:shift.id,note:"Nemůžu"});
  const again=(await read(desktop)).requests.at(-1).id;
  assert.deepEqual(await sentTo(()=>write(desktop,"denyCancellation",{id:shift.id,requestId:again})),["sent",[profile(2).email]]);
  assert.match(outbound[0].text,/Směna platí a máš na ni přijít/);
  assert.deepEqual(await sentTo(()=>write(desktop,"cancelShift",{id:shift.id,reason:"Málo práce"})),["sent",[profile(2).email]]);

  // A manager without an e-mail is not a failure. The other manager still gets it and answers go to a manager.
  assert.deepEqual((await write(desktop,"setNotice",{notice:"availability",on:false})).muted,["availability"]);
  assert.deepEqual(await sentTo(()=>act(2,two,{action:"availability",...slot,day:"2027-08-11"})),["off",[]]);
  const other="treti-vedouci@example.invalid";
  const added=(await write(desktop,"addMember",{email:other,name:"Třetí vedoucí",role:"manager"})).members.at(-1);
  assert.deepEqual(await sentTo(()=>act(2,two,{action:"availability",...slot,day:"2027-08-12"})),["sent",[other]]);
  assert.equal(outbound[0].reply_to,boss);
  await write(desktop,"deleteMember",{id:added.id});
  for(const {id} of (await mine(2,two)).availability.filter(row=>row.day.startsWith("2027-08"))) await act(2,two,{action:"withdraw",id});
  await write(desktop,"setNotice",{notice:"availability",on:true});
  await act(2,two,{action:"setNotice",notice:"confirmation",on:true});

  // The profile offers just what the server accepts.
  for(const [role,cookie,data] of [["vedouci",desktop,await read(desktop)],["brigadnik",two,await mine(2,two)]]) {
    const {view,run}=await openPage(`?pohled=${role}&cast=profil`,{...data,muted:data.role==="worker"?["decision"]:[]});
    assert.match(view.innerHTML,/<h1>Můj profil<\/h1>.*Které e-maily mi mají chodit.*přihlašovací kód/s);
    const offered=[...view.innerHTML.matchAll(/data-notice="(\w+)" (checked)?/g)].map(([,notice,on])=>[notice,Boolean(on)]);
    assert.deepEqual(offered,role==="vedouci"?["availability","offer","absence","registration"].map(notice=>[notice,true]):[["confirmation",true],["decision",false],["offers",true],["month",true]]);
    const send=data=>role==="vedouci"?write(desktop,"setNotice",data):act(2,cookie,{action:"setNotice",...data});
    for(const [notice] of offered) for(const on of [false,true]) await send({notice,on});
    assert.equal(run('tab'),"profil");
  }
  console.log("Own choice of e-mails in the profile, mandatory ones and other managers OK");
}

{
  // The manager writes a shift straight to a person, also afterwards when somebody came without a plan.
  const outbound=[], real=fixtureNow;
  globalThis.fetch=async(_,options)=>{outbound.push(JSON.parse(options.body));return {ok:true}};
  const slot={day:"2027-01-13",start:"09:00",end:"13:00",duty:"returns"};
  db.exec("UPDATE sessions SET expires=expires+40000000");
  fixtureNow=Date.parse("2027-01-13T10:00:00Z");
  await act(2,two,{action:"assign",...slot,worker:b.id},403);
  const {account}=await read(desktop);
  for(const worker of [undefined,"","nobody",account]) await write(desktop,"assign",{...slot,worker},400);
  for(const wrong of [{end:"09:00"},{duty:"x"},{day:"2026-12-31"},{day:undefined}]) await write(desktop,"assign",{...slot,...wrong,worker:b.id},400);

  // What the person asked for at that time is settled, the rest stays.
  const asked=(await act(2,two,{action:"availability",entries:[{...slot,start:"14:00",end:"16:00"},{...slot,day:"2027-01-14"}]})).availability.map(item=>item.id).slice(-2);
  await act(2,two,{action:"setNotice",notice:"confirmation",on:false});
  outbound.length=0;
  const running=await write(desktop,"assign",{...slot,end:"15:00",worker:b.id});
  const first=running.shifts.at(-1);
  assert.deepEqual([first.worker,first.status,first.duty,first.actual],[b.id,"confirmed","returns",undefined]);
  assert.deepEqual(running.availability.filter(item=>asked.includes(item.id)).map(item=>item.id),[asked[1]]);
  // It is news to the person, so the e-mail comes even to those who turned off confirmations.
  assert.equal(running.notification,"sent");
  assert.deepEqual(outbound.map(m=>m.to[0]),[profile(2).email]);
  assert.match(outbound[0].text,/Vedoucí ti zapsal směnu.*09:00–15:00 · Vratky.*požádej v rozpisu o zrušení/s);
  assert.match((await write(desktop,"assign",{...slot,start:"14:00",end:"16:00",worker:b.id},400)).error,/už má tenhle člověk jinou směnu/);

  // A day which is over brings the hours as well. They wait for approval like any others and nobody gets an e-mail.
  outbound.length=0;
  const past=await write(desktop,"assign",{...slot,day:"2027-01-12",worker:b.id});
  const worked=past.shifts.at(-1);
  assert.deepEqual([worked.actual,worked.reported,worked.approved,past.notification],[{start:540,end:780},{start:540,end:780},undefined,undefined]);
  assert.equal(outbound.length,0);
  assert.ok(past.reports["2027-01"].issues.some(({id,issue})=>id===worked.id&&issue==="Čeká na schválení"));
  assert.deepEqual((await mine(2,two)).shifts.find(item=>item.id===worked.id).actual,{start:540,end:780});
  await write(desktop,"approveHours",{id:worked.id});
  await write(desktop,"setDayClosed",{day:"2027-01-11",closed:true});
  await write(desktop,"assign",{...slot,day:"2027-01-11",worker:b.id},400);
  await write(desktop,"setDayClosed",{day:"2027-01-11",closed:false});

  // The form offers everybody active. In the past there is no free shift, nobody could ask for it.
  const state=await read(desktop);
  for(const [day,label] of [["2027-01-12","Vyber brigádníka"],["2027-01-14","Zatím nikdo, nabídnout jako volnou"]]) {
    const {view}=await openPage("?pohled=vedouci&cast=kalendar&den="+day,state);
    const choice=view.innerHTML.match(/<select name="worker"( required)?.*?<\/select>/s);
    assert.ok(choice[0].includes(label));
    assert.equal(Boolean(choice[1]),day==="2027-01-12");
    assert.deepEqual([...choice[0].matchAll(/value="([^"]+)"/g)].map(match=>match[1]).sort(),state.members.filter(p=>p.role==="worker"&&p.active).map(p=>p.id).sort());
  }
  await write(desktop,"reopenHours",{id:worked.id});
  for(const {id} of [worked]) await write(desktop,"clearActual",{id});
  for(const {id} of [worked,first]) await write(desktop,"cancelShift",{id,reason:"Zkouška"});
  await act(2,two,{action:"withdraw",id:asked[1]});
  await act(2,two,{action:"setNotice",notice:"confirmation",on:true});
  fixtureNow=real;
  console.log("Shift written straight to a person, also afterwards with the hours OK");
}

{
  // What people write into an e-mail stays a text, whatever it looks like. An urgent request says so.
  const outbound=[], real=fixtureNow;
  globalThis.fetch=async(_,options)=>{outbound.push(JSON.parse(options.body));return {ok:true}};
  fixtureNow=Date.parse("2027-01-13T10:00:00Z");
  const shift=(await write(desktop,"assign",{day:"2027-01-14",start:"08:00",end:"10:00",duty:"labels",worker:b.id})).shifts.at(-1);
  outbound.length=0;
  await act(2,two,{action:"absence",id:shift.id,note:'<b>Nemoc</b> & "horečka"'});
  const [{text,html}]=outbound;
  assert.ok(text.includes('Důvod: <b>Nemoc</b> & "horečka"'));
  assert.ok(html.includes("&lt;b&gt;Nemoc&lt;/b&gt; &amp; &quot;horečka&quot;"));
  assert.match(html,/<title>Urgentní · Žádost o zrušení směny<.*čtvrtek 14. ledna 2027<.*08:00–10:00<.*Štítky<.*href="[^"]*pohled=vedouci&amp;den=2027-01-14&amp;vypadek=[^"]*".*Otevřít žádost a rozhodnout<.*cast=profil"[^>]*>Můj profil</s);
  await write(desktop,"grantCancellation",{id:shift.id,requestId:(await read(desktop)).requests.at(-1).id,offer:false});
  // What always comes does not offer to be turned off.
  outbound.length=0;
  const other=(await write(desktop,"assign",{day:"2027-01-14",start:"08:00",end:"10:00",duty:"labels",worker:b.id})).shifts.at(-1);
  await write(desktop,"cancelShift",{id:other.id,reason:"Zkouška"});
  assert.equal(outbound.length,2);
  for(const mail of outbound) assert.doesNotMatch(mail.html+mail.text,/vypnout/);
  fixtureNow=real;
  console.log("Texts written by people are safe in e-mails OK");
}

{
  // Hours which do not belong to any shift. The manager writes them, they are approved at once and take no place.
  const real=fixtureNow;
  fixtureNow=Date.parse("2027-01-13T10:00:00Z");
  const entry={worker:b.id,day:"2027-01-12",hours:"2.5",reason:"Inventura <b>"};
  await act(2,two,{action:"addHours",...entry},403);
  const {account}=await read(desktop);
  for(const wrong of [{worker:""},{worker:account},{worker:"nobody"},{day:"2027-01-14"},{day:"2026-12-31"},{day:undefined},{hours:"0"},{hours:"-1"},{hours:"101"},{hours:"x"},{hours:[2]},{hours:undefined},{reason:" "},{reason:"x".repeat(251)}])
    await write(desktop,"addHours",{...entry,...wrong},400);
  const before=await read(desktop), row=plan=>plan.reports["2027-01"].rows.find(line=>line.name===before.members.find(p=>p.id===b.id).name);
  const after=await write(desktop,"addHours",entry), added=after.extras.at(-1);
  assert.deepEqual([added.worker,added.day,added.minutes,added.reason],[b.id,"2027-01-12",150,"Inventura <b>"]);
  assert.deepEqual([row(after).worked-row(before).worked,row(after).approved-row(before).approved],[150,150]);
  assert.deepEqual(after.reports["2027-01"].issues,before.reports["2027-01"].issues);
  assert.deepEqual(after.shifts,before.shifts);

  // The person sees it, somebody else does not.
  const own=await mine(2,two);
  assert.deepEqual(own.extras,[{id:added.id,day:"2027-01-12",minutes:150,reason:"Inventura <b>"}]);
  assert.deepEqual((await mine(4,four)).extras,[]);
  const page=await openPage("?pohled=brigadnik&cast=hodiny",{...own,shifts:[],ownOutcomes:[]});
  assert.match(page.view.innerHTML,/Hodiny mimo směny<span class="count">1<.*2,5 h.*Inventura &lt;b&gt;/s);
  page.run('hoursMonth="2027-01";draw()');
  assert.match(page.view.innerHTML,/Schváleno<\/span><strong[^>]*>2,5 h|Schváleno.{0,80}2,5 h/s);
  const hoursPage=await openPage("?pohled=vedouci&cast=hodiny",after);
  assert.match(hoursPage.view.innerHTML,/Hodiny mimo směny<span class="count">2,5 h<.*Inventura &lt;b&gt;.*data-action="removeHours".*data-action="addHours".*max="2027-01-13"/s);

  // Somebody with such hours cannot be deleted. Once removed they are gone everywhere and nobody removes them twice.
  assert.match((await write(desktop,"deleteMember",{id:b.id},400)).error,/archivaci/);
  await act(2,two,{action:"removeHours",id:added.id},403);
  const removed=await write(desktop,"removeHours",{id:added.id});
  assert.deepEqual([removed.extras.length,row(removed)],[before.extras.length,row(before)]);
  await write(desktop,"removeHours",{id:added.id},400);
  fixtureNow=real;
  console.log("Hours written outside of shifts go to the report and to the person OK");
}

{
  // On the first day of a month workers hear that another one has opened, once and in the morning.
  const outbound=[], real=fixtureNow;
  globalThis.fetch=async(_,options)=>{outbound.push(JSON.parse(options.body));return {ok:true}};
  const tick=async now=>{fixtureNow=Date.parse(now);outbound.length=0;await worker.tick(env);return outbound.filter(m=>/Zadej si/.test(m.subject)).map(m=>m.to[0]).sort()};
  db.exec("DELETE FROM settings WHERE key='month_announced'");
  // A new installation only remembers where it is.
  assert.deepEqual(await tick("2027-01-20T10:00:00Z"),[]);
  assert.deepEqual(await tick("2027-01-31T22:59:00Z"),[]);
  await act(2,two,{action:"setNotice",notice:"month",on:false});
  assert.deepEqual(await tick("2027-02-01T07:59:00Z"),[]);
  const everybody=(await read(desktop)).members.filter(p=>p.role==="worker"&&p.active&&p.name&&p.id!==b.id).map(p=>p.email).sort();
  assert.deepEqual(await tick("2027-02-01T08:00:00Z"),everybody);
  assert.match(outbound[0].subject,/Zadej si směny na duben 2027$/);
  assert.match(outbound[0].text,/pohled=brigadnik&cast=pridat&den=2027-04-01.*vypnout.*Můj profil/s);
  assert.deepEqual(await tick("2027-02-01T09:00:00Z"),[]);
  // The server was off on the first day, so it catches up later.
  assert.deepEqual(await tick("2027-03-04T12:00:00Z"),everybody);
  await act(2,two,{action:"setNotice",notice:"month",on:true});
  fixtureNow=real;
  console.log("Reminder of another month for those who want it OK");
}

{
  // Workers hear about free shifts in one message, after the manager adds nothing for ten minutes.
  const outbound=[], real=fixtureNow;
  globalThis.fetch=async(_,options)=>{outbound.push(JSON.parse(options.body));return {ok:true}};
  const later=seconds=>{fixtureNow+=seconds*1000};
  const tick=async()=>{outbound.length=0;await worker.tick(env);return outbound.map(m=>[m.to[0],[...m.text.matchAll(/ledna 2027 · ([0-9:–]+)/g)].map(match=>match[1])])};
  fixtureNow=Date.parse("2027-01-18T10:00:00Z");
  later(601);
  await worker.tick(env);
  const free=async(day,start,end)=>(await write(desktop,"shift",{day,start,end,duty:"labels"})).shifts.at(-1);
  const everybody=(await read(desktop)).members.filter(p=>p.role==="worker"&&p.active&&p.name);
  const early=await free("2027-01-20","08:00","12:00");
  assert.deepEqual(await tick(),[]);
  later(500);
  const second=await free("2027-01-19","14:00","16:00"), taken=await free("2027-01-20","13:00","15:00");
  later(500);
  assert.deepEqual(await tick(),[]);
  // Meanwhile one is gone, one worker is busy, one has already asked and one does not want these messages.
  const {revision}=await write(desktop,"remove",{id:taken.id});
  await write(desktop,"assign",{day:"2027-01-20",start:"10:00",end:"11:00",worker:a.id});
  await act(2,two,{action:"requestOffer",id:second.id});
  later(101);
  const news=new Map(await tick());
  assert.deepEqual([...news.keys()].sort(),everybody.map(p=>p.email).sort());
  assert.deepEqual(news.get(a.email),["14:00–16:00"]);
  assert.deepEqual(news.get(b.email),["08:00–12:00"]);
  assert.deepEqual(news.get(everybody.find(p=>![a.id,b.id].includes(p.id)).email),["14:00–16:00","08:00–12:00"]);
  const [message]=outbound.filter(m=>m.to[0]===b.email);
  assert.match(message.subject,/Volná směna · středa 20. ledna 2027 · 08:00–12:00/);
  assert.match(message.text,/pohled=brigadnik&volne=1.*vypnout.*Můj profil/s);
  assert.doesNotMatch(message.text,/Štítky/);
  // Only once, and it does not count as a change of the shift, so nobody gets a conflict.
  later(3600);
  assert.deepEqual(await tick(),[]);
  assert.equal((await read(desktop)).revision,revision+2);

  // A shift freed by a cancellation is offered to everybody but the one who cancelled it.
  await act(2,two,{action:"setNotice",notice:"offers",on:false});
  const busy=(await read(desktop)).shifts.find(s=>s.worker===a.id&&s.day==="2027-01-20");
  db.exec("DELETE FROM login_codes");
  const {challenge}=await (await staff(1,{email:a.email},"","/api/trial/code")).json();
  const pin=outbound.at(-1).text.match(/\d{6}/)[0];
  const again=(await staff(1,{challenge,code:pin},"","/api/trial/verify")).headers.get("set-cookie").split(";")[0];
  await act(1,again,{action:"absence",id:busy.id,note:"Nemůžu"});
  await write(desktop,"grantCancellation",{id:busy.id,requestId:(await read(desktop)).requests.at(-1).id,offer:true});
  later(601);
  const told=(await tick()).map(([to])=>to);
  assert.ok(!told.includes(a.email)&&!told.includes(b.email));
  assert.equal(told.length,everybody.length-2);
  // A failure is only written down, the server goes on.
  await free("2027-01-21","08:00","12:00");
  later(601);
  await worker.tick({...env,sendMail:async()=>{throw new Error("offline")}});
  await worker.tick({...env,DB:null});
  for(const {id} of (await read(desktop)).shifts.filter(s=>s.status==="open"&&s.day.startsWith("2027-01"))) await write(desktop,"remove",{id});
  await act(2,two,{action:"setNotice",notice:"offers",on:true});

  // The worker sees them on the first tab as well and the other one shows how many there are.
  const offer=(id,day)=>({id,day,start:480,end:720,status:"open",canRequest:true});
  const own={...await mine(2,two),shifts:[offer("x","2027-01-20"),offer("y","2027-01-21"),{...offer("z","2027-01-22"),canRequest:false}]};
  for(const part of ["","&cast=pridat"]) {
    const {view}=await openPage("?pohled=brigadnik"+part,own);
    assert.equal(view.innerHTML.match(/data-action="requestOffer"/g).length,2);
    assert.match(view.innerHTML,/data-tab="pridat".*?class="todo offered" title="Volné směny">2</s);
  }
  assert.doesNotMatch((await openPage("?pohled=brigadnik",{...own,shifts:[]})).view.innerHTML,/Volné směny/);
  fixtureNow=real;
  console.log("One message about free shifts for those who can take them OK");
}

{
  // Messages which could not be sent wait and go out later, in the same order and each of them once.
  const real=fixtureNow, realError=console.error, sent=[], log=[], short=mail=>[mail.to,mail.subject.split(" · ").find(part=>/směn/i.test(part))];
  let down=false, tries=0;
  const post={...env,sendMail:async mail=>{tries++;if(down) throw new Error("offline");sent.push(mail);}};
  const waiting=()=>db.prepare("SELECT COUNT(*) AS n FROM outbox").get().n, later=seconds=>{fixtureNow+=seconds*1000};
  const tick=async()=>{sent.length=tries=0;await worker.tick(post);return sent.map(short)};
  globalThis.fetch=async()=>{if(down) throw new Error("offline");return {ok:true}};
  fixtureNow=Date.parse("2027-01-18T10:00:00Z");
  for(let i=0;i<20&&waiting();i++){later(1000);await tick();}
  assert.equal(waiting(),0);
  console.error=text=>log.push(text);

  // The shift is assigned and cancelled during an outage. The person is told in this order, even though it was off for an hour.
  down=true;
  const assign=(day,worker)=>write(desktop,"assign",{day,start:"08:00",end:"12:00",worker});
  const first=await assign("2027-01-26",a.id);
  assert.equal(first.notification,"later");
  const {id}=first.shifts.at(-1), canceled=await write(desktop,"cancelShift",{id,reason:"Zavřeno"});
  assert.equal(canceled.notification,"later");
  assert.equal(waiting(),2);
  // Asking for the same message again does not add another one.
  await write(desktop,"resendCancellation",{id:canceled.outcomes.at(-1).id});
  assert.equal(waiting(),2);
  let attempts=0;
  for(let minute=0;minute<60;minute++){later(60);await tick();attempts+=tries;}
  assert.ok(attempts>=4&&attempts<=8,String(attempts));
  assert.equal(log.filter(line=>/zkusí se znovu/.test(line)).length,1);
  assert.doesNotMatch(log.join(),/@/);
  down=false;
  later(900);
  assert.deepEqual(await tick(),[[a.email,"Nová směna"],[a.email,"Směna zrušena"]]);
  assert.deepEqual([await tick(),waiting()],[[],0]);

  // A new message takes the older one with it and does not wait for the next attempt.
  down=true;
  await assign("2027-01-26",a.id);
  down=false;
  const passed=[];
  globalThis.fetch=async(_,options)=>{passed.push(JSON.parse(options.body).subject);return {ok:true}};
  assert.equal((await assign("2027-01-27",a.id)).notification,"sent");
  assert.deepEqual(passed.map(subject=>subject.match(/\d+\. ledna/)[0]),["26. ledna","27. ledna"]);
  assert.equal(waiting(),0);

  // One wrong address does not hold up the others and is given up after two days.
  const people=(await read(desktop)).members.filter(p=>p.role==="worker"&&p.active&&p.name).map(p=>p.email).sort();
  const broken={...post,sendMail:async mail=>{if(mail.to===a.email) throw new Error("550");sent.push(mail);}};
  const free=async(day,start,end)=>(await write(desktop,"shift",{day,start,end,duty:"labels"})).shifts.at(-1);
  const one=await free("2027-01-28","08:00","12:00"), two=await free("2027-01-29","08:00","12:00");
  later(601);
  sent.length=0;
  await worker.tick(broken);
  assert.deepEqual(sent.map(mail=>mail.to).sort(),people.filter(email=>email!==a.email));
  assert.equal(waiting(),1);
  log.length=0;
  for(let hour=0;hour<48;hour++){later(3600);await worker.tick(broken);}
  assert.deepEqual([waiting(),log.length],[0,1]);
  assert.match(log[0],/ani za dva dny · offers/);

  // An announcement is composed when it leaves: what is taken by then is not offered and nothing goes out when nothing is left.
  // The server is stopped in the middle and the rest still arrives, everybody hears about it once.
  fixtureNow=Date.parse("2027-01-19T10:00:00Z");
  db.exec("UPDATE settings SET value='0' WHERE key='offers_announced'");
  const other=await free("2027-01-29","13:00","15:00");
  later(601);
  sent.length=0;
  let stuck;
  worker.tick({...post,sendMail:mail=>sent.length===2?(stuck=mail.to,new Promise(()=>{})):(sent.push(mail),Promise.resolve())});
  await new Promise(resolve=>setTimeout(resolve,20));
  assert.ok(stuck);
  const before=sent.map(mail=>mail.to);
  await write(desktop,"remove",{id:one.id});
  later(61);
  await tick();
  assert.deepEqual([...before,...sent.map(mail=>mail.to)].sort(),people);
  for(const mail of sent) assert.ok(/29\. ledna/.test(mail.text)&&!/28\. ledna/.test(mail.text));
  const last=await free("2027-01-29","16:00","17:00");
  later(601);
  down=true;
  await tick();
  assert.equal(tries,3);
  for(const {id} of [two,other,last]) await write(desktop,"remove",{id});
  down=false;
  later(900);
  assert.deepEqual([await tick(),waiting()],[[],0]);
  console.error=realError;

  // The person who made the change is told about it.
  const {run,element}=await openPage("?pohled=vedouci",await read(desktop));
  run('announce({action:"cancelShift"},{notification:"later"})');
  assert.match(element("#feedback").textContent+element("#feedback").innerHTML,/Uloženo\. E-mail teď neodešel, aplikace to bude zkoušet znovu/);
  for(const {id} of (await read(desktop)).shifts.filter(s=>s.worker===a.id&&["2027-01-26","2027-01-27"].includes(s.day))) await write(desktop,"cancelShift",{id,reason:"Úklid"});
  fixtureNow=real;
  console.log("Messages from an outage or a restart arrive later, in order and once OK");
}

{
  // Whoever comes at least once a month stays signed in.
  const real=fixtureNow, day=86400000;
  globalThis.fetch=async(_,options)=>{code=JSON.parse(options.body).text.match(/[0-9]{6}/)?.[0];return {ok:true}};
  const fresh=await login();
  assert.equal(db.prepare("SELECT expires FROM sessions ORDER BY rowid DESC LIMIT 1").get().expires,Math.floor(fixtureNow/1000)+30*86400);
  const visit=async()=>(await call(undefined,fresh)).headers.get("set-cookie");
  fixtureNow+=day/2;
  assert.equal(await visit(),null);
  fixtureNow+=29*day;
  assert.equal(await visit(),`${fresh}; Path=/; Max-Age=2592000; Secure; HttpOnly; SameSite=Strict`);
  assert.equal(await visit(),null);
  fixtureNow+=29*day;
  assert.equal((await call(undefined,fresh)).status,200);
  fixtureNow+=30*day;
  assert.equal((await call(undefined,fresh)).status,401);
  fixtureNow=real;
  console.log("Signed in for a month from the last visit OK");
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
  const loader={...bounds,revision:1,shifts:[],availability:[],crew:{}};
  const remote={...loader,revision:2};
  let active=loader, posted;
  const {run,document,element}=await openPage("?pohled=brigadnik",async(_,opts)=>opts.method
    ? posted ? (posted.push(JSON.parse(opts.body)),{ok:true,status:200,json:async()=>({...loader,revision:4})})
      : {ok:false,status:409,json:async()=>({error:"Rozpis se změnil."})}
    : {ok:true,status:200,json:async()=>active});
  run('dirty=true; draft.set("2027-01-03",{day:"2027-01-03",start:"08:00",end:"09:00"})');
  await run('sync({action:"availability"})');
  assert.equal(run("dirty"),true);
  assert.equal(element("#refresh-schedule").hidden,false);
  active=remote;
  await run("sync()");
  assert.equal(run("state.revision"),1);
  // The label admits the clash, the draft stays and other work can still be saved.
  assert.equal(element("#sync").textContent,"Neuloženo");
  await run("sync(undefined,{applyRemote:true})");
  assert.equal(run("state.revision"),2);
  assert.equal(run('draft.get("2027-01-03").start'),"08:00");
  assert.equal(element("#refresh-schedule").hidden,true);
  // A change elsewhere is only announced. Saving goes on and names the revision the person was looking at.
  active={...loader,revision:3};
  run("dirty=true");
  await run("sync()");
  assert.equal(run("state.revision"),2);
  assert.equal(element("#sync").textContent,"Nové změny");
  posted=[];
  await run('save({action:"withdraw",id:"x"})');
  assert.deepEqual(posted,[{revision:2,action:"withdraw",id:"x"}]);
  assert.equal(run("state.revision"),4);
  assert.equal(element("#refresh-schedule").hidden,true);
  // Nor does a refresh redraw the page under someone who is just filling in a field.
  active={...loader,revision:5};
  document.activeElement={matches:()=>true};
  await run("sync()");
  assert.equal(run("state.revision"),4);
  document.activeElement=null;
  await run("sync()");
  assert.equal(run("state.revision"),5);
  console.log("Souběžná změna nevymaže rozpracovanou žádost a lze ji načíst bez opakovaného zápisu.");
}

{
  delete env.TEST_SKIP_AVAILABILITY_WINDOW;
  const regular=await act(2,two,{action:"availability",day:"2027-01-21",start:"08:15",end:"09:45"});
  assert.ok(regular.availability.some(a=>a.day==="2027-01-21" && a.start===495 && a.end===585));
  // It is December, so people apply until the end of February, on the first day of the month as well as on the last one.
  const today=fixtureNow;
  const edge=await write(desktop,"shift",{day:"2027-02-26",start:"08:00",end:"12:00",duty:"returns"}), last=edge.shifts.at(-1);
  const next=(await write(desktop,"shift",{day:"2027-03-01",start:"08:00",end:"12:00",duty:"returns"})).shifts.at(-1);
  for(const now of ["2026-11-30T23:00:00Z","2026-12-31T22:59:00Z"]) {
    fixtureNow=Date.parse(now);
    const seen=await mine(2,two);
    assert.equal(seen.openUntil,"2027-02-28");
    assert.deepEqual([last,next].map(shift=>seen.shifts.some(s=>s.id===shift.id)),[true,false]);
    assert.ok(seen.crew["2027-02-28"]&&!seen.crew["2027-03-01"]);
    const id=(await act(2,two,{action:"availability",day:"2027-02-28",start:"08:15",end:"09:45"})).availability.at(-1).id;
    await act(2,two,{action:"withdraw",id});
    await act(2,two,{action:"availability",day:"2027-03-01",start:"08:15",end:"09:45"},400);
    await act(2,two,{action:"requestOffer",id:next.id},400);
  }
  // March opens at midnight in Prague.
  fixtureNow=Date.parse("2026-12-31T23:00:00Z");
  assert.equal((await mine(2,two)).openUntil,"2027-03-31");
  await act(2,two,{action:"withdraw",id:(await act(2,two,{action:"availability",day:"2027-03-31",start:"08:15",end:"09:45"})).availability.at(-1).id});
  fixtureNow=today;
  for(const {id} of [last,next]) await write(desktop,"remove",{id});
  console.log("Běžný brigádník může plánovat v povoleném období a pozdější nabídky nevidí.");
}

{
  // Unrelated changes sent at the same moment are all stored, only a clash over one record is refused.
  const {revision,shifts}=await read(desktop);
  const send=entries=>Promise.all(entries.map(async entry=>(await call({revision,...entry},desktop)).status));
  const days=["2027-08-03","2027-08-04","2027-08-05"];
  assert.deepEqual(await send(days.map(day=>({...times,day,action:"shift"}))),[200,200,200]);
  const after=await read(desktop);
  assert.equal(after.revision,revision+3);
  assert.equal(after.shifts.length,shifts.length+3);
  // Both requests must really change the record, whichever comes first.
  const {id,duty:current}=shifts.find(shift=>shift.status==="open");
  assert.deepEqual((await send(["returns","packing","labels"].filter(duty=>duty!==current).map(duty=>({action:"setDuty",id,duty})))).sort(),[200,409]);
  // The week form replaces all days at once, so an older copy must not undo a newer one.
  const week=after.capacity.week;
  assert.deepEqual((await send([1,2].map(n=>({action:"weekCapacity",week:[[n,n],...week.slice(1)]})))).sort(),[200,409]);
  for(const wrong of [undefined,"1",-1,revision+1000]) await write(desktop,"weekCapacity",{week,revision:wrong},409);
  await write(desktop,"weekCapacity",{week});
  // A record withdrawn meanwhile is a clash as well, not a missing permission.
  const slot=(await act(4,four,{action:"availability",day:"2027-01-22",start:"08:00",end:"12:00"})).availability.at(-1);
  const seen=(await read(desktop)).revision;
  await act(4,four,{action:"withdraw",id:slot.id});
  await write(desktop,"shift",{id:slot.id,day:slot.day,start:"08:00",end:"12:00",revision:seen},409);
  await act(4,four,{action:"withdraw",id:slot.id,revision:seen},409);
  await act(4,four,{action:"withdraw",id:slot.id},403);
  console.log("Souběžné zápisy: nesouvisející změny projdou všechny, kolize se hlásí jen u stejného záznamu.");
}

{
  // A bug in our own code must not look like a lost connection, and the server log must help without leaking data.
  async function open(fetch) {
    const logged=[];
    const {element}=await openPage("?pohled=brigadnik",fetch,{console:{error:error=>logged.push(error)}});
    return {label:element("#sync").textContent,text:element("#feedback").textContent,logged:logged.length};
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
    assert.equal((await call({email:boss},"","/api/trial/code")).status,502);
  } finally {console.error=originalError;}
  assert.match(lines[0],/GET \/registrace\/….*database is locked/s);
  assert.match(lines[1],/Odesílatel odpověděl 403/);
  assert.ok(!lines.join().includes("tajny-token") && !lines.join().includes("@example"));
  console.log("Program errors differ from lost connection and the server log is useful without personal data OK");
}

{
  // Data of the prototype, one JSON including its older shapes, move to tables without a loss.
  const old=new DatabaseSync(":memory:");
  old.exec("PRAGMA foreign_keys=ON");
  migrate(old,3);
  const day="2027-03-02", slot={day,start:480,end:780}, member="m-1";
  const payload={
    members:[{id:member,name:"Jana",email:"jana@example.invalid",group:"girls",hourlyRate:150,active:true,version:2,
      rateHistory:[{from:"2027-01-01",rate:140},{from:"2027-03-01",rate:150}]},
      {id:"m-2",name:"",email:"petr@example.invalid",active:false,version:1}],
    registrations:[{id:"r-1",name:"Nový",email:"novy@example.invalid"}],
    availability:[{id:"a-1",...slot},{id:"a-2",...slot,worker:member}],
    shifts:[
      {id:"s-1",...slot,status:"confirmed",actual:{start:480,end:770}},
      {id:"s-2",...slot,status:"confirmed",worker:member,duty:"labels",confirmedAt:5,reported:{start:480,end:780},
        actual:{start:480,end:760},actualReason:"Oprava",approved:true,approvedAt:9,
        changes:[{kind:"rescheduled",at:7,before:{day:"2027-03-01",start:1,end:2},after:slot}]},
      {id:"s-3",...slot,status:"open",note:""},{id:"s-4",...slot,status:"open"},
      {id:"s-5",day:"2027-03-03",start:480,end:780,status:"confirmed",worker:member,pending:"q-1"}],
    requests:[{id:"q-1",shift:"s-5",worker:member,day:"2027-03-03",start:480,end:780,reason:"Nemoc",requested:3,urgent:true,status:"pending"}],
    offerRequests:[{id:"o-1",shift:"s-4",worker:member,...slot,status:"pending",requestedAt:4}],
    outcomes:[{id:"e-1",shift:"gone",worker:member,...slot,at:6,reason:"Málo práce",kind:"managerCanceled"}],
    capacity:{week:[[1,2],[3,4],[5,6],[7,8],[9,10],[0,0],[1,0]],days:{[day]:[1,1]},closedDays:{[day]:true,"2027-03-04":true}},
    closed:{"2027-02":{at:8,version:2,week:[[1,1],[1,1],[1,1],[1,1],[1,1],[0,0],[0,0]],report:{rows:[],issues:[],preview:false}}},
    monthLog:[{month:"2027-02",at:7,action:"reopenMonth",reason:"Oprava"},{month:"2027-02",at:8,action:"closeMonth"}],
    invite:"token"
  };
  old.prepare("INSERT INTO schedules VALUES(?,?,?)").run("private-roster-2027",41,JSON.stringify(payload));
  migrate(old);
  addManager(old,{email:boss,name:"Vedoucí"});
  const moved={...env,DB:old};
  globalThis.fetch=async(_,options)=>{code=JSON.parse(options.body).text.match(/[0-9]{6}/)[0];return {ok:true}};
  const ask=(path,body,cookie="")=>worker.fetch(new Request(origin+path,{method:body?"POST":"GET",
    headers:{cookie,origin,"Content-Type":"application/json"},body:JSON.stringify(body)}),moved);
  const {challenge}=await (await ask("/api/trial/code",{email:boss})).json();
  const cookie=(await ask("/api/trial/verify",{challenge,code})).headers.get("set-cookie").split(";")[0];
  const {reports,replacements,role,account,firstDay,lastDay,revision,...plan}=await (await ask("/api/schedule",undefined,cookie)).json();
  const [preview,approved,noted,open,waiting]=payload.shifts;
  assert.deepEqual([revision,firstDay,lastDay],[42,"2027-01-01","2027-12-31"]);
  assert.equal(plan.members.at(-1).id,account);
  assert.deepEqual({...plan,members:workers(plan)},{...payload,capacity:{...payload.capacity,past:{},openedDays:{}},registrations:payload.registrations.map(r=>({...r,group:"boys"})),
    muted:[], extras:[],
    members:[{...payload.members[0],role:"worker",muted:[]},{...payload.members[1],role:"worker",group:"boys",hourlyRate:null,rateHistory:[],muted:[]}],
    availability:[{...payload.availability[0],worker:"preview"},payload.availability[1]],
    shifts:[{...preview,worker:"preview",duty:"packing",reported:preview.actual,changes:[]},approved,
      {...noted,absent:"preview",duty:"packing",changes:[]},{...open,duty:"packing",changes:[]},{...waiting,duty:"packing",changes:[]}],
    offerRequests:[{...payload.offerRequests[0],duty:"packing"}], outcomes:[{...payload.outcomes[0],duty:"packing"}]
  });
  // An untouched record keeps its revision, so moved data do not cause false clashes.
  assert.equal((await ask("/api/schedule",{action:"setDuty",id:"s-4",duty:"returns",revision:41},cookie)).status,200);
  assert.equal((await ask("/api/schedule",{action:"setDuty",id:"s-1",duty:"returns",revision:41},cookie)).status,200);
  console.log("Move of prototype data from JSON to tables OK");
}

{
  // Every tab of both roles. Whatever people write must stay text, "bad" would otherwise become an element.
  fixtureNow=Date.parse("2027-01-15T12:00:00Z");
  const bad='<i id="x">', safe="&lt;i id=&quot;x&quot;&gt;";
  const person=(id,more)=>({id,name:id.toUpperCase()+" "+bad,email:bad+"@example.invalid",active:true,role:"worker",group:"girls",...more});
  const at=(id,day,more)=>({id,day,start:480,end:780,status:"confirmed",worker:"a",duty:"packing",...more});
  const time={start:480,end:780};
  const state={...bounds,revision:1,account:"boss",invite:"token",closed:{},
    members:[person("boss",{role:"manager"}),person("a"),person("b"),person("c",{active:false})],
    registrations:[{id:"r",name:bad,email:bad}], availability:[{id:"want",worker:"b",day:"2027-01-20",...time}], offerRequests:[],
    shifts:[at("leaving","2027-01-18",{pending:"q"}),at("gap","2027-01-20",{status:"open",worker:undefined,absent:"a",note:bad}),
      at("missing","2027-01-04"),at("recorded","2027-01-05",{actual:{start:480,end:790},reported:time,actualReason:bad}),
      at("approved","2027-01-06",{worker:"b",actual:time,reported:time,approved:true}),at("planned","2027-01-21",{worker:"b"})],
    replacements:{gap:["want"]},
    requests:[{id:"q",shift:"leaving",worker:"a",day:"2027-01-18",...time,reason:bad,requested:1,urgent:true,status:"pending"},
      {id:"old",shift:"gone",worker:"b",day:"2027-01-07",...time,reason:bad,requested:1,decided:2,status:"approved"}],
    outcomes:[{id:"o",worker:"b",day:"2027-01-05",...time,kind:"managerCanceled",reason:bad}],
    capacity:{week:Array(7).fill([2,2]),days:{},closedDays:{}},
    reports:{"2027-01":{rows:[{name:bad,worked:600,approved:300}],issues:[{id:"leaving",issue:"Žádost o zrušení"},
      {id:"missing",issue:"Chybí docházka"},{id:"planned",issue:"Chybí docházka"},{id:"recorded",issue:"Čeká na schválení"}]}},
    monthLog:[{month:"2027-01",at:1,action:"reopenMonth",reason:bad}]
  };
  const show=async(search,data=state)=>{
    const {view}=await openPage(search,data);
    assert.ok(!view.innerHTML.includes(bad),search);
    assert.ok(view.innerHTML.includes(safe),search);
    return view.innerHTML;
  };
  const current=html=>html.match(/data-tab="(\w+)" aria-current="page"/)[1];

  // The overview gathers everything to be dealt with and the tab says how much it is.
  const overview=await show("?pohled=vedouci");
  assert.equal(current(overview),"prehled");
  assert.match(overview,/title="Čeká na vyřízení">6</);
  for(const title of ["Žádosti o zrušení","Volné směny a náhrady","Směny k potvrzení","Žádosti o registraci","Docházka ke schválení","Chybí docházka"])
    assert.match(overview,new RegExp(`<h2>.*?${title}<span class="todo">1<`),title);
  assert.match(overview,/data-action="approveHours" data-id="recorded" aria-label="Schválit 5,17 h"/);
  // Two requests of one person are one line, so the heading says how many people they come from.
  assert.match(overview,/Směny k potvrzení<span class="todo">1<\/span><span class="count">od 1 člověka</);
  const quiet={...state,registrations:[],availability:[],shifts:[],requests:[]};
  assert.match((await openPage("?pohled=vedouci",quiet)).view.innerHTML,/Všechno je vyřízené/);

  // An unknown part opens the first tab, the e-mail about a cancellation opens the calendar.
  assert.equal(current(await show("?pohled=vedouci&cast=nic")),"prehled");
  assert.equal(current(await show("?pohled=vedouci&vypadek=leaving&den=2027-01-18")),"kalendar");
  // The weeks which are over show only numbers in the running month, the others have names as well.
  const calendar=await show("?pohled=vedouci&cast=kalendar&den=2027-01-05");
  const cell=day=>calendar.match(new RegExp(`data-day="${day}" aria-pressed.*?</button>`,"s"))[0];
  assert.doesNotMatch(cell("2027-01-04"),/day-people/);
  assert.match(cell("2027-01-18"),/1 z 4 míst, Chybí 3, 1 žádost o zrušení.*day-people/s);
  for(const text of ["Kapacita na týden","Kapacita dne","Přidat směnu","Zavřít den pro nové směny","Ukončené směny \\(1\\)","Znovu poslat e-mail"]) assert.match(calendar,new RegExp(text));

  // Only an exception is written next to a shift, one which is simply confirmed has no status.
  for(const [day,text] of [["2027-01-04","Chybí docházka"],["2027-01-05","Ke schválení"],["2027-01-06","Schváleno"],["2027-01-18","Žádost o zrušení"],["2027-01-21",undefined]])
    assert.equal((await show("?pohled=vedouci&cast=kalendar&den="+day)).split("manager-detail")[1].match(/class="status .*?<\/svg>([^<]+)/s)?.[1],text,day);
  // A day counts only applicants who can still be confirmed, those who meanwhile have another shift are left out.
  const applied=async replacements=>(await show("?pohled=vedouci&cast=kalendar&den=2027-01-20",{...state,replacements,
    offerRequests:[{id:"offer",shift:"gap",worker:"b",day:"2027-01-20",...time,duty:"packing",status:"pending"}]})).match(/data-day="2027-01-20" aria-pressed.*?aria-label="[^"]*?, (\d+ zájemc?[a-z]+)/s)[1];
  assert.equal(await applied({gap:["want"]}),"1 zájemce");
  assert.equal(await applied({gap:["want","offer"]}),"2 zájemci");

  const closing=await show("?pohled=vedouci&cast=hodiny");
  assert.match(closing,/zbývá vyřešit <strong>4<.*Chybí docházka<span class="count">1<.*Směna ještě neproběhla<span class="count">1<.*Stáhnout Excel.*data-action="closeMonth" disabled>/s);
  const locked=await show("?pohled=vedouci&cast=hodiny",{...state,closed:{"2027-01":{version:2}},reports:{"2027-01":{rows:[],issues:[]}}});
  assert.match(locked,/Uzavřeno · revize 2.*Důvod opětovného otevření/s);
  assert.doesNotMatch(locked,/data-action="closeMonth"/);
  const people=await show("?pohled=vedouci&cast=lide");
  for(const text of ["Registrační odkaz","Vyzkoušet registraci a schválení","Přidat člověka ručně","Archiv \\(1\\)","Historie žádostí o zrušení \\(1\\)","Interní sazba"]) assert.match(people,new RegExp(text));

  // Nothing that hurts happens without a question.
  const sent=[], asked=[];
  let agree=false;
  const {run,element}=await openPage("?pohled=vedouci",async(_,opts)=>{
    if(opts.method) sent.push(JSON.parse(opts.body).action);
    return {ok:true,status:200,json:async()=>state};
  },{confirm:text=>{asked.push(text);return agree}});
  const risky=[["remove","gap"],["noShow","missing"],["clearActual","recorded"],["reopenHours","approved"],["grantCancellation","leaving"],
    ["denyCancellation","leaving"],["approveRegistration","r"],["rejectRegistration","r"],["rotateInvite",""],["deleteMember","c"],["closeMonth",""],["toggleDayClosed",""]];
  const tryAll=async()=>{
    for(const [action,id] of risky) {
      await run(`run("${action}","${id}")`);
      await new Promise(resolve=>setImmediate(resolve));
    }
  };
  await tryAll();
  assert.deepEqual([sent.length,asked.length],[0,risky.length]);
  agree=true;
  await tryAll();
  assert.deepEqual(sent,risky.map(([action])=>action==="toggleDayClosed"?"setDayClosed":action));
  // Someone with a shift ahead cannot be archived.
  await run('run("archive","a")');
  assert.equal(sent.length,risky.length);
  assert.match(element("#feedback").textContent,/Před archivací vyřeš budoucí potvrzené směny \(1\)/);

  const mine={...bounds,revision:1,closed:{},availability:[{id:"w",day:"2027-01-25",start:540,end:840}],offerRequests:[],ownOutcomes:[{day:"2027-01-19",...time,reason:bad,kind:"managerCanceled"}],
    shifts:[at("missing","2027-01-04",{actual:time,reported:{start:480,end:790},actualReason:bad}),at("late","2027-01-05"),at("next","2027-01-18"),at("offer","2027-01-26",{status:"open",canRequest:true})],
    crew:{"2027-01-18":{people:[{name:bad,duties:["labels"]}],limit:4},"2027-01-26":{people:[],limit:4}}};
  const first=await show("?pohled=brigadnik",mine);
  assert.equal(current(first),"smeny");
  assert.match(first,/title="Chybí docházka">1</);
  assert.match(first,/Zapiš docházku.*Nejbližší směna.*za 3 dny.*Čeká na vedoucího.*Zrušené směny/s);
  assert.equal(current(await show("?pohled=brigadnik&cast=hodiny",mine)),"hodiny");
  // Confirmed shifts have no status under a heading which says it already, a request to cancel does.
  const coming=await show("?pohled=brigadnik",{...mine,shifts:[...mine.shifts,at("later","2027-01-21"),at("leaving","2027-01-22",{pending:"q"})]});
  const later=coming.match(/Další potvrzené směny<span class="count">2<.*?<\/section>/s)[0];
  assert.deepEqual([...later.matchAll(/class="status .*?<\/svg>([^<]+)/gs)].map(found=>found[1]),["Čeká na zrušení"]);
  // A shift cannot be added to a day which is over, not even to one with an own shift.
  const over=await openPage("?pohled=brigadnik&cast=pridat",{...mine,crew:{...mine.crew,"2027-01-04":{people:[{name:"Ty",duties:["packing"]}],limit:4}}});
  for(const [day,offers] of [["2027-01-04",false],["2027-01-18",true]]) {
    over.tap({pick:day});
    assert.equal(over.view.innerHTML.includes(`data-action="toggleDraftDay" data-id="${day}"`),offers,day);
  }
  // Usual times fill in the days without typing, the most frequent comes first.
  const adding=await openPage("?pohled=brigadnik&cast=pridat&den=2027-01-26",mine);
  assert.match(adding.view.innerHTML,/data-action="requestOffer" data-id="offer"/);
  adding.tap({pick:"2027-01-26"});
  adding.run('tab="cas";draw()');
  assert.equal(adding.run("usualTimes().join()"),"08:00–13:00,09:00–14:00");
  adding.run('takeUsualTime("09:00–14:00");draw()');
  assert.match(adding.view.innerHTML,/09:00–14:00<\/strong>.*class="primary send" >.*Odeslat 1 žádost</s);
  console.log("Tabs of both roles, everything to decide in one place, questions before risky actions and escaped texts OK");
}

{
  // The next year needs no change of the code.
  // It opens in November together with January, Prague time.
  for(const [now,last] of [["2027-01-01T12:00:00Z","2027-12-31"],["2027-10-31T22:59:00Z","2027-12-31"],["2027-10-31T23:00:00Z","2028-12-31"]]) {
    fixtureNow=Date.parse(now);
    assert.equal((await read(await login())).lastDay,last);
  }
  fixtureNow=Date.parse("2027-12-20T12:00:00Z");
  globalThis.fetch=async(_,options)=>{code=JSON.parse(options.body).text.match(/[0-9]{6}/)?.[0];return {ok:true}};
  const manager=await login();
  db.exec("DELETE FROM login_codes");
  const {challenge}=await (await staff(2,{email:profile(2).email},"","/api/trial/code")).json();
  const worker2=(await staff(2,{challenge,code},"","/api/trial/verify")).headers.get("set-cookie").split(";")[0];
  const day="2028-01-10", slot={day,start:"08:00",end:"13:00"};
  const offered=await act(2,worker2,{action:"availability",...slot});
  assert.equal(offered.lastDay,"2028-12-31");
  await act(2,worker2,{action:"availability",...slot,day:"2028-03-10"},400);
  const id=offered.availability.find(item=>item.day===day).id;
  const planned=await write(manager,"shift",{...slot,id});
  const shift=planned.shifts.find(item=>item.day===day);
  for(const outside of ["2026-12-31","2029-01-01"]) await write(manager,"shift",{...slot,day:outside},400);
  await write(manager,"shift",{...slot,day:"2028-02-29"});
  await write(manager,"actual",{...slot,id:shift.id});
  await write(manager,"approveHours",{id:shift.id});
  db.exec("UPDATE sessions SET expires=expires+4000000");
  fixtureNow=Date.parse("2028-01-31T12:00:00Z");
  const extra={worker:shift.worker,day:"2028-01-20",hours:"2",reason:"Inventura"};
  const {id:written}=(await write(manager,"addHours",extra)).extras.at(-1);
  const closed=await write(manager,"closeMonth",{month:"2028-01"});
  // A closed month keeps the hours written outside of shifts as they are.
  await write(manager,"addHours",extra,423);
  await write(manager,"removeHours",{id:written},423);
  fixtureNow=Date.parse("2027-12-20T12:00:00Z");
  assert.equal(closed.reports["2028-01"].rows.find(row=>row.approved).approved,420);
  assert.ok(closed.reports["2027-07"].rows.length);
  const file=await call({revision:closed.revision,action:"exportHours",month:"2028-01"},manager);
  assert.match(file.headers.get("content-disposition"),/YourGames_Leden_2028/);
  assert.match(Buffer.from(await file.arrayBuffer()).toString(),/Leden 2028/);
  const show=async(search,state)=>(await openPage(search,state)).view.innerHTML;
  const january=await show("?pohled=vedouci&cast=hodiny&den="+day,closed);
  assert.match(january,/<option value="2028-01" selected>Leden 2028</);
  assert.match(january,/data-month="2027-12" aria-label="Předchozí měsíc"/);
  assert.match(january,/data-month="2028-02" aria-label="Další měsíc"/);
  assert.match(january,/Uzavřeno · revize 1/);
  // Yearly hours start again in January.
  assert.match(january,/7 h \/ 300 h/);
  assert.match(january,/Hodiny mimo směny<span class="count">2 h</);
  assert.doesNotMatch(january,/data-action="(add|remove)Hours"/);
  assert.match(await show("?pohled=vedouci&cast=kalendar",closed),/<option value="2027-12" selected>/);
  assert.match(await show("?pohled=vedouci&cast=kalendar&den=2031-05-05",closed),/<option value="2028-12" selected>/);
  console.log("Planning, closing and export continue in the next year OK");
}

{
  // The top bar shows who is signed in and signing out ends just this one session.
  const own=new DatabaseSync(":memory:");
  migrate(own);
  addManager(own,{email:boss,name:"Jana Vedoucí"});
  const here={...env,DB:own,STAFF_LOGIN_ENABLED:"yes",SELF_REGISTRATION:"yes"};
  globalThis.fetch=async(_,options)=>{code=JSON.parse(options.body).text.match(/[0-9]{6}/)?.[0];return {ok:true}};
  const ask=(path,body,cookie="",extra={})=>worker.fetch(new Request(origin+path,{method:body?"POST":"GET",
    headers:{cookie,origin,"Content-Type":"application/json",...extra},body:JSON.stringify(body)}),here);
  const signIn=async details=>{
    own.exec("DELETE FROM login_codes");
    const {challenge}=await (await ask("/api/trial/code",details)).json();
    return (await ask("/api/trial/verify",{challenge,code})).headers.get("set-cookie").split(";")[0];
  };
  const who=async cookie=>(await (await ask("/api/account",undefined,cookie)).json()).account;
  const manage=async(data,cookie)=>{
    const {revision}=await (await ask("/api/schedule",undefined,cookie)).json();
    const response=await ask("/api/schedule",{revision,...data},cookie);
    assert.equal(response.status,200);
    return response.json();
  };
  assert.equal(await who(),null);
  assert.equal(await who("__Host-roster-trial="+"a".repeat(72)),null);
  const manager=await signIn({email:boss}), other=await signIn({email:boss});
  assert.deepEqual(await who(manager),{name:"Jana Vedoucí",email:boss,role:"manager"});

  const {invite}=await manage({action:"rotateInvite"},manager);
  const email="nova@example.invalid", name="Eva Nová";
  const eva=await signIn({email,invite,name});
  assert.deepEqual(await who(eva),{name:"",email,role:"applicant"});
  const {revision}=await (await ask("/api/mine",undefined,eva)).json();
  assert.equal((await ask("/api/mine",{action:"register",name,group:"girls",revision},eva)).status,200);
  assert.deepEqual(await who(eva),{name,email,role:"applicant"});
  const {registrations}=await (await ask("/api/schedule",undefined,manager)).json();
  const {members}=await manage({action:"approveRegistration",id:registrations[0].id},manager);
  assert.deepEqual(await who(eva),{name,email,role:"worker"});
  const {id}=members.find(person=>person.email===email);
  // An archived person is refused, but still sees which account it is about and can leave it.
  await manage({action:"archive",id},manager);
  assert.equal((await ask("/api/mine",undefined,eva)).status,403);
  assert.deepEqual(await who(eva),{name,email,role:"worker"});
  await manage({action:"restore",id},manager);
  assert.equal(await who(eva),null);
  assert.equal((await ask("/api/mine",undefined,eva)).status,401);

  assert.equal((await ask("/api/logout",{},manager,{origin:"https://jinde.example.invalid"})).status,403);
  assert.equal((await ask("/api/logout",undefined,manager)).status,403);
  assert.ok(await who(manager));
  const left=await ask("/api/logout",{},manager);
  assert.equal(left.status,200);
  assert.match(left.headers.get("set-cookie"),/^__Host-roster-trial=; Path=\/; Max-Age=0; Secure; HttpOnly/);
  assert.equal(await who(manager),null);
  assert.equal((await ask("/api/schedule",undefined,manager)).status,401);
  assert.ok(await who(other));
  assert.equal((await ask("/api/logout",{})).status,200);

  for(const path of ["/","/prihlaseni","/registrace/"+invite,"/registrace/neplatny"]) {
    const page=await (await ask(path)).text();
    assert.match(page,/id="account-button"/);
    assert.equal((page.match(/type="radio" name="group" value="(girls|boys)" required/g)||[]).length,path.endsWith(invite)?2:0);
    assert.match(page,/<script data-cfasync="false" defer src="\/account.js">/);
    assert.ok(!page.includes("<!--"+"header"));
  }
  const fonts=assets["style.css"].match(/\/fonts\/[^)]+/g);
  assert.equal(new Set(fonts).size,Object.keys(assets.fonts).length);
  for(const path of fonts) {
    const font=await ask(path);
    assert.equal(font.headers.get("content-type"),"font/woff2");
    assert.match(font.headers.get("cache-control"),/^public/);
  }
  assert.equal((await ask("/fonts/neni.woff2")).status,404);
  // The icon for the home screen of a phone.
  const {icons,start_url}=await (await ask("/manifest.webmanifest")).json();
  assert.equal(start_url,"/");
  for(const path of ["/ikona-180.png",...icons.map(icon=>icon.src)]) {
    const icon=await ask(path);
    assert.equal(icon.headers.get("content-type"),"image/png");
    assert.equal(Buffer.from(await icon.arrayBuffer()).readUInt32BE(16),Number(path.match(/\d+/)[0]));
  }
  assert.match(await (await ask("/")).text(),/rel="apple-touch-icon" href="\/ikona-180.png">\s*<link rel="manifest"/);
  assert.equal((await ask("/")).headers.get("cache-control"),"no-store");
  assert.equal((await ask("/")).headers.get("app-version"),assets.version);
  console.log("Signed-in account in the top bar, sign-out and fonts OK");
}

{
  // An open page loads a new version by itself, but never under somebody's hands and never with unsaved work.
  assert.match(assets["app.js"],new RegExp(`^"use strict";\nconst appVersion = "${assets.version}";`));
  const search="?pohled=brigadnik&cast=pridat&den=2027-01-21", stored=new Map();
  const sessionStorage={getItem:key=>stored.get(key)??null,setItem:(key,value)=>stored.set(key,value),removeItem:key=>stored.delete(key)};
  let version=assets.version, reloaded=0, top;
  const open=()=>openPage(search,async()=>({ok:true,status:200,headers:new Headers({"App-Version":version}),
    json:async()=>({...bounds,role:"worker",revision:1,shifts:[],availability:[],crew:{}})}),
    {sessionStorage,location:{search,reload(){reloaded++}},window:{scrollY:120,addEventListener(){},scrollTo(x,y){top=y}}});
  const {run}=await open();
  await run("sync()");
  assert.equal(reloaded,0);
  version="new";
  for(const [busy,free] of [['draft.set("2027-01-21",{day:"2027-01-21"})',"draft.clear()"],["dirty=true","dirty=false"],
    ["asking=true","asking=false"],["saving=true","saving=false"],["touched=Date.now()","touched=Date.now()-16000"]]) {
    run(busy);
    await run("sync()");
    assert.equal(reloaded,0,busy);
    run(free);
  }
  run('opened.set("offers",true); hoursMonth="2026-12"');
  await run("sync()");
  assert.equal(reloaded,1);
  // The page looks the same after the reload. When it did not bring the new version, it is not tried again.
  const next=await open();
  assert.equal(next.run('opened.get("offers")+hoursMonth'),"true2026-12");
  assert.equal(top,120);
  assert.equal(stored.size,0);
  await next.run("sync()");
  assert.equal(reloaded,1);
  version="newer";
  await next.run("sync()");
  assert.equal(reloaded,2);
  console.log("A new version loads by itself and only when nothing is lost OK");
}

{
  // A new week of capacity counts from today. Days which are over keep what they had, also in closed and reopened months.
  const own=new DatabaseSync(":memory:");
  migrate(own);
  addManager(own,{email:boss,name:"Vedoucí"});
  const here={...env,DB:own};
  globalThis.fetch=async(_,options)=>{code=JSON.parse(options.body).text.match(/[0-9]{6}/)[0];return {ok:true}};
  const ask=(path,body,cookie="")=>worker.fetch(new Request(origin+path,{method:body?"POST":"GET",
    headers:{cookie,origin,"Content-Type":"application/json"},body:JSON.stringify(body)}),here);
  let manager;
  const at=async now=>{
    fixtureNow=Date.parse(now);
    own.exec("DELETE FROM login_codes");
    const {challenge}=await (await ask("/api/trial/code",{email:boss})).json();
    manager=(await ask("/api/trial/verify",{challenge,code})).headers.get("set-cookie").split(";")[0];
  };
  const change=async data=>{
    const {revision}=await (await ask("/api/schedule",undefined,manager)).json();
    const response=await ask("/api/schedule",{revision,...data},manager);
    assert.equal(response.status,200);
    return response.json();
  };
  const week=size=>({action:"weekCapacity",week:Array(7).fill([size,0])});
  // What the browser counts for the given days, all of them are Tuesdays.
  const goals=async(state,...days)=>{
    const {run}=await openPage("?pohled=vedouci&cast=kalendar",state);
    return days.map(day=>run(`coverage("${day}",[]).goal`));
  };
  await at("2026-12-28T12:00:00Z");
  assert.deepEqual((await change(week(3))).capacity.past,{});
  await at("2027-01-19T12:00:00Z");
  await change({action:"dayCapacity",day:"2027-01-05",pair:[1,1]});
  let state=await change(week(5));
  assert.equal(Object.keys(state.capacity.past).length,18);
  assert.deepEqual(await goals(state,"2027-01-05","2027-01-12","2027-01-19","2027-01-26"),[2,3,5,5]);
  // The second change of the same day replaces the first one.
  state=await change(week(6));
  assert.deepEqual(await goals(state,"2027-01-12","2027-01-19","2027-02-02"),[3,6,6]);
  await at("2027-02-09T12:00:00Z");
  await change({action:"closeMonth",month:"2027-01"});
  state=await change(week(2));
  const expected=[2,3,6,6,2,2];
  const tuesdays=["2027-01-05","2027-01-12","2027-01-26","2027-02-02","2027-02-09","2027-03-02"];
  assert.deepEqual(await goals(state,...tuesdays),expected);
  state=await change({action:"reopenMonth",month:"2027-01",reason:"Oprava"});
  assert.deepEqual(await goals(state,...tuesdays),expected);
  state=await change({action:"resetCapacity",day:"2027-01-05"});
  assert.deepEqual(await goals(state,"2027-01-05"),[3]);
  console.log("New weekly capacity leaves the past days alone OK");
}

{
  // A viewer sees who comes when and nothing else. The roster still has all the people and records of the tests above.
  fixtureNow=Date.parse("2027-01-15T12:00:00Z");
  const sent=[];
  globalThis.fetch=async(_,options)=>{const mail=JSON.parse(options.body);sent.push(mail.to[0]);code=mail.text.match(/[0-9]{6}/)?.[0];return {ok:true}};
  const manager=await login(), email="prehled@example.invalid", plan=await read(manager);
  const {members}=await write(manager,"addMember",{email,name:"Karel Manažer",role:"viewer"});
  const {id}=members.at(-1);
  assert.equal(members.at(-1).role,"viewer");
  const viewer=await login(email), seen=await read(viewer);
  assert.equal(seen.role,"viewer");
  assert.deepEqual(Object.keys(seen).sort(),["availability","capacity","closed","firstDay","lastDay","members","revision","role","shifts"]);
  assert.deepEqual(seen.availability,[]);
  assert.ok(seen.shifts.length&&seen.members.length);
  assert.deepEqual(seen.shifts.map(s=>s.id),plan.shifts.filter(s=>s.status!=="open"||s.day!=="2027-12-16").map(s=>s.id));
  const only=(items,allowed)=>{for(const item of items) for(const key of Object.keys(item)) assert.ok(allowed.includes(key),key)};
  only(seen.shifts,["id","day","start","end","status","worker","duty"]);
  only(seen.members,["id","name","group","active","role"]);
  only(Object.values(seen.closed),["week"]);
  for(const person of members) assert.ok(!JSON.stringify(seen).includes(person.email));

  // The other address sends the browser back, the rehearsal is only for managers.
  const refused=await call(undefined,viewer,"/api/mine");
  assert.deepEqual([refused.status,(await refused.json()).role],[403,"viewer"]);
  assert.equal((await call(undefined,viewer,"/api/schedule?test=1")).status,403);
  assert.equal((await call({email},"","/api/trial/code?test=1")).status,403);
  const actions=[...new Set([...assets["app.js"].matchAll(/action(?:==="|:")(\w+)"/g)].map(([,action])=>action)),"weekCapacity","dayCapacity","exportHours","addMember","approveHours","shift","availability"];
  assert.ok(actions.length>25);
  for(const action of actions) for(const path of ["/api/schedule","/api/mine"])
    assert.equal((await call({revision:seen.revision,action,id:seen.shifts[0].id,day:"2027-03-01",month:"2027-01",week:plan.capacity.week,start:"08:00",end:"12:00"},viewer,path)).status,403,action);
  assert.equal((await read(viewer)).revision,seen.revision);

  // Notices go only to managers.
  const added=await (async()=>{helper=await login(helperEmail);sent.length=0;return write(helper,"availability",{day:"2027-02-23",start:"20:00",end:"21:00"})})();
  assert.deepEqual(sent,[boss]);
  await write(helper,"withdraw",{id:added.availability.at(-1).id});

  // Whatever the address says, the page is the calendar without anything to change.
  const shift=seen.shifts.find(item=>item.status==="confirmed");
  for(const part of ["prehled","kalendar","hodiny","lide"]) {
    const {view}=await openPage(`?pohled=vedouci&cast=${part}&den=${shift.day}`,seen);
    assert.match(view.innerHTML,/<h1>Kalendář<\/h1>/,part);
    assert.doesNotMatch(view.innerHTML,/data-action|data-tab|<form|<details|Kapacita na týden|Nastavení dne/,part);
    assert.ok(view.innerHTML.split("manager-detail")[1].includes(seen.members.find(person=>person.id===shift.worker).name));
  }
  const {view}=await openPage("?pohled=vedouci&cast=lide",await read(manager));
  assert.match(view.innerHTML,/Vedoucí a manažeři<span class="count">2<.*Karel Manažer.*<span class="quiet">Manažer</s);

  // Another role ends the session, just like for everybody else.
  await write(manager,"editMember",{id,email,name:"Karel Manažer",role:"worker"});
  assert.equal((await call(undefined,viewer,"/api/mine")).status,401);
  await write(manager,"deleteMember",{id});
  console.log("View-only role sees the calendar and cannot change anything OK");
}

{
  const holiday="2027-03-26", weekend="2027-03-27";
  const manager=await login();
  const {members}=await write(manager,"addMember",{email:"ukazka@example.invalid",name:"Test směny",group:"girls"});
  const worker=members.at(-1).id;
  const morning={start:"08:00",end:"10:00"};
  const closed=await write(manager,"dayCapacity",{day:holiday,pair:[0,1]});
  for(const day of [holiday,weekend]) {
    assert.equal((await read(helper)).crew[day].closed,true);
    await write(helper,"setDayClosed",{day,closed:false},403);
    await write(helper,"availability",{day,...morning},400);
    await write(manager,"assign",{day,worker,...morning},400);
    await write(manager,"shift",{day,...morning},400);
    const opened=await write(manager,"setDayClosed",{day,closed:false});
    assert.equal(opened.capacity.openedDays[day],true);
    assert.equal((await read(helper)).crew[day].closed,false);
  }
  const closedPage=await openPage(`?pohled=vedouci&cast=kalendar&den=${holiday}`,closed);
  assert.match(closedPage.view.innerHTML,/Otevřít den pro nové směny/);
  assert.doesNotMatch(closedPage.view.innerHTML,/form[^>]*data-action="shift"/);
  assert.equal((await read(helper)).crew[holiday].shortage,undefined);
  for(const [start,end] of [["08:00","10:00"],["11:00","13:00"]])
    await write(manager,"assign",{day:holiday,worker,start,end});
  const man=await write(manager,"assign",{day:weekend,worker,start:"08:00",end:"10:00"});
  assert.ok(man.shifts.some(s=>s.day===weekend&&s.status==="confirmed"));
  const workerState=await read(helper);
  assert.deepEqual(workerState.crew[holiday].shortage,[0,1]);
  assert.deepEqual(workerState.crew[holiday].people,[{name:"Test směny",duties:["packing"]}]);
  assert.equal(workerState.crew[weekend].shortage,undefined);
  const {run,tap,view}=await openPage(`?pohled=brigadnik&cast=pridat&den=${holiday}`,workerState);
  assert.equal(run('calendarDay("2027-03-26").label'),"Velký pátek");
  assert.equal(run('calendarDay("2027-03-29").label'),"Velikonoční pondělí");
  assert.equal(run('calendarDay("2028-04-14").label'),"Velký pátek");
  assert.equal(run('calendarDay("2028-04-17").label'),"Velikonoční pondělí");
  assert.equal(run('calendarDay("2027-03-27").kind'),"weekend");
  assert.equal(run('calendarDay("2027-05-01").kind'),"holiday");
  assert.equal(run('calendarDay("2027-03-30")'),null);
  assert.match(view.innerHTML,/data-pick="2027-03-26"[^>]+Velký pátek[^>]+Chybí 1 kluk[^>]*><span class="day-date"><b class="holiday"/);
  assert.match(view.innerHTML,/data-pick="2027-03-26"[^>]*>[\s\S]*?<span class="slot shortage boys">−1<\/span>/);
  assert.match(run(`state.crew["${holiday}"].shortage=[2,0]; workerCalendar()`),/<span class="slot shortage girls">−2<\/span>/);
  run(`state.crew["${holiday}"].shortage=[0,1]`);
  tap({pick:holiday});
  assert.match(view.innerHTML,/Obsazeno, ale chybí 1 kluk/);
  assert.match(view.innerHTML,/Přesto se přihlásit/);
  const {availability}=await write(helper,"availability",{day:weekend,start:"11:00",end:"14:00"});
  const pending=availability.at(-1);
  const offer=(await write(manager,"shift",{day:weekend,start:"11:00",end:"13:00"})).shifts.at(-1);
  await write(manager,"setDayClosed",{day:weekend,closed:true});
  const after=await read(helper);
  assert.equal(after.crew[weekend].closed,true);
  assert.ok(after.availability.some(a=>a.id===pending.id));
  assert.ok(!after.shifts.some(s=>s.id===offer.id));
  await write(helper,"requestOffer",{id:offer.id},400);
  await write(manager,"approve",{entries:[{id:pending.id,start:"11:00",end:"13:00"}]},400);
  const confirmed=man.shifts.find(s=>s.day===holiday&&s.status==="confirmed");
  await write(manager,"reschedule",{id:confirmed.id,day:weekend,start:"12:00",end:"14:00"},400);
  assert.ok((await read(manager)).shifts.some(s=>s.day===weekend&&s.status==="confirmed"));
  const closedWorker=await openPage(`?pohled=brigadnik&cast=pridat&den=${weekend}`,after);
  closedWorker.tap({pick:weekend});
  assert.match(closedWorker.view.innerHTML,/Den je zavřený pro nové směny/);
  assert.doesNotMatch(closedWorker.view.innerHTML,/data-action="toggleDraftDay"/);
  await write(manager,"setDayClosed",{day:weekend,closed:false});
  await write(helper,"requestOffer",{id:offer.id});
  console.log("Holidays and weekends close by default, can reopen, and preserve existing shifts OK");
}

{
  const saved=await write(helper,"availability",{entries:["2027-03-22","2027-03-23","2027-03-24"].map(day=>({day,start:"18:00",end:"20:00"}))});
  const [approved, rejected, retained]=saved.availability.slice(-3);
  const before=await write(desktop,"approve",{entries:[{id:approved.id,start:"18:00",end:"20:00"}]});
  await write(helper,"rejectAvailability",{id:rejected.id},403);
  await write(desktop,"rejectAvailability",{id:before.shifts.at(-1).id},400);
  await write(helper,"editAvailability",{id:rejected.id,day:rejected.day,start:"18:00",end:"19:30"});
  await write(desktop,"rejectAvailability",{id:rejected.id,revision:before.revision},409);
  const after=await write(desktop,"rejectAvailability",{id:rejected.id});
  assert.deepEqual(after.shifts,before.shifts);
  const mine=await read(helper);
  assert.equal(mine.availability.some(a=>a.id===rejected.id),false);
  assert.ok(mine.availability.some(a=>a.id===retained.id));
  assert.ok(mine.shifts.some(s=>s.day===approved.day&&s.status==="confirmed"));
  await write(desktop,"rejectAvailability",{id:rejected.id},400);
  console.log("A manager can reject one pending request without changing confirmed shifts OK");

  const second=(await write(helper,"availability",{day:"2027-03-25",start:"18:00",end:"20:00"})).availability.at(-1);
  const other=(await act(2,two,{action:"availability",day:"2027-03-25",start:"18:00",end:"20:00"})).availability.at(-1);
  const batch={worker:retained.worker,entries:[retained,second].map(({id})=>({id}))};
  await write(helper,"rejectAvailabilityBatch",batch,403);
  const unchanged=await read(desktop);
  for(const entries of [[],[batch.entries[0],batch.entries[0]],[batch.entries[0],{id:other.id}],[batch.entries[0],{id:approved.id}]]) {
    await write(desktop,"rejectAvailabilityBatch",{...batch,entries},400);
    assert.deepEqual(await read(desktop),unchanged);
  }
  await write(helper,"editAvailability",{id:retained.id,day:retained.day,start:"18:00",end:"19:30"});
  await write(desktop,"rejectAvailabilityBatch",{...batch,revision:unchanged.revision},409);
  const seen=await read(desktop);
  const newer=(await write(helper,"availability",{day:"2027-03-30",start:"18:00",end:"20:00"})).availability.at(-1);
  const done=await write(desktop,"rejectAvailabilityBatch",{...batch,revision:seen.revision});
  assert.deepEqual(done.shifts,seen.shifts);
  assert.deepEqual(done.availability,[...seen.availability.filter(a=>a.id!==retained.id&&a.id!==second.id),newer]);
  assert.ok(done.availability.some(a=>a.id===other.id));
  console.log("A manager can reject a set of requests from one person without dropping newer requests OK");
}

{
  assert.deepEqual(wrongMails,[]);
  assert.deepEqual([...looks].sort((a,b)=>a.localeCompare(b,"cs")),["Nová směna","Nová žádost o registraci","Nová žádost o směnu","Potvrzená směna","Potvrzené směny","Přihlašovací kód",
    "Registrace schválena","Směna zrušena","Urgentní · Žádost o zrušení směny","Volná směna","Volné směny","Zadej si směny na duben 2027","Zadej si směny na květen 2027",
    "Zájem o volnou směnu","Zrušení směny schváleno","Zrušení směny zamítnuto","Změna směny","Žádost o zrušení směny"].sort((a,b)=>a.localeCompare(b,"cs")));
  console.log("Every e-mail has the look and the same words as its plain version OK");
}
