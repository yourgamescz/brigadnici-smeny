function draw() {
  dirty = false;
  keepDayInPlan();
  history.replaceState(null,"","?pohled="+(workerPreview?"brigadnik":"vedouci")+"&den="+selectedDay);
  const link = document.querySelector("#switch-view");
  link.hidden=state.canManage===false;
  link.textContent = workerPreview?"Pohled vedoucího":"Pohled brigádníka";
  link.href = "?pohled="+(workerPreview?"vedouci":"brigadnik")+"&den="+selectedDay;
  const inMonth = x=>x.day.startsWith(month+"-");
  const shifts = state.shifts.filter(inMonth).sort(compare);
  const slots = locked()?[]:(workerPreview?state.availability:pendingAvailability()).filter(inMonth).sort(compare);
  const planned = shifts.filter(s=>s.status==="confirmed");
  const heading = `<div class="heading"><div><p>${workerPreview?"Moje směny":"Rozpis směn"}</p><h1>${monthTitle()}</h1></div></div>${workerPreview?nextShiftPanel()+monthNavigation()+workerMonthHours(planned):monthNavigation()}`;
  // The manager's preview must not look like the manager's own shifts.
  const strip = workerPreview && state.canManage ? `<p class="preview-strip"><span>Díváš se jako brigádník. Změny se zapíšou k testovacímu brigádníkovi.</span>
    <a href="?pohled=vedouci&den=${selectedDay}">Zpět do rozpisu</a></p>` : "";
  view.innerHTML = strip + (workerPreview
    ? workerPage(heading,shifts,slots,planned)
    : managerPage(heading,shifts,slots,planned));
}

function drawTrial(result) {
  const pending=result.registration==="pending";
  const approved=result.registration==="approved";
  const manager=!workerPreview;
  const switcher=document.querySelector("#switch-view");
  switcher.hidden=false;
  switcher.textContent=manager?"Pohled brigádníka":"Pohled vedoucího";
  switcher.href="?test=1&pohled="+(manager?"brigadnik":"vedouci");
  syncLabel.textContent="";
  if(state?.revision===result.revision && state.trial) return;
  dirty=false;
  state=result;
  message("");
  let content;
  if(approved) {
    content=`<h1>Registrace schválena</h1><p>Zkouška je hotová. Seznam brigádníků i směny zůstaly beze změny.</p>
      <p><a href="/?pohled=brigadnik">Otevřít běžný náhled směn brigádníka</a></p>`;
  } else if(manager) {
    content=pending?registrationPanel():`<h1>Žádná čekající žádost</h1><a href="?test=1&pohled=brigadnik">Přejít k registraci</a>`;
  } else if(pending) {
    content=`<h1>Žádost odeslána</h1><p>Čekáš na schválení. Na tomto telefonu můžeš žádost rovnou vyřídit jako vedoucí.</p>
      <a href="?test=1&pohled=vedouci">Přejít ke schválení →</a>`;
  } else {
    content=`<h1>Registrace brigádníka</h1><p>E-mail je ověřený. Obě upozornění přijdou do tvé schránky.</p>
      <form data-action="register"><label>Jméno a příjmení<input readonly value="Soukromý test"></label>
      <p>Ve zkoušce se jméno nevyplňuje.</p><button class="primary">Odeslat žádost</button></form>`;
  }
  view.innerHTML=`<section class="panel narrow"><p class="tag">Zkouška · ${manager?"Vedoucí":"Brigádník"}</p>${content}
    ${manager && (approved||pending)?'<p><button data-action="resetTrial">Vynulovat zkoušku</button></p>':""}
    ${approved&&!manager?'<p><a href="?test=1&pohled=vedouci">Přejít k vynulování zkoušky</a></p>':""}
    <p><a href="/?pohled=vedouci">Zpět do rozpisu</a></p></section>`;
  if(result.notification==="failed") message("Změna se uložila, ale odeslání e-mailu se nepodařilo ověřit.",true);
  else if(result.notification==="sent") message("Zkušební e-mail byl odeslán.");
}
// Unsaved work survives a change made by someone else. Saving stops only when both touched the same record.
const typing = () => Boolean(document.activeElement?.matches?.("#view input, #view select, #view textarea"));
function showRemoteChange(conflict) {
  remoteChange = true;
  syncLabel.textContent = conflict ? "Neuloženo" : "Nové změny";
  document.querySelector("#refresh-schedule").hidden = false;
  if (conflict) message("Tenhle záznam mezitím změnil někdo jiný. Načti změny, zkontroluj ho a zkus to znovu.",true);
  else message("Rozpis se mezitím změnil. Rozepsané můžeš v klidu dokončit a uložit.");
}

function clearRemoteChange() {
  remoteChange = false;
  document.querySelector("#refresh-schedule").hidden = true;
}

document.querySelector("#refresh-schedule")?.addEventListener?.("click",() => {
  if (dirty && !confirm("Načtením změn se zruší neuložené úpravy v otevřeném formuláři. Pokračovat?")) return;
  sync(undefined,{applyRemote:true});
});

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
    const path = workerPreview ? "/api/mine" : "/api/schedule";
    const res = await fetch(path+(query.get("test")==="1"?"?test=1":""),options);
    if (res.status===401) {
      location.replace("/prihlaseni"+location.search);
      return;
    }
    if(res.status===403 && !data){
      state=undefined;
      clearRemoteChange();
      view.innerHTML="";
      document.querySelector("#switch-view").hidden=true;
      if(!workerPreview) location.replace("/?pohled=brigadnik");
      else { syncLabel.textContent=""; message("Tenhle účet nemá přístup k rozpisu. Ozvi se vedoucímu, nebo se odhlas a použij jiný e-mail.",true); }
      return;
    }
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
      document.querySelector("#switch-view").hidden=true;
      const waiting=result.registration==="pending";
      syncLabel.textContent="";
      if(state?.registration!==result.registration) {
        window.refreshAccount?.();
        dirty=false;
        message("");
        view.innerHTML=waiting
          ? `<section class="panel narrow"><h1>Žádost odeslána</h1><p>Čekáš na schválení vedoucím. Rozpis se ti pak otevře na téhle stránce a přijde ti i e-mail.</p></section>`
          : `<section class="panel narrow"><h1>Registrace brigádníka</h1>
             <p>${state?.registration==="pending"?"Vedoucí žádost zamítl. ":""}E-mail už máš ověřený. Tvoje jméno a e-mail uvidí vedoucí. Rozpis se zpřístupní po schválení.</p>
             <form data-action="register"><label>Jméno a příjmení<input name="name" autocomplete="name" maxlength="80" required></label>
             <button class="primary">Odeslat žádost</button></form></section>`;
      }
      if(result.notification==="failed") message("Žádost je uložená. Odeslání e-mailu vedoucímu se nepodařilo ověřit.",true);
      state=result;
      return;
    }
    if(result.needsName) {
      document.querySelector("#switch-view").hidden=true;
      syncLabel.textContent="";
      if(!state?.needsName) {
        message("");
        view.innerHTML=`<section class="panel narrow">
          <h1>Jak se jmenuješ?</h1>
          <p>Jméno se spojí s tvým ověřeným e-mailem. V rozpisu má k e-mailům přístup jen vedoucí.</p>
          <form data-action="completeProfile">
            <label>Jméno a příjmení<input name="name" autocomplete="name" maxlength="80" required></label>
            <button class="primary">Uložit a otevřít směny</button>
          </form></section>`;
      }
      state=result;
      return;
    }
    if(state?.needsName) dirty=false;
    if(state?.needsName || state?.registration) window.refreshAccount?.();
    if(data?.action==="resendCancellation") {
      message(result.notification==="sent"?"E-mail byl předán k odeslání.":"E-mail se nepodařilo odeslat.",result.notification!=="sent");
      return;
    }
    if (!data && !applyRemote && (dirty || reviewing || typing()) && state?.revision!==result.revision) {
      if (!remoteChange) showRemoteChange();
      return;
    }
    if (remoteChange) clearRemoteChange();
    syncLabel.textContent="";
    if (result.revision!==state?.revision || applyRemote) {
      if(data?.day) {selectedDay=data.day; month=selectedDay.slice(0,7);}
      const initial=!state || state.needsName;
      if(data?.action==="availability") {
        availabilityReceipt=data.entries.map(entry=>entry.day);
        draft.clear();
        sharedTime={start:"",end:""};
      }
      if(data?.action==="approve") reviewing=true;
      if(["addMember","editMember","archive","restore","deleteMember","rotateInvite"].includes(data?.action)) {
        const manager=data.role==="manager"||state.members.some(person=>person.id===data.id&&isManager(person));
        if(manager) managersOpen=true;
        else teamOpen=true;
      }
      for(const id of edits.keys()) if(!result.availability.some(a=>a.id===id)) edits.delete(id);
      if(data?.action==="closeMonth"||data?.action==="reopenMonth") reportOpen=true;
      state=result;
      for(const day of draft.keys()) if(locked(day)) draft.delete(day);
      draw();
      if(data?.action==="availability") view.querySelector(".availability-receipt")?.scrollIntoView({block:"nearest"});
      if(initial) {
        message("");
        const gap=query.get("vypadek");
        if(gap && !workerPreview) {
          if(result.shifts.some(s=>s.id===gap && (s.absent || s.pending))) focusGap(gap);
          else message("Žádost už není otevřená.");
        }
      }
      if(data?.action==="approveRegistration") {
        if(result.notification==="sent") message("Registrace schválena. Potvrzení bylo předáno k odeslání.");
        else message("Registrace schválena. Odeslání e-mailu brigádníkovi se nepodařilo ověřit.",true);
      } else if(result.notification==="failed") message("Uloženo. Odeslání upozornění se nepodařilo ověřit.",true);
      else if(data?.action==="absence") message("Žádost odeslána vedoucímu. Směna zatím platí.");
      else if(data?.action==="grantCancellation") message(data.offer===false?"Směna zrušena bez náhrady.":"Zrušení schváleno. Směna je volná.");
      else if(data?.action==="reschedule" && result.notification==="sent") message("Termín směny změněn. E-mail byl předán k odeslání.");
      else if(data?.action==="cancelShift" && result.notification==="sent") message("Směna zrušena. E-mail byl předán k odeslání.");
      else if(data?.action==="denyCancellation") message("Žádost zamítnuta. Směna zůstává potvrzená.");
      else if(data?.action==="replace") message("Směna je obsazená. Potvrzení bylo předáno k odeslání.");
      else if(data?.action==="requestOffer") message("Žádost o volnou směnu čeká na potvrzení vedoucím.");
      else if(data?.action==="withdrawOffer") message("Žádost o volnou směnu byla stažena.");
      else if(result.notification==="sent" && data) message(data.action==="availability"
        ? "Žádost uložena. Upozornění vedoucímu bylo předáno k odeslání."
        : data.action==="approve" ? "Potvrzeno · "+data.entries.length+". Souhrnný e-mail byl předán k odeslání."
        : "Směna potvrzena. E-mail pro brigádníka byl předán k odeslání.");
      else if(data?.action==="closeMonth") message("Měsíc uzavřen. Výkaz a docházka jsou zamčené.");
      else if(data?.action==="reopenMonth") message("Měsíc otevřen. Výkaz je opět předběžný.");
      else if(data?.action==="approveHours") message("Docházka schválena a uzamčena.");
      else if(data?.action==="reopenHours") message("Docházka odemčena pro opravu.");
      else if(data?.action==="actual") message("Docházka uložena. Čeká na schválení.");
      else if(data?.action?.endsWith("Capacity")) message("Kapacita aktualizována.");
      else if(data?.action==="rejectRegistration") message("Žádost zamítnuta.");
      else if(data?.action==="rotateInvite") message("Registrační odkaz je připravený.");
      else if(data?.action==="addMember") message("Záznam uložen bez pozvánky.");
      else if(["editMember","archive","restore","deleteMember"].includes(data?.action)) message("Seznam byl aktualizován.");
      else if(!initial) message(data?"Uloženo v obou pohledech.":"Rozpis byl aktualizován.");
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
view.addEventListener("toggle",event=>{
  if(event.target.matches?.(".monthly") && event.target.isConnected) reportOpen=event.target.open;
  else if(event.target.matches?.("[data-managers]") && event.target.isConnected) managersOpen=event.target.open;
  else if(event.target.matches?.(".team") && event.target.isConnected) teamOpen=event.target.open;
  if(event.target.matches?.(".worker-corrections") && event.target.isConnected)
    openAttendanceCorrections.set(month,event.target.open);
  if(event.target.matches?.(".crew-day") && event.target.isConnected) {
    const {day}=event.target.dataset;
    if(event.target.open) openCrewDays.add(day);
    else openCrewDays.delete(day);
  }
  if(event.target.matches?.(".shift-editor") && event.target.isConnected) {
    if(event.target.open) openShiftEditors.add(event.target.dataset.shift);
    else openShiftEditors.delete(event.target.dataset.shift);
  }
  if(event.target.matches?.(".approval-person") && event.target.isConnected) {
    const {worker}=event.target.dataset;
    if(event.target.open) openApprovalPeople.add(worker);
    else openApprovalPeople.delete(worker);
  }
  if(event.target.matches?.(".approvals") && event.target.isConnected) reviewing=event.target.open && Boolean(event.target.querySelector("form"));
},true);
function updateTime(event) {
  if(event.target.name==="note") {
    event.target.form.querySelector(".request-send").disabled=!event.target.value.trim();
    dirty=true;
    return;
  }
  const cap=event.target.closest(".cap-fields");
  if(cap) {
    dirty=true;
    const inputs=[...cap.querySelectorAll("input")];
    cap.querySelector("output").value=inputs.every(i=>i.validity.valid)?inputs.reduce((sum,i)=>sum+i.valueAsNumber,0):"–";
    return;
  }
  const line=event.target.closest(".approval");
  if(line) {
    const e=edits.get(line.dataset.slot);
    const input=event.target;
    e[input.name]=input.type==="checkbox"?input.checked:input.value;
    for(const field of line.querySelectorAll('input[type="time"]')) field.disabled=!e.selected;
    const form=line.closest("form");
    const rows=reviewRows().filter(row=>row.a.worker===form.dataset.worker);
    const slot=rows.find(row=>row.a.id===e.id).a;
    line.querySelector('[role="status"]').textContent=approvalError(slot,e);
    line.querySelector(".packing-projection").innerHTML=packingProjection(slot,e);
    const summary=approvalSummary(rows);
    const submit=form.querySelector(".send");
    submit.disabled=summary.invalid;
    submit.textContent=summary.label;
    return;
  }
  const shared=event.target.closest(".shared-time");
  if(shared) {
    sharedTime[event.target.name]=event.target.value;
    shared.querySelector("button").disabled=Boolean(sharedError());
    shared.querySelector("small").textContent=sharedError();
    return;
  }
  const row=event.target.closest(".period");
  if(!row) {dirty=true;return;}
  const entry=draft.get(row.dataset.date);
  entry[event.target.name]=event.target.value;
  row.querySelector("small").textContent=problem(entry);
  row.closest("form").querySelector(".send").disabled=ordered().some(e=>problem(e));
}
view.addEventListener("input",updateTime);
view.addEventListener("change",updateTime);
function focusGap(id) {
  const target=document.getElementById("shift-"+id);
  if(!target) return;
  const editor=target.querySelector(".shift-editor");
  if(editor)editor.open=true;
  target.scrollIntoView({block:"center"});
  target.tabIndex=-1;
  target.focus({preventScroll:true});
}
view.addEventListener("click",event=>{
  const b=event.target.closest("button");
  if(!b) return;
  if(b.hasAttribute("data-apply-approval")){
    const form=b.closest("form");
    const start=form.querySelector('[data-bulk="start"]').value;
    const end=form.querySelector('[data-bulk="end"]').value;
    const duty=form.querySelector('[data-bulk="duty"]').value;
    if(Boolean(start)!==Boolean(end)||(start&&start>=end))return message("Vyplň oba platné časy.",true);
    for(const entry of reviewRows().filter(row=>row.a.worker===form.dataset.worker&&row.e.selected)){
      if(start){entry.e.start=start;entry.e.end=end;}
      entry.e.duty=duty;
    }
    draw();
    return;
  }
  const {month:m,day,action,id}=b.dataset;
  if(b.dataset.back) {
    b.closest("details").open=false;
    return;
  }
  if(["grantCancellation","denyCancellation","cancelWithoutReplacement"].includes(action)) {
    const s=state.shifts.find(item=>item.id===id);
    const approved=action!=="denyCancellation";
    const offer=action==="grantCancellation";
    if(s?.pending && confirm(approved?(offer?"Schválit zrušení a uvolnit směnu?":"Schválit zrušení bez náhrady?"):"Zamítnout žádost a ponechat směnu potvrzenou?"))
      save({action:approved?"grantCancellation":"denyCancellation",id,requestId:s.pending,offer});
    return;
  }
  if(b.dataset.cover) {
    const shift=state.shifts.find(s=>s.id===b.dataset.cover);
    const slot=offerCandidates(shift).find(a=>a.id===b.dataset.slot);
    if(!shift || !slot) return;
    const warning=packingOverLimit({...shift,worker:slot.worker})?"\nTím překročíš kapacitu balení.":"";
    if(confirm(personLabel(slot)+dateLabel(shift.day)+" · "+range(shift)+"\nPotvrdit směnu tomuto brigádníkovi?"+warning))
      save({action:"replace",id:shift.id,slot:slot.id});
    return;
  }
  if(b.dataset.pick) {
    selectedDay=b.dataset.pick;
    draw();
    view.querySelector(`.picker [data-pick="${selectedDay}"]`)?.focus({preventScroll:true});
  } else if(action==="toggleDraftDay" && workerPreview && !locked(id)) {
    if(draft.has(id)) {
      draft.delete(id);
      if(!draft.size)sharedTime={start:"",end:""};
    } else if(state.crew?.[id]&&!state.crew[id].closed) {
      draft.set(id,{day:id,start:"",end:""});
    }
    draw();
    view.querySelector('[data-action="toggleDraftDay"]')?.focus({preventScroll:true});
  } else if(action==="showSubmitted" && workerPreview) {
    selectedDay=id;
    month=id.slice(0,7);
    draw();
    const target=view.querySelector("#submitted-availability h3");
    target?.focus({preventScroll:true});
    target?.scrollIntoView({block:"start"});
  } else if(m || day) {
    if(day) {teamOpen=false; reportOpen=false;}
    selectedDay=day||m+"-01";
    month=selectedDay.slice(0,7);
    draw();
    message("");
    if(b.dataset.gap) return focusGap(b.dataset.gap);
    if(b.hasAttribute("data-focus-day")) {
      const title=view.querySelector(".manager-detail h2");
      title.tabIndex=-1;
      title.focus({preventScroll:true});
      title.scrollIntoView({block:"start"});
    } else if(day && matchMedia("(max-width: 700px)").matches) view.querySelector(".detail").scrollIntoView({block:"nearest"});
  } else if(action) {
    if(action==="resetTrial" && state.trial) {
      if(confirm("Vynulovat pouze zkoušku registrace?")) save({action});
      return;
    }
    if(action==="approveRegistration" || action==="rejectRegistration") {
      if(state.trial) return save({action,id});
      const r=state.registrations.find(r=>r.id===id);
      if(r && confirm((action==="approveRegistration"?"Povolit přístup k vlastním směnám pro ":"Zamítnout žádost od ")+r.name+" ("+r.email+")?")) save({action,id});
      return;
    }
    if(action==="copyInvite") {
      const input=view.querySelector("#invite-link");
      navigator.clipboard.writeText(input.value).then(
        ()=>message("Odkaz je zkopírovaný."),
        ()=>{input.select(); message("Odkaz se nepodařilo zkopírovat. Je označený, zkopíruj ho ručně.",true);});
      return;
    }
    if(action==="rotateInvite" && state.invite && !confirm("Vytvořit nový odkaz? Starý přestane platit. Lidí, kteří už se registrovali, se to netýká.")) return;
    if(action==="toggleDayClosed") {
      const current=coverage(selectedDay,state.shifts);
      if(!current.closedDay&&!confirm("Zavřít den pro nové směny? Již potvrzené směny zůstanou v rozpisu."))return;
      return save({action:"setDayClosed",day:selectedDay,closed:!current.closedDay});
    }
    if(action==="exportHours") return save({action,month});
    if(action==="closeMonth") {
      const sum=state.reports[month].rows.reduce((n,r)=>n+r.approved,0);
      if(confirm("Uzavřít "+monthLabel(month)+"? Ve výkazu je "+hours(sum)+". Směny, dostupnost a docházka se uzamknou.")) return save({action,month});
      return;
    }
    if(action==="resetCapacity") return save({action,day:selectedDay});
    if(action==="reopenHours" && !confirm("Odemknout docházku pro opravu? Hodiny bude nutné znovu schválit.")) return;
    if(action==="archive"){
      const now=pragueTime();
      const upcoming=state.shifts.filter(s=>s.worker===id&&s.status==="confirmed"&&
        (s.day>now.day||(s.day===now.day&&clock(s.end)>now.time))).sort(compare);
      if(upcoming.length){
        message("Před archivací vyřeš "+upcoming.length+" budoucích potvrzených směn. Nejbližší: "+dateLabel(upcoming[0].day)+".",true);
        return;
      }
      if(!confirm("Archivovat brigádníka a zachovat historii směn?"))return;
    }
    if(action==="deleteMember" && !confirm("Trvale smazat tento záznam bez směn?")) return;
    if(action==="noShow" && !confirm("Označit směnu jako Nedorazil?")) return;
    if(["remove","withdraw","withdrawOffer","clearActual"].includes(action) && !confirm("Opravdu odebrat tento záznam?")) return;
    save({action,id});
  }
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
  } finally {saving=false;view.inert=false;}
}
view.addEventListener("submit",event=>{
  event.preventDefault();
  const f=event.target;
  const {action,id}=f.dataset;
  if(action==="register" && state.trial) return save({action});
  if(action==="completeProfile" || action==="register") {
    return save({action,name:f.elements.namedItem("name").value.trim()});
  }
  if(action==="reopenMonth") {
    const reason=f.elements.reason.value.trim();
    if(!reason) return message("Vyplň důvod otevření měsíce.",true);
    return save({action,month,reason});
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
    const overloaded=chosen.some(({a,e})=>packingOverLimit({...a,duty:e.duty}));
    if(overloaded&&!confirm("Některé směny překročí kapacitu balení. Přesto potvrdit?"))return;
    return save({action,entries,day:chosen[0].a.day});
  }
  if(action==="shared") {
    if(!applySharedTime()) return;
    draw();
    const shared=view.querySelector(".shared-time");
    shared.querySelector("small").textContent="Časy jsou vyplněné. Žádost zatím není odeslaná.";
    shared.querySelector("button").focus({preventScroll:true});
    return;
  }
  if(action==="availability") {
    const entries=ordered();
    if(!entries.length || entries.some(e=>problem(e))) return;
    return save({action,entries,day:entries[0].day});
  }
  if(action==="cancelShift"&&!confirm("Zrušit potvrzenou směnu a odeslat upozornění?"))return;
  const values=Object.fromEntries(new FormData(f));
  if(action==="shift" && id) {
    const slot=state.availability.find(a=>a.id===id);
    if(slot && packingOverLimit({...slot,duty:values.duty}) &&
       !confirm("Touto směnou překročíš kapacitu balení. Přesto ji potvrdit?"))return;
  }
  if(values.role==="manager" && !state.members.some(person=>person.id===id&&isManager(person)) &&
     !confirm("Dát roli Vedoucí pro "+values.email+"? Uvidí celý rozpis včetně e-mailů a sazeb a bude ho moct měnit."))return;
  save({action,id,day:f.dataset.date||selectedDay,...values});
});
document.addEventListener("visibilitychange",()=>sync());
window.addEventListener("pageshow",()=>sync());
setInterval(()=>sync(),5000);
sync();
