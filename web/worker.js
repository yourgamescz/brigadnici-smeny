// The worker's part has three tabs. "cas" is the second step of adding shifts.
const workerTabs = {
  smeny:["Moje směny",'<path d="M4 11.5 12 4l8 7.5V20h-5.5v-5h-5v5H4z"/>'],
  pridat:["Přidat směny",'<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M8 3v4M16 3v4M12 12.5v5M9.5 15h5"/>'],
  hodiny:["Hodiny",'<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>']
};
const tabFrom = search => {
  const part = new URLSearchParams(search).get("cast");
  return part==="cas" || Object.hasOwn(workerTabs,part) ? part : "smeny";
};
let workerTab = tabFrom(location.search);
const openLines = new Set();

const workerShiftStates={
  confirmed:"Potvrzeno",
  waiting:"Čeká",
  requested:"Čeká na zrušení",
  unrecorded:"Chybí docházka",
  recorded:"Čeká na schválení",
  approved:"Schváleno",
  canceled:"Zrušil vedoucí",
  selfCanceled:"Zrušeno na tvoji žádost",
  noShow:"Nedorazil",
  offerClosed:"Obsadil ji někdo jiný"
};
const workerStatus = key => `<span class="worker-status ${key}">${workerShiftStates[key]}</span>`;
const icon = path => `<svg viewBox="0 0 24 24" aria-hidden="true">${path}</svg>`;
const plural = (n,one,few,many) => n+" "+(n===1?one:n>=2&&n<=4?few:many);
const place = shift => `${range(shift)} · ${dutyLabel(shift)}`;

// One record on one line. Its details and actions open below it.
function line({id,day,text,status="",body=""}) {
  const main = `<span class="line-text"><strong>${dateLabel(day)}</strong><small>${text}</small></span>${status}`;
  return body ? `<details class="line" data-line="${id}" ${openLines.has(id)?"open":""}><summary>${main}</summary><div class="line-body">${body}</div></details>`
    : `<div class="line"><div class="line-main">${main}</div></div>`;
}
const section = (title,lines,className="") => lines.length ? `<section class="panel lines ${className}"><h2>${title}</h2>${lines.join("")}</section>` : "";

function monthSwitch(months,shown,attribute) {
  const arrow = (target,label,path) => `<button type="button" ${attribute}="${target||""}" aria-label="${label}" ${target?"":"disabled"}>${icon(path)}</button>`;
  return `<div class="month-switch">
    ${arrow(months.filter(value=>value<shown).at(-1),"Předchozí měsíc",'<path d="m15 5-7 7 7 7"/>')}
    <h2>${locked(shown)?"🔒 ":""}${monthLabels[Number(shown.slice(5))-1]} ${shown.slice(0,4)}</h2>
    ${arrow(months.find(value=>value>shown),"Další měsíc",'<path d="m9 5 7 7-7 7"/>')}</div>`;
}

/* Moje směny */

const ownShifts = () => state.shifts.filter(s=>s.status==="confirmed").sort(compare);
const crewNames = day => (state.crew?.[day]?.people||[]).filter(person=>person.name!=="Ty")
  .map(person=>`${escapeText(person.name)} (${person.duties.map(duty=>duties[duty].toLowerCase()).join(", ")})`).join(", ");
function crewText(day,label="Kdo tam bude") {
  const names = crewNames(day);
  return names ? `<p><small>${label}</small>${names}</p>` : "";
}

function absenceForm(s) {
  const over = shiftOver(s);
  return `<details class="cancel-form"><summary>${over?"Nebyl/a jsem tam":"Nemůžu přijít"}</summary>
    <form data-action="absence" data-id="${s.id}">
      <label>${over?"Proč?":"Proč nemůžeš přijít?"}<textarea required maxlength="250" name="note" rows="3" placeholder="Stačí stručně, bez citlivých údajů."></textarea></label>
      <p class="hint">Důvod dostane vedoucí e-mailem. Směna platí, dokud ji nezruší.</p>
      <div class="row"><button type="button" data-back="1">Zpět</button><button disabled class="request-send">Požádat o zrušení</button></div>
    </form></details>`;
}
function plannedActions(shift) {
  if(shift.pending) return "<p>Žádost o zrušení čeká na vedoucího. Do té doby směna platí.</p>";
  return `${shift.denied?"<p>Vedoucí žádost o zrušení zamítl. Směna platí.</p>":""}
    ${shiftStarted(shift)?attendanceForm(shift):""}
    ${shift.actual?"":absenceForm(shift)}`;
}
function attendanceForm(shift) {
  return `${timeForm("actual","Uložit docházku",shift)}${shift.actual?button("clearActual",shift.id,"Smazat docházku"):""}`;
}

function countdown(day) {
  const days = Math.round((Date.parse(day)-Date.parse(pragueTime().day))/86400000);
  return days===0?"dnes":days===1?"zítra":"za "+plural(days,"den","dny","dnů");
}
function nextShiftPanel(shift) {
  return `<section class="panel next-shift" id="shift-${shift.id}">
    <small>Nejbližší směna · ${countdown(shift.day)}</small>
    <h2>${dateLabel(shift.day)}</h2>
    <div class="next-shift-facts"><strong>${range(shift)}</strong><span class="duty-pill">${dutyLabel(shift)}</span>
      ${workerStatus(shift.pending?"requested":"confirmed")}</div>
    ${crewText(shift.day)}${plannedActions(shift)}</section>`;
}

function waitingLines() {
  const today = pragueTime().day;
  const requests = state.availability.filter(a=>!locked(a.day)).map(a=>({...a,text:range(a),
    body:`${timeForm("editAvailability","Změnit čas",a)}${button("withdraw",a.id,"Stáhnout žádost")}`}));
  const offers = (state.offerRequests||[]).filter(r=>r.status==="pending" && !(r.day<today)).map(r=>({...r,text:place(r),
    body:button("withdrawOffer",r.id,"Stáhnout žádost")}));
  return [...requests,...offers].sort(compare).map(item=>line({...item,status:workerStatus("waiting")}));
}

const outcomeStatus = row => row.kind==="noShow"?"noShow":row.kind==="workerCanceled"?"selfCanceled":"canceled";
const outcomeLine = (row,index) => line({id:"end-"+row.day+index,day:row.day,text:range(row),status:workerStatus(outcomeStatus(row)),
  body:row.reason?`<p><small>Důvod</small>${escapeText(row.reason)}</p>`:""});

function myShifts() {
  const today = pragueTime().day;
  const shifts = ownShifts();
  const [next,...later] = shifts.filter(s=>!shiftOver(s));
  const unrecorded = shifts.filter(s=>shiftOver(s) && !s.actual && !s.pending && !locked(s.day));
  const waiting = waitingLines();
  const ended = [
    ...(state.ownOutcomes||[]).filter(row=>row.day>=today).sort(compare).map(outcomeLine),
    ...(state.offerRequests||[]).filter(r=>r.status==="closed" && r.day>=today).map(r=>line({id:r.id,day:r.day,text:place(r),status:workerStatus("offerClosed")}))
  ];
  return `<h1>Moje směny</h1>
    ${section("Zapiš docházku",unrecorded.map(s=>line({id:s.id,day:s.day,text:"Plán "+place(s),body:attendanceForm(s)+absenceForm(s)})),"gaps")}
    ${next?nextShiftPanel(next):`<section class="panel next-shift"><h2>Zatím nemáš potvrzenou směnu</h2>
      <p>${waiting.length?"Žádosti čekají na vedoucího. Jakmile je potvrdí, přijde ti e-mail.":"Vyber dny, kdy můžeš přijít. Vedoucí ti je potvrdí."}</p>
      <button type="button" class="primary" data-tab="pridat">Přidat směny</button></section>`}
    <div id="waiting">${section("Čeká na vedoucího",waiting)}</div>
    ${section("Další potvrzené směny",later.map(s=>line({id:s.id,day:s.day,text:place(s),
      status:workerStatus(s.pending?"requested":"confirmed"),body:crewText(s.day)+plannedActions(s)})))}
    ${section("Zrušené směny",ended)}`;
}

/* Přidat směny */

const draft = new Map();
let sharedTime = {start:"",end:""};
let pickedDay = "";
function toggleDraft(day) {
  if(draft.delete(day)) {
    if(!draft.size) sharedTime={start:"",end:""};
  } else if(state.crew?.[day] && !state.crew[day].closed && !locked(day)) draft.set(day,{day,...sharedTime});
}
// A shared time fills in every day which does not have its own.
function applySharedTime() {
  for(const entry of draft.values()) if(!entry.own) Object.assign(entry,sharedTime);
}
const ordered = () => [...draft.values()].sort((a,b)=>a.day.localeCompare(b.day));
function problem(entry) {
  if (!entry.start || !entry.end) return "Doplň čas od a do.";
  if (entry.start >= entry.end) return "Konec musí být po začátku.";
  const overlaps = s => s.day===entry.day && clock(s.start)<entry.end && clock(s.end)>entry.start;
  if (state.availability.some(overlaps) || state.shifts.some(s=>s.status==="confirmed" && overlaps(s)))
    return "Překrývá se s tvojí směnou nebo žádostí.";
  return "";
}

const openOffers = () => state.shifts.filter(s=>s.status==="open" && s.canRequest).sort(compare);
const offerLine = shift => `<div class="line"><div class="line-main"><span class="line-text"><strong>${dateLabel(shift.day)}</strong><small>${place(shift)}</small></span>
  ${button("requestOffer",shift.id,"Požádat")}</div></div>`;

// What the calendar shows about a day. The first thing that applies wins.
function dayState(day) {
  const crew = state.crew?.[day];
  if(state.shifts.some(s=>s.day===day && s.status==="confirmed")) return ["mine","moje směna"];
  if(state.availability.some(onDay(day)) || state.offerRequests?.some(r=>r.day===day && r.status==="pending")) return ["waiting","čeká na vedoucího"];
  if(!crew || locked(day)) return ["off","nejde přidat"];
  if(crew.closed) return ["off","zavřeno"];
  if(crew.limit>crew.packing || openOffers().some(onDay(day))) return ["free","volno"];
  return crew.limit ? ["full","plno"] : ["off","balení se neplánuje"];
}
function workerCalendar() {
  const [year,number] = month.split("-").map(Number);
  const offset = (new Date(year,number-1,1).getDay()+6)%7;
  const cells = Array.from({length:new Date(year,number,0).getDate()},(_,i)=>{
    const day = month+"-"+pad(i+1);
    const [kind,label] = dayState(day);
    return `<button type="button" class="day ${kind}" data-pick="${day}" aria-pressed="${draft.has(day)}" ${day===pickedDay?'aria-current="true"':""}
      aria-label="${dateLabel(day)}, ${label}${draft.has(day)?", vybráno":""}" ${kind==="off"&&!state.crew?.[day]?"disabled":""}>${i+1}</button>`;
  }).join("");
  return `<div class="calendar picker">${["Po","Út","St","Čt","Pá","So","Ne"].map(d=>"<span>"+d+"</span>").join("")}${"<span></span>".repeat(offset)}${cells}</div>
    <div class="picker-key"><span class="free">Volno</span><span class="full">Plno</span><span class="mine">Moje směna</span><span class="waiting">Čeká</span></div>`;
}
function capacityText(crew) {
  if(crew.closed) return "Tenhle den je zavřeno.";
  if(!crew.limit) return "Balení se tenhle den neplánuje.";
  const free = crew.limit-crew.packing;
  return free>0 ? "Na balení "+(free<5&&free>1?"jsou ":"je ")+plural(free,"volné místo","volná místa","volných míst")+"." : "Na balení už je plno.";
}
function dayDetail() {
  const crew = state.crew?.[pickedDay];
  if(!pickedDay.startsWith(month) || !crew) return "";
  const own = [
    ...ownShifts().filter(onDay(pickedDay)).map(s=>["confirmed",place(s)]),
    ...state.availability.filter(onDay(pickedDay)).map(a=>["waiting",range(a)]),
    ...(state.offerRequests||[]).filter(r=>r.day===pickedDay&&r.status==="pending").map(r=>["waiting",place(r)])
  ];
  const drafted = draft.has(pickedDay);
  return `<section class="panel day-detail" aria-label="Vybraný den"><h3>${dateLabel(pickedDay)}</h3>
    ${own.map(([key,text])=>`<p class="own">${workerStatus(key)} ${text}</p>`).join("")}
    <p>${capacityText(crew)}</p>
    ${crewText(pickedDay,"Na směně")}
    ${crew.closed&&!drafted||locked(pickedDay)?"":button("toggleDraftDay",pickedDay,drafted?"Odebrat z výběru":own.length?"Přidat další čas":dayState(pickedDay)[0]==="free"?"Přidat do výběru":"Přesto se přihlásit")}</section>`;
}
const shortDate = day => Number(day.slice(8))+". "+Number(day.slice(5,7))+".";
function addShifts() {
  const today = pragueTime().day.slice(0,7);
  const months = [...new Set(Object.keys(state.crew||{}).map(day=>day.slice(0,7)))].filter(value=>value>=today).sort();
  const days = ordered().map(entry=>shortDate(entry.day));
  return `<h1>Přidat směny</h1>
    <div class="add-shifts"><section class="panel">${monthSwitch(months,month,"data-month")}
      ${locked()?'<p class="hint">Měsíc je uzavřený.</p>':months.includes(month)?'<p class="hint">Klepni na dny, kdy můžeš přijít.</p>':'<p class="hint">Na tenhle měsíc se teď přihlásit nejde.</p>'}
      ${workerCalendar()}</section>
    <div class="add-side">${dayDetail()}
      ${section("Volné směny",openOffers().map(offerLine))}</div></div>
      ${days.length?`<section class="selection"><div><strong role="status">Vybráno: ${plural(days.length,"den","dny","dnů")}</strong>
        <small>${days.slice(0,5).join(", ")}${days.length>5?" a další":""}</small></div>
        <button type="button" class="primary" data-tab="cas">Vybrat čas</button></section>`:""}`;
}

const timeInputs = (values,label="") => `<div class="times">${["start","end"].map(k=>
  `<label>${k==="start"?"Od":"Do"}<input name="${k}" type="time" value="${escapeText(values[k])}" ${label?`aria-label="${k==="start"?"Od":"Do"}, ${label}"`:""}></label>`).join("")}</div>`;
const entryNote = entry => problem(entry) || entry.start+"–"+entry.end;
const sendLabel = entries => "Odeslat "+plural(entries.length,"žádost","žádosti","žádostí");
function chooseTimes() {
  const entries = ordered();
  const several = entries.length>1;
  return `<button type="button" class="back" data-tab="pridat">${icon('<path d="m15 5-7 7 7 7"/>')}Zpět na výběr dnů</button>
    <h1>V kolik můžeš přijít?</h1>
    ${several?`<section class="panel shared-time"><h2>Pro všechny dny</h2>${timeInputs(sharedTime,"pro všechny dny")}</section>`:""}
    <form data-action="availability"><section class="panel lines">
      ${entries.map(entry=>{
        const main=`<span class="line-text"><strong>${dateLabel(entry.day)}</strong><small role="status" class="${problem(entry)?"wrong":""}">${entryNote(entry)}</small></span>`;
        const fields=`${timeInputs(entry,dateLabel(entry.day))}${button("toggleDraftDay",entry.day,"Odebrat den")}`;
        return several
          ? `<details class="line period" data-date="${entry.day}" data-line="${entry.day}" ${openLines.has(entry.day)?"open":""}><summary>${main}<span class="line-more">Jiný čas</span></summary><div class="line-body">${fields}</div></details>`
          : `<div class="line period" data-date="${entry.day}"><div class="line-main">${main}</div><div class="line-body">${fields}</div></div>`;
      }).join("")}</section>
    <p class="hint">Odesláním říkáš, že v tyhle časy opravdu přijdeš. Směny pak potvrdí vedoucí.</p>
    <button class="primary send" ${entries.some(problem)?"disabled":""}>${sendLabel(entries)}</button></form>`;
}
// Redrawing would take the cursor out of the field, so only the values around it change.
function refreshTimes() {
  for(const row of view.querySelectorAll(".period")) {
    const entry = draft.get(row.dataset.date);
    for(const input of row.querySelectorAll("input")) if(input!==document.activeElement) input.value=entry[input.name];
    const note = row.querySelector("[role=status]");
    note.textContent = entryNote(entry);
    note.className = problem(entry)?"wrong":"";
  }
  view.querySelector(".send").disabled = ordered().some(problem);
}

/* Hodiny */

let hoursMonth = "";
function workerMonthHours(planned) {
  const reported=planned.filter(shift=>shift.reported||shift.actual).map(shift=>shift.reported||shift.actual);
  const approved=planned.filter(shift=>shift.approved&&shift.actual).map(shift=>shift.actual);
  return `<div class="hours"><div>Plánováno<strong>${total(planned)}</strong></div>
    <div>Odpracováno<strong>${total(reported)}</strong></div>
    <div>Schváleno<strong>${total(approved)}</strong></div></div>
    ${planned.some(corrected)?'<p class="hint">Odpracováno je podle tvých zápisů, schváleno i s opravami od vedoucího.</p>':""}`;
}
const corrected = shift => Boolean(shift.reported && shift.actual && range(shift.reported)!==range(shift.actual));
function workedLine(shift) {
  const status = !shift.actual?"unrecorded":shift.approved?"approved":"recorded";
  const rows = [["Plán",shift],...(corrected(shift)?[["Tvůj zápis",shift.reported],["Opravil vedoucí",shift.actual]]:shift.actual?[["Skutečnost",shift.actual]]:[])];
  return line({id:shift.id,day:shift.day,text:shift.actual?stamp(shift.actual):"Plán "+range(shift),status:workerStatus(status),
    body:`<dl>${rows.map(([name,time])=>`<dt>${name}</dt><dd>${stamp(time)}</dd>`).join("")}</dl>
      ${corrected(shift)?`<p><small>Důvod opravy</small>${escapeText(shift.actualReason||"Vedoucí ho nezapsal.")}</p>`:""}
      ${shift.approved||shift.pending||locked(shift.day)?"":attendanceForm(shift)}`});
}
function workedHours() {
  const shifts = ownShifts();
  const now = pragueTime().day.slice(0,7), first = state.firstDay.slice(0,7);
  const last = [now,first,...shifts.map(s=>s.day.slice(0,7))].sort().at(-1);
  const months = [];
  for(let [year,number]=first.split("-").map(Number); year+"-"+pad(number)<=last; number===12?(year++,number=1):number++) months.push(year+"-"+pad(number));
  hoursMonth ||= now<first?first:now;
  const inMonth = item => item.day.startsWith(hoursMonth+"-");
  const planned = shifts.filter(inMonth);
  const worked = planned.filter(s=>s.actual||shiftOver(s));
  const outcomes = (state.ownOutcomes||[]).filter(inMonth).sort(compare);
  return `<h1>Hodiny</h1>
    <section class="panel">${monthSwitch(months,hoursMonth,"data-hours")}${workerMonthHours(planned)}
      ${locked(hoursMonth)?'<p class="hint">Měsíc je uzavřený, hodiny už se nemění.</p>':""}</section>
    ${section("Odpracované směny",worked.map(workedLine))||'<p class="hint">V tomhle měsíci zatím nemáš odpracovanou směnu.</p>'}
    ${section("Zrušené směny",outcomes.map(outcomeLine))}`;
}

function workerPage() {
  if(workerTab==="cas" && !draft.size) workerTab="pridat";
  const active = workerTab==="cas"?"pridat":workerTab;
  const page = {smeny:myShifts,pridat:addShifts,cas:chooseTimes,hodiny:workedHours}[workerTab]();
  return `<nav class="tabs" aria-label="Části aplikace">${Object.entries(workerTabs).map(([key,[label,path]])=>
    `<button type="button" data-tab="${key}" ${key===active?'aria-current="page"':""}>${icon(path)}${label}</button>`).join("")}</nav>
    <div class="worker-view ${workerTab}">${page}</div>`;
}
