const address = () => "?pohled="+(workerView?"brigadnik":"vedouci")+"&cast="+tab+"&den="+selectedDay;
function draw() {
  dirty = false;
  if(onlyLooks()) tab = "kalendar";
  keepDayInPlan();
  view.innerHTML = workerView ? workerPage() : managerPage();
  history.replaceState(null,"",address());
}

// Pages before the roster opens look like the sign-in page.
const welcome = content => `<section class="panel narrow login"><img src="/gorila.webp" alt="" width="192" height="192">${content}</section>`;
function drawTrial(result) {
  const pending=result.registration==="pending";
  const approved=result.registration==="approved";
  const manager=!workerView;
  syncLabel.textContent="";
  if(state?.revision===result.revision && state.trial) return;
  dirty=false;
  state=result;
  message("");
  let content;
  if(approved) {
    content=`<h1>Registrace schválena</h1><p>Zkouška je hotová. Seznam brigádníků i směny zůstaly beze změny.</p>`;
  } else if(manager) {
    content=pending?`<h1>Žádost o registraci</h1>${state.registrations.map(registrationLine).join("")}`:`<h1>Žádná čekající žádost</h1><p><a href="?test=1&pohled=brigadnik">Přejít k registraci</a></p>`;
  } else if(pending) {
    content=`<h1>Žádost odeslána</h1><p>Čekáš na schválení. Na tomhle zařízení můžeš žádost rovnou vyřídit jako vedoucí.</p>
      <p><a href="?test=1&pohled=vedouci">Přejít ke schválení</a></p>`;
  } else {
    content=`<h1>Registrace brigádníka</h1><p>E-mail je ověřený. Obě upozornění přijdou do tvé schránky.</p>
      <form data-action="register"><label>Jméno a příjmení<input readonly value="Soukromý test"></label>${groupChoice()}
      <p class="hint">Ve zkoušce se jméno nevyplňuje a nic se neuloží.</p><button class="primary">Odeslat žádost</button></form>`;
  }
  view.innerHTML=welcome(`<p class="quiet">Zkouška · ${manager?"Vedoucí":"Brigádník"}</p>${content}
    ${manager && (approved||pending)?`<p>${button("resetTrial","","Vynulovat zkoušku")}</p>`:""}
    ${approved&&!manager?'<p><a href="?test=1&pohled=vedouci">Přejít k vynulování zkoušky</a></p>':""}
    <p><a href="/?pohled=vedouci">Zpět do rozpisu</a></p>`);
  if(result.notification==="failed") message("Změna se uložila, ale e-mail se nepodařilo odeslat.",true);
  else if(result.notification==="later") message("Změna se uložila. "+mailWaits,true);
  else if(result.notification==="sent") message("Zkušební e-mail byl odeslán.");
}

// Unsaved work survives a change made by someone else. Saving stops only when both touched the same record.
const typing = () => Boolean(document.activeElement?.matches?.("#view input:not([data-notice]), #view select, #view textarea"));
const refreshButton = document.querySelector("#refresh-schedule");
function showRemoteChange(conflict) {
  remoteChange = true;
  syncLabel.textContent = conflict ? "Neuloženo" : "Nové změny";
  refreshButton.hidden = false;
  if (conflict) message("Tenhle záznam mezitím změnil někdo jiný. Načti změny, zkontroluj ho a zkus to znovu.",true);
  else message("Rozpis se mezitím změnil. Rozepsané můžeš v klidu dokončit a uložit.");
}
function clearRemoteChange() {
  remoteChange = false;
  refreshButton.hidden = true;
}
const leaveWork = async () => !dirty || await ask("Zahodit rozepsané změny?","To, co máš vyplněné v otevřeném formuláři, se ještě neuložilo.","Zahodit",true);
const unsaved = () => dirty || draft.size>0 || Boolean(state?.availability?.some(a=>{
  const edit = edits.get(a.id);
  return edit && (!edit.selected || edit.start!==clock(a.start) || edit.end!==clock(a.end) || edit.duty);
}));

/* A new version of the app loads by itself */

let touched = 0;
for(const type of ["pointerdown","keydown","input","scroll"]) window.addEventListener(type,()=>{touched=Date.now()},{capture:true,passive:true});
// What was on the screen before the page loaded a new version.
let before = null;
try {
  before = JSON.parse(sessionStorage.getItem("new-version"));
  sessionStorage.removeItem("new-version");
} catch {}
if(before) {
  hoursMonth = before.hoursMonth;
  for(const [key,open] of before.opened) opened.set(key,open);
}
// The server says its version with every answer. The page takes it when nobody touched it for a while and nothing would be lost.
// One version is tried only once, so that the page cannot keep reloading.
function takeNewVersion(version) {
  if(!version || version===appVersion || version===before?.version) return false;
  if(saving || asking || typing() || unsaved() || Date.now()-touched<15000) return false;
  try {
    sessionStorage.setItem("new-version",JSON.stringify({version,top:window.scrollY,hoursMonth,opened:[...opened]}));
  } catch { return false; }
  location.reload();
  return true;
}
refreshButton?.addEventListener?.("click",async () => {
  if (await leaveWork()) sync(undefined,{applyRemote:true});
});
feedback?.addEventListener?.("click",() => message(""));

const mailWaits = "E-mail teď neodešel, aplikace to bude zkoušet znovu. Když to spěchá, dej vědět i jinak.";

// What to say after a change is saved.
function announce(data,result) {
  const {action} = data, sent = result.notification==="sent";
  const mail = sent?" E-mail byl předán k odeslání.":result.notification==="off"?" Brigádník má tenhle e-mail vypnutý.":"";
  if(action==="approveRegistration") return message("Registrace schválena. "+(sent?"Potvrzení bylo předáno k odeslání.":result.notification==="later"?mailWaits:"E-mail brigádníkovi se nepodařilo odeslat."),!sent);
  if(result.notification==="failed") return message("Uloženo. Upozornění se nepodařilo odeslat.",true);
  if(result.notification==="later") return message("Uloženo. "+mailWaits,true);
  const texts = {
    absence:"Žádost odeslána vedoucímu. Směna zatím platí.",
    grantCancellation:(data.offer===false?"Směna zrušena bez náhrady.":"Zrušení schváleno. Směna je volná.")+mail,
    denyCancellation:"Žádost zamítnuta. Směna zůstává potvrzená."+mail,
    replace:"Směna je obsazená."+mail,
    requestOffer:"Žádost o volnou směnu čeká na potvrzení vedoucím.",
    withdrawOffer:"Žádost o volnou směnu byla stažena.",
    withdraw:"Žádost je stažená.",
    rejectAvailability:"Žádost o směnu je zamítnutá.",
    rejectAvailabilityBatch:`Zamítnuto: ${plural(data.entries?.length,"žádost","žádosti","žádostí")} o směnu.`,
    availability:"Odesláno. Teď čekáš na potvrzení od vedoucího.",
    approve:"Potvrzeno · "+data.entries?.length+"."+mail,
    closeMonth:"Měsíc uzavřen. Výkaz a docházka jsou zamčené.",
    reopenMonth:"Měsíc otevřen. Výkaz je opět předběžný.",
    approveHours:"Docházka schválena a uzamčena.",
    reopenHours:"Docházka odemčena pro opravu.",
    actual:"Docházka uložena. Čeká na schválení.",
    weekCapacity:"Kapacita aktualizována.",
    dayCapacity:"Kapacita aktualizována.",
    resetCapacity:"Kapacita aktualizována.",
    rejectRegistration:"Žádost zamítnuta.",
    rotateInvite:"Registrační odkaz je připravený.",
    addMember:"Přidáno. Pozvánka se neposílá.",
    editMember:"Údaje jsou uložené.",
    archive:"Přesunuto do archivu.",
    restore:"Obnoveno z archivu.",
    deleteMember:"Smazáno.",
    shift:data.id?"Směna potvrzena."+mail:"Volná směna přidána. Brigádníkům o ní za chvíli přijde e-mail.",
    assign:result.notification?"Směna přidána."+mail:"Směna je zapsaná i s docházkou. Ještě ji schval.",
    reschedule:"Termín směny změněn."+mail,
    cancelShift:"Směna zrušena."+mail,
    setNotice:data.on?"Zapnuto. Tenhle e-mail ti bude chodit.":"Vypnuto. Tenhle e-mail ti už nepřijde.",
    remove:"Volná směna zrušena.",
    setDuty:"Činnost změněna.",
    noShow:"Zapsáno jako Nedorazil.",
    addHours:"Hodiny připsány.",
    removeHours:"Hodiny odebrány.",
    clearActual:"Docházka smazána.",
    setDayClosed:data.closed?"Den je zavřený pro nové směny.":"Den je znovu otevřený.",
    editAvailability:"Čas změněn."
  };
  message(texts[action]||"Uloženo.");
}

async function sync(data,{applyRemote=false}={}) {
  if (busy || document.hidden && !data) return;
  busy = true;
  let received = false;
  if (data) syncLabel.textContent=data.action==="exportHours"?"Připravuji Excel…":"Ukládám…";
  try {
    const options = {signal:AbortSignal.timeout(data ? 30000 : 12000)};
    if (data) Object.assign(options,{
      method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({revision:state.revision,...data})
    });
    const path = workerView ? "/api/mine" : "/api/schedule";
    const res = await fetch(path+(query.get("test")==="1"?"?test=1":""),options);
    if (res.status===401) {
      location.replace("/prihlaseni"+location.search);
      return;
    }
    if(res.status===403 && !data){
      state=undefined;
      clearRemoteChange();
      view.innerHTML="";
      // Everyone has one view. Only those who have the other one are sent back from here, so the two addresses cannot loop.
      if(!workerView) location.replace("/?pohled=brigadnik");
      else if((await res.json()).role) location.replace("/?pohled=vedouci");
      else { syncLabel.textContent=""; message("Tenhle účet nemá přístup k rozpisu. Ozvi se vedoucímu, nebo se odhlas a použij jiný e-mail.",true); }
      return;
    }
    if(!data && takeNewVersion(res.headers?.get("App-Version"))) return;
    if(data?.action==="exportHours" && res.ok && res.headers.get("content-type")?.includes("spreadsheetml")) {
      const file=URL.createObjectURL(await res.blob());
      const a=document.createElement("a");
      a.href=file;
      a.download=res.headers.get("content-disposition")?.match(/filename="([^"]+)"/)?.[1]||"YourGames.xlsx";
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(()=>URL.revokeObjectURL(file),60000);
      syncLabel.textContent="";
      message("Výkaz je připravený ke stažení.");
      return;
    }
    const result = await res.json();
    received = true;
    if (!res.ok) {
      if(res.status===409) return showRemoteChange(true);
      syncLabel.textContent="Neuloženo";
      message(result.error||"Uložení se nezdařilo.",true);
      return;
    }
    if(result.trial) return drawTrial(result);
    if(result.registration) {
      const waiting=result.registration==="pending";
      syncLabel.textContent="";
      if(state?.registration!==result.registration) {
        window.refreshAccount?.();
        dirty=false;
        message("");
        view.innerHTML=waiting
          ? welcome(`<h1>Žádost odeslána</h1><ol class="stages" aria-label="Postup registrace"><li>Údaje</li><li>Kód z e-mailu</li><li aria-current="step" class="wait">Schválení</li></ol><p>Čekáš na schválení vedoucím. Rozpis se ti pak otevře na téhle stránce a přijde ti i e-mail.</p>`)
          : welcome(`<h1>Registrace brigádníka</h1>
             <p>${state?.registration==="pending"?"Vedoucí žádost zamítl. ":""}E-mail už máš ověřený. Tvoje údaje uvidí vedoucí. Rozpis se zpřístupní po schválení.</p>
             <form data-action="register"><label>Jméno a příjmení<input name="name" autocomplete="name" maxlength="80" required></label>${groupChoice()}
             <button class="primary">Odeslat žádost</button></form>`);
      }
      if(["failed","later"].includes(result.notification)) message("Žádost je uložená. E-mail vedoucímu teď neodešel, dej mu vědět i jinak.",true);
      state=result;
      return;
    }
    if(result.needsName) {
      syncLabel.textContent="";
      if(!state?.needsName) {
        message("");
        view.innerHTML=welcome(`<h1>Jak se jmenuješ?</h1>
          <p>Jméno se spojí s tvým ověřeným e-mailem. V rozpisu má k e-mailům přístup jen vedoucí.</p>
          <form data-action="completeProfile">
            <label>Jméno a příjmení<input name="name" autocomplete="name" maxlength="80" required></label>
            <button class="primary">Uložit a otevřít směny</button>
          </form>`);
      }
      state=result;
      return;
    }
    if(state?.needsName) dirty=false;
    if(state?.needsName || state?.registration) window.refreshAccount?.();
    if(data?.action==="resendCancellation") {
      message(result.notification==="sent"?"E-mail byl předán k odeslání.":result.notification==="later"?mailWaits:"E-mail se nepodařilo odeslat.",result.notification!=="sent");
      return;
    }
    if (!data && !applyRemote && (dirty || asking || reviewing() || typing()) && state?.revision!==result.revision) {
      if (!remoteChange) showRemoteChange();
      return;
    }
    if (remoteChange) clearRemoteChange();
    syncLabel.textContent="";
    if (result.revision!==state?.revision || applyRemote) {
      if(data?.day && (workerView || tab==="kalendar")) {selectedDay=data.day; month=selectedDay.slice(0,7);}
      const initial=!state || state.needsName;
      if(data?.action==="availability") {
        draft.clear();
        sharedTime={start:"",end:""};
        pickedDay="";
        tab="smeny";
      }
      if(data?.action==="addMember") opened.delete("add-member");
      for(const id of edits.keys()) if(!result.availability.some(a=>a.id===id)) edits.delete(id);
      state=result;
      for(const day of draft.keys()) if(locked(day)) draft.delete(day);
      // The e-mail about a request leads to its day, so the people who want it are already open.
      if(initial && !workerView && query.has("den")) for(const a of pendingAvailability()) if(a.day===selectedDay) opened.set("review-"+a.worker,true);
      draw();
      if(data?.action==="availability") view.querySelector("#waiting")?.scrollIntoView({block:"start"});
      if(initial) {
        message("");
        if(before) window.scrollTo(0,before.top);
        const gap=query.get("vypadek");
        if(query.has("volne") && workerView) {
          const offers=view.querySelector("#offers");
          if(offers) offers.scrollIntoView({block:"start"});
          else message("Volné směny už jsou obsazené.");
        }
        if(gap && !workerView) {
          if(result.shifts.some(s=>s.id===gap && (s.status==="open" || s.pending))) focusGap(gap);
          else message("Žádost už není otevřená.");
        }
      }
      if(data && !initial) announce(data,result);
      else if(!initial) message("Rozpis byl aktualizován.");
    }
  } catch (error) {
    // The server answered, so this is our bug and not a lost connection.
    if(received) {
      console.error(error);
      syncLabel.textContent="Chyba aplikace";
      message((data?"Změna je uložená, ale rozpis se nepodařilo zobrazit.":"Rozpis se nepodařilo zobrazit.")+" Obnov stránku. Když to nepomůže, ozvi se vedoucímu.",true);
      return;
    }
    syncLabel.textContent="Bez spojení";
    message(data?"Uložení se nepodařilo ověřit. Zkontroluj rozpis.":"Rozpis se nepodařilo načíst. Zkouším to znovu.",true);
  } finally {busy=false;}
}
view.addEventListener("toggle",({target})=>{
  if(target.dataset?.keep && target.isConnected) opened.set(target.dataset.keep,target.open);
},true);

function updateTime({target}) {
  if(target.closest(".month-switch") || target.dataset?.notice) return;
  if(target.name==="note") {
    target.form.querySelector(".request-send").disabled=!target.value.trim();
    dirty=true;
    return;
  }
  const cap=target.closest(".cap-fields");
  if(cap) {
    dirty=true;
    const inputs=[...cap.querySelectorAll("input")];
    cap.querySelector("output").value=inputs.every(i=>i.validity.valid)?inputs.reduce((sum,i)=>sum+i.valueAsNumber,0):"–";
    return;
  }
  const review=target.closest(".approval");
  if(review) {
    const e=edits.get(review.dataset.slot);
    e[target.name]=target.type==="checkbox"?target.checked:target.value;
    for(const field of review.querySelectorAll('input[type="time"]')) field.disabled=!e.selected;
    const form=review.closest("form");
    const rows=reviewRows().filter(row=>row.a.worker===form.dataset.worker);
    const slot=rows.find(row=>row.a.id===e.id).a;
    review.querySelector('[role="status"]').textContent=approvalError(slot,e);
    review.querySelector(".projection").innerHTML=dayProjection(slot,e);
    const summary=approvalSummary(rows);
    const submit=form.querySelector(".send");
    submit.disabled=summary.invalid;
    submit.textContent=summary.label;
    return;
  }
  if(target.closest(".shared-time")) {
    sharedTime[target.name]=target.value;
    applySharedTime();
    refreshTimes();
    return;
  }
  const row=target.closest(".period");
  // Only the people who work on shifts are divided into girls and boys.
  if(target.name==="role" && target.form.elements.group) target.form.elements.group.disabled=target.value!=="worker";
  if(target.name==="hourlyRate") target.form.elements.rateFrom.required=Number(target.value)!==Number(target.defaultValue);
  if(!row) {dirty=true;return;}
  Object.assign(draft.get(row.dataset.date),{[target.name]:target.value,own:true});
  refreshTimes();
}
view.addEventListener("input",updateTime);
view.addEventListener("change",event=>{
  const {target}=event;
  if(target.matches("select[data-month]")) openMonth(target.value);
  else if(target.matches("select[data-hours]")) openHours(target.value);
  else if(target.dataset?.notice) switchNotice(target);
  else updateTime(event);
});

/* Moving around. The control which was used is drawn again, so its new copy gets the focus. */

const refocus = selector => view.querySelector(selector)?.focus({preventScroll:true});
async function openTab(value) {
  if(!await leaveWork()) return;
  const moved=tab!==value;
  tab=value;
  hoursMonth="";
  if(moved) history.pushState(null,"",address());
  draw();
  message("");
  window.scrollTo(0,0);
  refocus(".tabs [aria-current]");
}
async function openMonth(value,label="Měsíc") {
  if(!await leaveWork()) {
    view.querySelector(".month-switch select").value=month;
    return;
  }
  const today=pragueTime().day;
  selectedDay=value===today.slice(0,7)?today:value+"-01";
  month=value;
  draw();
  refocus(`.month-switch [aria-label="${label}"]`);
}
function openHours(value,label="Měsíc") {
  hoursMonth=value;
  draw();
  refocus(`.month-switch [aria-label="${label}"]`);
}
async function openDay(day,gap) {
  if(!await leaveWork()) return;
  const moved=tab!=="kalendar";
  tab="kalendar";
  selectedDay=day;
  month=day.slice(0,7);
  if(moved) {
    history.pushState(null,"",address());
    window.scrollTo(0,0);
  }
  draw();
  message("");
  if(gap) return focusGap(gap);
  if(!moved) refocus(`.calendar [data-day="${day}"]`);
  const title=view.querySelector(".manager-detail h2");
  if(moved) title.focus({preventScroll:true});
  // On a phone the day is under the calendar.
  if(title.getBoundingClientRect().bottom>innerHeight-140) title.scrollIntoView({block:"start"});
}
function focusGap(id) {
  const target=document.getElementById("shift-"+id);
  if(!target) return;
  const editor=target.querySelector("details");
  if(editor) editor.open=true;
  target.scrollIntoView({block:"center"});
  target.tabIndex=-1;
  target.focus({preventScroll:true});
}
// The link in the account menu, without loading the page again. The name may arrive later than the roster.
document.querySelector("#profile-link")?.addEventListener?.("click",event=>{
  if(!state?.shifts || onlyLooks()) return;
  event.preventDefault();
  openTab("profil");
});
window.accountLoaded = () => {
  if(tab==="profil" && state?.shifts && !dirty) draw();
};
window.addEventListener("popstate",()=>{
  if(!state?.shifts) return;
  const day=new URLSearchParams(location.search).get("den");
  tab=tabFrom(location.search);
  if(isDay(day)) {selectedDay=day; month=day.slice(0,7);}
  draw();
});

/* Actions */

// Asked before an action: title, explanation, what the button says and whether it destroys something.
const questions={
  rejectAvailability:["Zamítnout žádost o směnu?","Termín zmizí z čekajících žádostí brigádníka.","Zamítnout žádost",true],
  rejectAvailabilityBatch:size=>["Zamítnout všechny zbývající žádosti?",`Z čekajících zmizí ${plural(size,"žádost","žádosti","žádostí")} o směnu u tohoto člověka.`,"Zamítnout všechny",true],
  withdraw:["Stáhnout žádost?","Vedoucí ji už neuvidí.","Stáhnout žádost",true],
  withdrawOffer:["Stáhnout žádost?","Vedoucí ji už neuvidí.","Stáhnout žádost",true],
  clearActual:["Smazat docházku?","Zapsané hodiny se odstraní.","Smazat docházku",true],
  remove:["Zrušit volnou směnu?","Zmizí z rozpisu i z nabídky brigádníkům.","Zrušit směnu",true],
  noShow:["Označit jako Nedorazil?","Směna zmizí z rozpisu a zapíše se brigádníkovi do historie.","Nedorazil",true],
  removeHours:["Odebrat připsané hodiny?","Zmizí z výkazu i z hodin brigádníka.","Odebrat hodiny",true],
  reopenHours:["Odemknout docházku?","Hodiny bude potřeba znovu schválit.","Odemknout"],
  deleteMember:["Smazat člověka?","Nemá žádné směny. Záznam se smaže natrvalo.","Smazat",true],
  resetTrial:["Vynulovat zkoušku?","Vynuluje se jen zkouška registrace, rozpis zůstane beze změny.","Vynulovat"]
};
async function decide(action,id) {
  const shift=state.shifts.find(item=>item.id===id), requestId=shift?.pending;
  if(!requestId) return;
  const [question,yes,danger]={
    grantCancellation:["Směna se uvolní a bude na ni potřeba najít náhradu.","Schválit zrušení"],
    cancelWithoutReplacement:["Směna zmizí z rozpisu a náhrada se hledat nebude.","Schválit bez náhrady"],
    denyCancellation:["Směna zůstane potvrzená a brigádník na ni má přijít.","Zamítnout",true]
  }[action];
  if(await ask(action==="denyCancellation"?"Zamítnout žádost?":"Schválit zrušení směny?",question,yes,danger))
    save({action:action==="denyCancellation"?action:"grantCancellation",id,requestId,offer:action==="grantCancellation"});
}
async function assign(id,slotId) {
  const shift=state.shifts.find(s=>s.id===id), slot=offerCandidates(shift).find(a=>a.id===slotId);
  if(!shift || !slot) return;
  const warning=overLimit({...shift,worker:slot.worker})?" Tím překročíš kapacitu dne.":"";
  if(await ask("Potvrdit směnu?",`${memberOf(slot.worker)?.name||"Čeká na jméno"} · ${dateLabel(shift.day)} · ${range(shift)}.${warning}`,"Potvrdit směnu"))
    save({action:"replace",id,slot:slotId});
}
function applyToSelected(form) {
  const [start,end,duty]=["start","end","duty"].map(name=>form.querySelector(`[data-bulk="${name}"]`).value);
  if(Boolean(start)!==Boolean(end)||(start&&start>=end)) return message("Vyplň oba platné časy.",true);
  for(const {a,e} of reviewRows()) {
    if(a.worker!==form.dataset.worker||!e.selected) continue;
    if(start) Object.assign(e,{start,end});
    e.duty=duty;
  }
  draw();
}
// The switch is drawn again, so it always shows what is really saved.
async function switchNotice({dataset:{notice},checked}) {
  await save({action:"setNotice",notice,on:checked});
  if(tab!=="profil") return;
  draw();
  refocus(`[data-notice="${notice}"]`);
}
function copyInvite() {
  const input=view.querySelector("#invite-link");
  navigator.clipboard.writeText(input.value).then(
    ()=>message("Odkaz je zkopírovaný."),
    ()=>{input.select(); message("Odkaz se nepodařilo zkopírovat. Je označený, zkopíruj ho ručně.",true);});
}
async function run(action,id) {
  if(["grantCancellation","denyCancellation","cancelWithoutReplacement"].includes(action)) return decide(action,id);
  if(action==="rejectAvailabilityBatch") {
    const entries=pendingAvailability().filter(a=>a.worker===id).map(({id})=>({id}));
    if(entries.length && await ask(...questions.rejectAvailabilityBatch(entries.length))) return save({action,worker:id,entries});
    return;
  }
  if(action==="copyInvite") return copyInvite();
  if(action==="exportHours") return save({action,month});
  if(action==="resetCapacity") return save({action,day:selectedDay});
  if(action==="toggleDayClosed") {
    const closed=!coverage(selectedDay,state.shifts).closedDay;
    if(closed && !await ask("Zavřít den?","Nové směny na něj nepůjdou přidat. Potvrzené směny v rozpisu zůstanou.","Zavřít den")) return;
    return save({action:"setDayClosed",day:selectedDay,closed});
  }
  if(action==="closeMonth") {
    const approved=hours(state.reports[month].rows.reduce((n,r)=>n+r.approved,0));
    if(await ask("Uzavřít měsíc?",`${monthTitle()}: ve výkazu je ${approved}. Směny, dostupnost a docházka se uzamknou.`,"Uzavřít měsíc")) save({action,month});
    return;
  }
  if((action==="approveRegistration" || action==="rejectRegistration") && !state.trial) {
    const person=state.registrations.find(r=>r.id===id), approve=action==="approveRegistration";
    if(!person || !await ask(approve?"Schválit registraci?":"Zamítnout registraci?",`${person.name} (${person.email})${approve?" uvidí rozpis a bude se moct hlásit na směny.":" se do rozpisu nedostane."}`,approve?"Schválit":"Zamítnout",!approve)) return;
  }
  if(action==="rotateInvite" && state.invite && !await ask("Vytvořit nový odkaz?","Starý přestane platit. Lidí, kteří už se registrovali, se to netýká.","Vytvořit nový odkaz")) return;
  if(action==="archive") {
    const upcoming=state.shifts.filter(s=>s.worker===id&&s.status==="confirmed"&&!shiftOver(s)).sort(compare);
    if(upcoming.length) return message(`Před archivací vyřeš budoucí potvrzené směny (${upcoming.length}). Nejbližší: ${dateLabel(upcoming[0].day)}.`,true);
    if(!await ask("Archivovat?","K rozpisu už se nedostane. Historie směn zůstane.","Archivovat")) return;
  }
  if(questions[action] && !await ask(...questions[action])) return;
  save({action,id});
}
view.addEventListener("click",event=>{
  const b=event.target.closest("button");
  if(!b) return;
  if(b.hasAttribute("data-apply-approval")) return applyToSelected(b.form);
  const {action,id}=b.dataset;
  if(b.dataset.back) {
    // Closing the form forgets what was written in it.
    b.form.reset();
    b.form.querySelector(".request-send").disabled=true;
    b.closest("details").open=false;
    dirty=false;
  } else if(b.dataset.tab) openTab(b.dataset.tab);
  else if(b.dataset.month) openMonth(b.dataset.month,b.getAttribute("aria-label"));
  else if(b.dataset.hours) openHours(b.dataset.hours,b.getAttribute("aria-label"));
  else if(b.dataset.day) openDay(b.dataset.day,b.dataset.gap);
  else if(b.dataset.usual) {
    takeUsualTime(b.dataset.usual);
    refreshTimes();
  } else if(b.dataset.pick) {
    // A free day goes straight to the selection. Any other day only shows what is going on.
    pickedDay=b.dataset.pick;
    if(draft.has(pickedDay) || dayState(pickedDay)[0]==="free") toggleDraft(pickedDay);
    draw();
    refocus(`.picker [data-pick="${pickedDay}"]`);
  } else if(b.dataset.closeTip) {
    closeTip();
    draw();
    refocus(".picker .day:enabled");
  } else if(action==="toggleDraftDay") {
    toggleDraft(id);
    draw();
    refocus('[data-action="toggleDraftDay"]');
  } else if(event.detail>1) return; // The second half of a double click would hit whatever moved under the cursor.
  else if(b.dataset.cover) assign(b.dataset.cover,b.dataset.slot);
  else if(action) run(action,id);
});
async function save(data) {
  if(saving) return;
  saving=true;
  view.inert=true;
  try {
    // The revision the person was looking at. A refresh finishing meanwhile must not hide a conflict.
    const {revision}=state;
    while(busy) await new Promise(resolve=>setTimeout(resolve,80));
    await sync({revision,...data});
  } finally {
    saving=false;
    view.inert=false;
  }
}
view.addEventListener("submit",async event=>{
  event.preventDefault();
  const f=event.target;
  const {action,id}=f.dataset;
  if(action==="register" && state.trial) return save({action});
  if(action==="completeProfile" || action==="register") return save({action,...Object.fromEntries(new FormData(f))});
  if(action==="reopenMonth") {
    const reason=f.elements.reason.value.trim();
    return reason ? save({action,month,reason}) : message("Vyplň důvod otevření měsíce.",true);
  }
  if(action==="absence" && !f.elements.note.value.trim()) return;
  if(action==="weekCapacity"||action==="dayCapacity") {
    const values=new FormData(f);
    const boys=values.getAll("boys");
    const week=values.getAll("girls").map((g,i)=>[Number(g),Number(boys[i])]);
    return save(action==="weekCapacity"?{action,week}:{action,day:selectedDay,pair:week[0]});
  }
  if(action==="approve") {
    const rows=reviewRows().filter(row=>row.a.worker===f.dataset.worker);
    if(approvalSummary(rows).invalid) return;
    const chosen=rows.filter(({e})=>e.selected);
    const entries=chosen.map(({e})=>({id:e.id,start:e.start,end:e.end,duty:e.duty}));
    if(chosen.some(({a,e})=>overLimit({...a,duty:e.duty})) &&
       !await ask("Potvrdit nad kapacitu?","Některé směny překročí kapacitu dne.","Přesto potvrdit")) return;
    return save({action,entries,day:chosen[0].a.day});
  }
  if(action==="availability") {
    const entries=ordered();
    if(!entries.length || entries.some(problem)) return;
    return save({action,entries:entries.map(({day,start,end})=>({day,start,end})),day:entries[0].day});
  }
  const values=Object.fromEntries(new FormData(f));
  if(action==="cancelShift" && !await ask("Zrušit potvrzenou směnu?","Brigádníkovi přijde e-mail i s důvodem.","Zrušit směnu",true)) return;
  if(action==="shift" && id) {
    const slot=state.availability.find(a=>a.id===id);
    if(slot && overLimit({...slot,duty:values.duty}) &&
       !await ask("Potvrdit nad kapacitu?","Touhle směnou překročíš kapacitu dne.","Přesto potvrdit")) return;
  }
  if(action==="shift" && !id && values.worker) {
    const day=selectedDay, [start,end]=[values.start,values.end].map(time=>Number(time.slice(0,2))*60+Number(time.slice(3)));
    if(overLimit({...values,day,start,end}) && !await ask("Přidat nad kapacitu?","Touhle směnou překročíš kapacitu dne.","Přesto přidat")) return;
    return save({action:"assign",...values,day});
  }
  if(values.role==="manager" && !state.members.some(person=>person.id===id&&isManager(person)) &&
     !await ask("Dát roli Vedoucí?",values.email+" uvidí celý rozpis včetně e-mailů a sazeb a bude ho moct měnit.","Dát roli Vedoucí")) return;
  save({action,id,day:f.dataset.date||selectedDay,...values});
});
document.addEventListener("visibilitychange",()=>sync());
window.addEventListener("pageshow",()=>sync());
setInterval(()=>sync(),5000);
sync();
