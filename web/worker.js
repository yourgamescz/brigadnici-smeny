function absenceForm(s) {
  return `<details class="cancel-form"><summary>Nemůžu přijít</summary>
    <form data-action="absence" data-id="${s.id}">
      <strong>${dateLabel(s.day)} · ${range(s)}</strong>
      <label>Důvod zrušení (povinný)<textarea required maxlength="250" name="note" rows="3" placeholder="Stačí stručný důvod bez citlivých údajů."></textarea></label>
      <p class="hint">Důvod dostane vedoucí e-mailem. Směna platí až do schválení žádosti.</p>
      <div class="row"><button type="button" data-back="1">Zpět</button><button disabled class="request-send">Odeslat žádost</button></div>
    </form></details>`;
}

const workerShiftStates={
  confirmed:{label:"Potvrzeno",symbol:"✓"},
  waiting:{label:"Čeká na potvrzení",symbol:"…"},
  requested:{label:"Čeká na zrušení",symbol:"↻"},
  canceled:{label:"Zrušeno vedoucím",symbol:"×"},
  selfCanceled:{label:"Zrušeno na tvoji žádost",symbol:"×"},
  noShow:{label:"Nedorazil",symbol:"×"},
  offerClosed:{label:"Nabídka uzavřena",symbol:"×"}
};
function workerStatus(key,calendar=false) {
  const status=workerShiftStates[key];
  return `<span class="worker-status ${key}${calendar?" calendar-status":""}" ${calendar?'aria-hidden="true"':""}>${calendar?status.symbol:status.label}</span>`;
}
function nextConfirmedShift(shifts,date=pragueTime().day,time=pragueTime().time) {
  return shifts.filter(s=>s.status==="confirmed"&&(s.day>date||(s.day===date&&clock(s.end)>time))).sort(compare)[0];
}
const openAttendanceCorrections=new Map();
function workerMonthHours(planned) {
  const reported=planned.filter(shift=>shift.reported||shift.actual).map(shift=>shift.reported||shift.actual);
  const approved=planned.filter(shift=>shift.approved&&shift.actual).map(shift=>shift.actual);
  const corrected=planned.filter(shift=>shift.reported&&shift.actual&&range(shift.reported)!==range(shift.actual));
  return `<section class="panel worker-month-hours" aria-label="Měsíční hodiny">
    <h2>Hodiny za měsíc</h2>
    <div class="hours"><div>Plánováno<strong>${total(planned)}</strong></div>
      <div>Odpracováno<strong>${total(reported)}</strong></div>
      <div>Schváleno<strong>${total(approved)}</strong></div></div>
    ${corrected.length?`<p class="hint">Odpracováno vychází z původních zápisů. Schváleno zahrnuje i opravy.</p>
    <details class="worker-corrections" ${(openAttendanceCorrections.get(month)??true)?"open":""}>
      <summary>Opravy docházky · ${corrected.length}</summary>
      ${corrected.map(shift=>`<article class="worker-correction">
        <div class="row"><strong>${dateLabel(shift.day)}</strong>
          <span class="worker-status ${shift.approved?"confirmed":"waiting"}">${shift.approved?"Schváleno":"Čeká na schválení"}</span></div>
        <dl><dt>Původní zápis</dt><dd>${stamp(shift.reported)}</dd>
        <dt>${shift.approved?"Schválený čas":"Upravený čas"}</dt><dd>${stamp(shift.actual)}</dd></dl>
        <p><strong>Důvod opravy</strong><br>${escapeText(shift.actualReason||"Důvod nebyl zapsaný.")}</p>
      </article>`).join("")}</details>`:""}
  </section>`;
}
function nextShiftPanel() {
  const shift=nextConfirmedShift(state.shifts);
  if(!shift)return '<section class="panel next-shift"><h2>Nejbližší potvrzená směna</h2><p>Zatím nemáš potvrzenou nadcházející směnu.</p></section>';
  return `<section class="panel next-shift">
    <small>Nejbližší potvrzená směna</small>
    <h2>${dateLabel(shift.day)}</h2>
    <div class="next-shift-facts"><strong>${range(shift)}</strong><span class="duty-pill">${dutyLabel(shift)}</span></div>
    ${workerStatus(shift.pending?"requested":"confirmed")}
    ${shift.pending?'<p class="hint">Směna zatím platí.</p>':""}
  </section>`;
}
function shiftRow(shift) {
  const title = `${dateLabel(shift.day)} · ${stamp(shift)}`;
  if(locked(shift.day)) return `<article class="shift"><strong>${title} · ${dutyLabel(shift)}</strong>
    <p>${shift.actual?"Schváleno · "+stamp(shift.actual):"Bez záznamu docházky"} · 🔒</p></article>`;
  return `<article class="shift" id="shift-${shift.id}">
    <div class="row"><strong>${dateLabel(shift.day)}</strong>
      ${workerStatus(shift.pending?"requested":"confirmed")}</div>
    <p>${stamp(shift)} · ${dutyLabel(shift)}</p>
    ${shift.denied?"<p>Žádost byla zamítnuta. Směna platí.</p>":""}
    ${shift.pending?cancellation(shift):attendance(shift)}
    ${!shift.pending&&!shift.actual?absenceForm(shift):""}
  </article>`;
}

function offerRow(shift) {
  const pending = state.offerRequests?.some(request => request.shift === shift.id && request.status === "pending");
  return `<article class="shift" id="shift-${shift.id}">
    <div class="row"><strong>${dateLabel(shift.day)}</strong>
      ${pending?workerStatus("waiting"):'<span class="tag warning">Volná směna</span>'}</div>
    <p>${range(shift)} · ${dutyLabel(shift)}</p>
    ${shift.canRequest?button("requestOffer",shift.id,"Požádat o tuto směnu"):""}
  </article>`;
}

function submittedRequests(slots) {
  const offers = (state.offerRequests || []).filter(r => r.day.startsWith(month + "-"));
  return `<section id="submitted-availability"><h3 tabindex="-1">Odeslané žádosti · ${slots.length+offers.length}</h3>
    ${slots.map(a=>`<div class="row"><div><strong>${dateLabel(a.day)}</strong><br>${range(a)} · ${workerStatus("waiting")}</div>
      ${button("withdraw",a.id,"Odebrat")}</div>
      <details><summary>Upravit žádost</summary>${timeForm("editAvailability","Uložit žádost",a)}</details>`).join("")}
    ${offers.map(r=>`<div class="row"><div><strong>${dateLabel(r.day)}</strong><br>${range(r)} · ${dutyLabel(r)}</div>
      ${r.status==="pending"?workerStatus("waiting"):workerStatus("offerClosed")}
      ${r.status==="pending"?button("withdrawOffer",r.id,"Stáhnout žádost"):""}</div>`).join("")}
    ${slots.length||offers.length?"":"<p class='hint'>V tomto měsíci nemáš žádné odeslané žádosti.</p>"}</section>`;
}
const draft = new Map();
let sharedTime = {start:"",end:""};
function sharedError() {
  if (!sharedTime.start || !sharedTime.end) return "Doplň oba časy.";
  return sharedTime.start >= sharedTime.end ? "Konec musí být po začátku." : "";
}
function applySharedTime() {
  if(!draft.size || sharedError()) return false;
  for(const entry of draft.values()) Object.assign(entry,sharedTime);
  return true;
}
const ordered = () => [...draft.values()].sort((a,b)=>a.day.localeCompare(b.day));
function problem(entry) {
  if (!entry.start || !entry.end) return "Doplň oba časy.";
  if (entry.start >= entry.end) return "Konec musí být po začátku.";
  const overlaps = s => s.day===entry.day && clock(s.start)<entry.end && clock(s.end)>entry.start;
  if (state.availability.some(overlaps) || state.shifts.some(s=>s.status==="confirmed" && overlaps(s)))
    return "Čas se překrývá s jinou žádostí nebo potvrzenou směnou.";
  return "";
}
function workerSlotLabels(crew) {
  if(!crew)return [];
  const free=Math.max(0,crew.limit-crew.packing);
  const packing=crew.closed?["closed","–","Den je zavřený"]:
    !crew.limit?["closed","–","Bez plánované kapacity balení"]:
    free?["free","B "+free,`Balení · ${free} ${free===1?"volné místo":free<=4?"volná místa":"volných míst"}`]:
    ["full","Plno",`Balení plné · ${crew.packing}/${crew.limit}`];
  const values=[packing];
  for(const [key,short,name] of [["labels","Š","Volné štítky"],["returns","V","Volné vratky"]]){
    const count=crew.openings?.[key]||0;
    if(count)values.push([key,short+" "+count,name+" · "+count]);
  }
  return values;
}
function workerSlotBadge([kind,short,label],compact=false) {
  return `<span class="worker-slot ${kind}" ${compact?'aria-hidden="true"':""}>${compact?short:label}</span>`;
}
function workerCalendar(shifts,slots) {
  const m=Number(month.slice(-2));
  const offset=(new Date(shownYear(),m-1,1).getDay()+6)%7;
  const cells=Array.from({length:new Date(shownYear(),m,0).getDate()},(_,i)=>{
    const day=month+"-"+pad(i+1);
    const pendingOffer=state.offerRequests?.some(r=>r.day===day && r.status==="pending");
    const states=new Set(shifts.filter(s=>s.day===day && s.status==="confirmed")
      .map(s=>s.pending?"requested":"confirmed"));
    if(pendingOffer||slots.some(onDay(day)))states.add("waiting");
    if(!states.size) {
      const ended=(state.ownOutcomes||[]).find(onDay(day));
      if(ended)states.add(ended.kind==="noShow"?"noShow":ended.kind==="workerCanceled"?"selfCanceled":"canceled");
    }
    const labels=workerSlotLabels(state.crew?.[day]);
    const marked=[dateLabel(day),...[...states].map(key=>workerShiftStates[key].label),...labels.map(slot=>slot[2])];
    return `<button type="button" class="day ${(offset+i)%7>4?"weekend":""}" data-pick="${day}" aria-pressed="${selectedDay===day}" aria-label="${marked.join(" · ")}">
      ${i+1}${draft.has(day)?'<span class="draft-marker" title="Vybráno pro žádost" aria-label="Vybráno pro žádost">+</span>':""}
      ${states.size?`<span class="calendar-statuses">${[...states].map(key=>workerStatus(key,true)).join("")}</span>`:""}
      ${labels.map(slot=>workerSlotBadge(slot,true)).join("")}</button>`;
  }).join("");
  return `<div class="calendar picker">${["Po","Út","St","Čt","Pá","So","Ne"].map(d=>"<span>"+d+"</span>").join("")}${"<span></span>".repeat(offset)}${cells}</div>`;
}
function planner(shifts,slots) {
  const entries=ordered();
  const valid=entries.length && entries.every(e=>!problem(e));
  return `<p class="hint">Klepni na den, zkontroluj obsazenost a přidej ho do žádosti.</p>
    <div class="worker-slot-legend"><span>B · volná místa na balení</span><span>Plno · balení obsazené</span><span>Š · štítky</span><span>V · vratky</span></div>
    ${workerCalendar(shifts,slots)}
    ${workerDayDetail(true)}
    <div class="key"><span>Vybráno · ${entries.length}</span><span>${workerStatus("waiting",true)} Čeká na potvrzení · ${workerStatus("confirmed",true)} Potvrzeno</span></div>
    ${entries.length>1?`<form class="shared-time" data-action="shared" aria-label="Společný čas">
      <h3>Stejný čas pro všechny vybrané dny</h3>
      <div class="times">
        <label>Od<input type="time" name="start" value="${escapeText(sharedTime.start)}" required></label>
        <label>Do<input type="time" name="end" value="${escapeText(sharedTime.end)}" required></label>
      </div>
      <small role="status">${sharedTime.start && sharedTime.end ? sharedError() : ""}</small>
      <button type="submit" ${sharedError()?"disabled":""}>Použít pro všechny dny (${entries.length})</button>
      <p class="hint">Časy pak můžeš u jednotlivých dnů upravit.</p>
    </form>`:""}
    <form data-action="availability">
    ${entries.map(e=>`<div class="period" data-date="${e.day}">
      <div class="row"><strong>${dateLabel(e.day)}</strong><button type="button" data-action="toggleDraftDay" data-id="${e.day}" aria-label="Odebrat ${dateLabel(e.day)}">Odebrat</button></div>
      <div class="times">${["start","end"].map(k=>`<label>${k==="start"?"Od":"Do"}<input name="${k}" type="time" value="${escapeText(e[k])}" required></label>`).join("")}</div>
      <small role="status">${problem(e)}</small></div>`).join("")}
    <p class="hint">Odesláním žádosti potvrzuješ, že v uvedené časy můžeš dorazit. Směnu potvrdí vedoucí.</p>
    <button class="primary send" ${valid?"":"disabled"}>Odeslat žádost</button></form>`;
}

const openCrewDays=new Set();
function workerDayDetail(editable) {
  const day=selectedDay;
  const crew=state.crew?.[day];
  const inDraft=draft.has(day);
  const title=`<h3>${dateLabel(day)}</h3>`;
  if(!crew)return `<section class="worker-day-detail">${title}<p class="hint">Obsazenost pro tento den není dostupná.</p></section>`;
  const count=crew.limit&&crew.packing?`<p class="hint">Balení ${crew.packing}/${crew.limit} potvrzeno</p>`:"";
  const team=crew.people.length?`<details class="crew-day" data-day="${day}" ${openCrewDays.has(day)?"open":""}>
    <summary>Potvrzení na směně · ${crew.people.length}</summary>
    <ul>${crew.people.map(person=>`<li><strong>${escapeText(person.name)}</strong>
      <span class="duty-pill">${person.duties.map(duty=>duties[duty]).join(", ")}</span></li>`).join("")}</ul></details>`
    :'<p class="hint">Zatím není nikdo potvrzený.</p>';
  const action=editable&&(!crew.closed||inDraft)
    ?button("toggleDraftDay",day,inDraft?"Odebrat výběr":"Přidat den do žádosti"):"";
  return `<section class="worker-day-detail" aria-label="Detail vybraného dne">${title}
    <div class="worker-slot-legend">${workerSlotLabels(crew).map(slot=>workerSlotBadge(slot)).join("")}</div>
    ${count}${team}${action}</section>`;
}
function ownOutcomePanel() {
  const rows=(state.ownOutcomes||[]).filter(row=>row.day.startsWith(month+"-"));
  if(!rows.length)return "";
  return `<details class="panel"><summary>Ukončené směny · ${rows.length}</summary>
    ${rows.map(row=>`<p>${dateLabel(row.day)} · ${range(row)} · ${workerStatus(row.kind==="noShow"?"noShow":row.kind==="workerCanceled"?"selfCanceled":"canceled")}
      ${row.reason?" · "+escapeText(row.reason):""}</p>`).join("")}</details>`;
}

function receiptPanel() {
  if(!availabilityReceipt) return "";
  const count=availabilityReceipt.length;
  const months=new Map();
  for(const day of availabilityReceipt) {
    const key=day.slice(0,7);
    if(!months.has(key))months.set(key,day);
  }
  const label=count===1?"Odeslána 1 žádost":count<=4?`Odeslány ${count} žádosti`:`Odesláno ${count} žádostí`;
  return `<div class="availability-receipt">
    <strong role="status">${label}</strong>
    <p>Potvrzení od vedoucího uvidíš v rozpisu.</p>
    <div class="receipt-actions">${[...months].map(([key,day])=>button("showSubmitted",day,
      months.size===1?"Zobrazit odeslané žádosti":escapeText(monthLabel(key))
    )).join("")}</div>
  </div>`;
}

function workerPage(heading, shifts, slots, planned) {
  const open = shifts.filter(s=>s.status==="open");
  if (locked()) {
    return `<div class="narrow worker-view">${heading}<section class="panel"><h2>🔒 Měsíc je uzavřený</h2>${workerCalendar(shifts,slots)}${workerDayDetail(false)}</section><section class="panel"><h2>Potvrzené směny</h2>${planned.map(shiftRow).join("")||"<p>Zatím nemáš potvrzenou směnu.</p>"}</section>${ownOutcomePanel()}</div>`;
  }
  return `<div class="narrow worker-view">${heading}
      <section class="panel"><h2>Požádat o směnu</h2>${receiptPanel()}${planner(shifts,slots)}
      ${submittedRequests(slots)}</section>
      <section class="panel"><h2>Potvrzené směny</h2>${planned.map(shiftRow).join("")||"<p>Zatím nemáš potvrzenou směnu.</p>"}</section>
      ${ownOutcomePanel()}
      ${open.length?`<section class="panel"><h2>Volné směny a výpadky</h2>${open.map(offerRow).join("")}</section>`:""}</div>`;

}
