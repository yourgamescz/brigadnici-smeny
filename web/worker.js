const workerShiftStates={
  confirmed:["ok","check","Potvrzeno"],
  waiting:["wait","waiting","Čeká"],
  requested:["warn","waiting","Čeká na zrušení"],
  unrecorded:["warn","alert","Chybí docházka"],
  recorded:["wait","waiting","Ke schválení"],
  approved:["ok","check","Schváleno"],
  canceled:["bad","cross","Zrušil vedoucí"],
  selfCanceled:["bad","cross","Zrušeno na tvoji žádost"],
  noShow:["bad","cross","Nedorazil"],
  offerClosed:["bad","cross","Obsadil ji někdo jiný"]
};
const workerStatus = key => status(...workerShiftStates[key]);
const work = shift => `${dutyTag(shift.duty)} · ${unbroken(lasts(shift))}`;

/* Moje směny */

const ownShifts = () => state.shifts.filter(s=>s.status==="confirmed").sort(compare);
const initials = name => [name.split(" ")[0],...name.split(" ").slice(1).slice(-1)].map(word=>[...word][0]).join("").toLocaleUpperCase("cs");
// How full the day is and who comes. Only duties other than packing are written next to a name.
function crewPanel(day) {
  const crew = state.crew?.[day];
  if(!crew) return "";
  const free = Math.max(0,crew.limit-crew.packing);
  const open = [["labels","štítky"],["returns","vratky"]].filter(([duty])=>crew.openings?.[duty]);
  const others = person => person.duties.filter(duty=>duty!=="packing");
  return `<div class="crew">
    ${crew.closed?"<p>Tenhle den je zavřeno.</p>":!crew.limit?"<p>Balení se tenhle den neplánuje.</p>":
      `<div class="split"><span>${icon("packing")}Balení <strong>${crew.packing}/${crew.limit}</strong></span><span class="${free?"ok":"quiet"}">${free?plural(free,"volné místo","volná místa","volných míst"):"Plno"}</span></div>
      ${places(crew.packing,crew.limit)}`}
    ${open.length?`<p>${open.map(([duty,name])=>`<span class="ok">${icon(duty)}Volné ${name} ${crew.openings[duty]}</span>`).join(" ")}</p>`:""}
    ${crew.people.length?`<h3>Na směně ${count(crew.people.length)}</h3>
      <ul class="people">${crew.people.map(person=>`<li ${person.name==="Ty"?'class="me"':""}><span class="avatar" aria-hidden="true">${person.name==="Ty"?icon("person"):escapeText(initials(person.name))}</span>
        <span>${escapeText(person.name)}${others(person).length?`<small>${others(person).map(dutyTag).join(" ")}</small>`:""}</span></li>`).join("")}</ul>`:""}</div>`;
}

function absenceForm(s) {
  const over = shiftOver(s);
  return `<details class="cancel-form"><summary>${icon("cross")}${over?"Nebyl/a jsem tam":"Nemůžu přijít"}</summary>
    <form data-action="absence" data-id="${s.id}">
      <label>${over?"Proč?":"Proč nemůžeš přijít?"}<textarea required maxlength="250" name="note" rows="3" placeholder="Stačí stručně, bez citlivých údajů."></textarea></label>
      <p class="hint">Důvod dostane vedoucí e-mailem. Směna platí, dokud ji nezruší.</p>
      <div class="split"><button type="button" data-back="1">Zpět</button><button disabled class="danger request-send">Požádat o zrušení</button></div>
    </form></details>`;
}
function plannedActions(shift) {
  if(shift.pending) return "<p>Žádost o zrušení čeká na vedoucího. Do té doby směna platí.</p>";
  return `${shift.denied?"<p>Vedoucí žádost o zrušení zamítl. Směna platí.</p>":""}
    ${shiftStarted(shift)?attendanceForm(shift):""}
    ${shift.actual?"":absenceForm(shift)}`;
}
function attendanceForm(shift) {
  return `${timeForm("actual",icon("check")+"Uložit docházku",shift)}${shift.actual?button("clearActual",shift.id,icon("remove")+"Smazat docházku","plain"):""}`;
}

function countdown(day) {
  const days = Math.round((Date.parse(day)-Date.parse(pragueTime().day))/86400000);
  return days===0?"dnes":days===1?"zítra":"za "+plural(days,"den","dny","dnů");
}
function nextShiftPanel(shift) {
  return `<section class="panel next-shift" id="shift-${shift.id}">
    <div class="split"><span class="quiet">Nejbližší směna</span>${count(countdown(shift.day))}</div>
    <h2>${dateLabel(shift.day)}</h2>
    <p class="next-time">${range(shift)}</p>
    <p class="facts"><span>${icon("clock")}${lasts(shift)}</span><span>${dutyTag(shift.duty)}</span>${workerStatus(shift.pending?"requested":"confirmed")}</p>
    ${crewPanel(shift.day)}${plannedActions(shift)}</section>`;
}
function monthGlance() {
  const now = pragueTime().day.slice(0,7), first = state.firstDay.slice(0,7);
  const shown = now<first?first:now;
  const planned = ownShifts().filter(s=>s.day.startsWith(shown+"-"));
  return `<section class="panel"><div class="split"><h2>${monthLabels[Number(shown.slice(5))-1]}${count(plural(planned.length,"směna","směny","směn"))}</h2>
    <button type="button" class="plain" data-tab="hodiny">Podrobně${icon("right")}</button></div>${workerMonthHours(planned)}</section>`;
}

function waitingLines() {
  const today = pragueTime().day;
  const requests = state.availability.filter(a=>!locked(a.day)).map(a=>({...a,title:range(a),text:lasts(a),
    body:`${timeForm("editAvailability","Změnit čas",a)}${button("withdraw",a.id,icon("remove")+"Stáhnout žádost","plain")}`}));
  const offers = (state.offerRequests||[]).filter(r=>r.status==="pending" && !(r.day<today)).map(r=>({...r,title:range(r),text:work(r),
    body:button("withdrawOffer",r.id,icon("remove")+"Stáhnout žádost","plain")}));
  return [...requests,...offers].sort(compare).map(item=>line({...item,side:workerStatus("waiting")}));
}

const outcomeStatus = row => row.kind==="noShow"?"noShow":row.kind==="workerCanceled"?"selfCanceled":"canceled";
const outcomeLine = (row,index) => line({id:"end-"+row.day+index,day:row.day,title:range(row),text:lasts(row),side:workerStatus(outcomeStatus(row)),
  body:row.reason?`<p><small>Důvod</small>${escapeText(row.reason)}</p>`:""});

const missingAttendance = () => ownShifts().filter(s=>shiftOver(s) && !s.actual && !s.pending && !locked(s.day));
function myShifts() {
  const today = pragueTime().day;
  const [next,...later] = ownShifts().filter(s=>!shiftOver(s));
  const waiting = waitingLines();
  const ended = [
    ...(state.ownOutcomes||[]).filter(row=>row.day>=today).sort(compare).map(outcomeLine),
    ...(state.offerRequests||[]).filter(r=>r.status==="closed" && r.day>=today).map(r=>line({id:r.id,day:r.day,title:range(r),text:work(r),side:workerStatus("offerClosed")}))
  ];
  return `<h1>Moje směny</h1>${duo([
    section(icon("alert")+"Zapiš docházku",missingAttendance().map((s,index)=>line({id:s.id,day:s.day,title:range(s),text:work(s),open:!index,body:attendanceForm(s)+absenceForm(s)})),{style:"urgent"}),
    next?nextShiftPanel(next):emptyState("Zatím nemáš potvrzenou směnu",
      waiting.length?"Žádosti čekají na vedoucího. Jakmile je potvrdí, přijde ti e-mail.":"Vyber dny, kdy můžeš přijít. Vedoucí ti je potvrdí.",
      `<button type="button" class="primary" data-tab="pridat">${icon("add")}Přidat směny</button>`)
  ],[
    monthGlance(),
    section("Další potvrzené směny",later.map(s=>line({id:s.id,day:s.day,title:range(s),text:work(s),
      side:workerStatus(s.pending?"requested":"confirmed"),body:crewPanel(s.day)+plannedActions(s)}))),
    section("Čeká na vedoucího",waiting,{id:"waiting"}),
    section("Zrušené směny",ended)
  ])}`;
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
  if (!entry.start && !entry.end) return "Vyber čas.";
  if (!entry.start || !entry.end) return "Doplň čas od a do.";
  if (entry.start >= entry.end) return "Konec musí být po začátku.";
  const overlaps = s => s.day===entry.day && clock(s.start)<entry.end && clock(s.end)>entry.start;
  if (state.availability.some(overlaps) || state.shifts.some(s=>s.status==="confirmed" && overlaps(s)))
    return "Překrývá se s tvojí směnou nebo žádostí.";
  return "";
}

const openOffers = () => state.shifts.filter(s=>s.status==="open" && s.canRequest).sort(compare);
const offerLine = shift => line({day:shift.day,title:range(shift),text:work(shift),side:button("requestOffer",shift.id,icon("plus")+"Požádat")});

// What the calendar shows about a day. The first thing that applies wins.
function dayState(day) {
  const crew = state.crew?.[day];
  const own = ownShifts().filter(onDay(day));
  if(own.length) return own.some(s=>s.pending) ? ["requested","čeká na zrušení"] : ["mine","moje směna"];
  if(state.availability.some(onDay(day)) || state.offerRequests?.some(r=>r.day===day && r.status==="pending")) return ["waiting","čeká na vedoucího"];
  if(!crew || locked(day)) return ["off","nejde přidat"];
  if(crew.closed) return ["off","zavřeno"];
  if(crew.limit>crew.packing || openOffers().some(onDay(day))) return ["free","volno"];
  return crew.limit ? ["full","plno"] : ["off","balení se neplánuje"];
}
const shortTime = minutes => Math.floor(minutes/60)+(minutes%60?":"+pad(minutes%60):"");
const pendingOn = day => [...state.availability,...(state.offerRequests||[]).filter(r=>r.status==="pending")].filter(onDay(day)).sort(compare);
// The small numbers under the date: own times, otherwise free places. Returns [class, shown, spoken].
function dayMarks(day) {
  const crew = state.crew?.[day];
  const own = [...ownShifts().filter(onDay(day)),...pendingOn(day)].map(s=>["",shortTime(s.start)+"–"+shortTime(s.end),range(s)]);
  if((state.ownOutcomes||[]).some(onDay(day))) own.push(["bad",icon("cross"),"zrušená směna"]);
  if(!crew || crew.closed || locked(day)) return own;
  const free = crew.limit-crew.packing;
  const seats = own.some(([key])=>!key) || !crew.limit ? [] : free>0
    ? [["free",`${icon("packing")}${free}<span class="wide"> ${free===1?"volné":free<5?"volná":"volných"}</span>`,plural(free,"volné místo","volná místa","volných míst")+" na balení"]] : [["","plno","na balení je plno"]];
  for(const [duty,name] of [["labels","volné štítky"],["returns","volné vratky"]]) {
    const amount = crew.openings?.[duty];
    if(amount) seats.push([duty,icon(duty)+amount,name+" "+amount]);
  }
  return [...own,...seats];
}
function workerCalendar() {
  const {offset,days} = monthDays(month), today = pragueTime().day;
  const shown = new Set();
  const dayCells = days.map((day,index)=>{
    const crew = state.crew?.[day];
    const [kind,label] = dayState(day), marks = dayMarks(day);
    for(const key of [kind,...marks.map(mark=>mark[0])]) shown.add(key);
    return `<button type="button" class="day ${kind} ${day===today?"today":""}" data-pick="${day}" aria-pressed="${draft.has(day)}" ${day===pickedDay?'aria-current="true"':""}
      aria-label="${[dateLabel(day),...day===today?["dnes"]:[],label,...marks.map(mark=>mark[2]),...draft.has(day)?["vybráno"]:[]].join(", ")}" ${kind==="off"&&!crew?"disabled":""}><b>${index+1}</b>${marks.map(([key,text])=>`<span class="slot ${key}">${text}</span>`).join("")}${crew?.limit&&!locked(day)?places(Math.min(crew.packing,crew.limit),crew.limit):""}</button>`;
  }).join("");
  const legend = [["free","volná místa na balení","packing"],["labels","volné štítky","labels"],["returns","volné vratky","returns"],["bad","zrušená směna","cross"],
    ["mine","moje směna"],["waiting","čeká na vedoucího"],["requested","čeká na zrušení"]].filter(([key])=>shown.has(key));
  return `<div class="calendar picker">${dayNames}${"<span></span>".repeat(offset)}${dayCells}</div>
    <div class="legend">${legend.map(([key,label,sign])=>`<span><i class="${sign?"slot ":"frame "}${key}">${sign?icon(sign):""}</i>${label}</span>`).join("")}
      ${shown.has("free")||shown.has("full")?`<span>${places(2,3)}obsazenost balení</span>`:""}</div>`;
}
function dayDetail() {
  const crew = state.crew?.[pickedDay];
  if(!pickedDay.startsWith(month) || !crew) return "";
  const own = [
    ...ownShifts().filter(onDay(pickedDay)).map(s=>["confirmed",`${range(s)} · ${dutyTag(s.duty)}`]),
    ...state.availability.filter(onDay(pickedDay)).map(a=>["waiting",range(a)]),
    ...(state.offerRequests||[]).filter(r=>r.day===pickedDay&&r.status==="pending").map(r=>["waiting",`${range(r)} · ${dutyTag(r.duty)}`])
  ];
  const drafted = draft.has(pickedDay);
  return `<section class="panel day-detail" aria-label="Vybraný den"><h2>${dateLabel(pickedDay)}</h2>
    ${own.map(([key,text])=>`<p>${workerStatus(key)} ${text}</p>`).join("")}
    ${crewPanel(pickedDay)}
    ${crew.closed&&!drafted||locked(pickedDay)?"":button("toggleDraftDay",pickedDay,icon(drafted?"remove":"plus")+(drafted?"Odebrat z výběru":own.length?"Přidat další čas":dayState(pickedDay)[0]==="free"?"Přidat do výběru":"Přesto se přihlásit"))}</section>`;
}
function addShifts() {
  const today = pragueTime().day.slice(0,7);
  const months = [...new Set(Object.keys(state.crew||{}).map(day=>day.slice(0,7)))].filter(value=>value>=today).sort();
  const days = ordered().map(entry=>shortDate(entry.day));
  return `<h1>Přidat směny</h1>
    ${duo([`<section class="panel">${monthSwitch(months,month,"month")}
      <p class="hint">${locked()?"Měsíc je uzavřený.":months.includes(month)?"Klepni na dny, kdy můžeš přijít.":"Na tenhle měsíc se teď přihlásit nejde."}</p>
      ${workerCalendar()}</section>`],[dayDetail(),section("Volné směny",openOffers().map(offerLine))],"wide-left")}
    ${days.length?`<section class="selection"><div><strong role="status">Vybráno: ${plural(days.length,"den","dny","dnů")}</strong>
      <small>${days.slice(0,5).join(", ")}${days.length>5?" a další":""}</small></div>
      <button type="button" class="primary" data-tab="cas">${icon("clock")}Vybrat čas</button></section>`:""}`;
}

// The times this person comes most often, so that a phone keyboard is rarely needed.
function usualTimes() {
  const used = new Map();
  for(const item of [...ownShifts(),...state.availability]) used.set(range(item),(used.get(range(item))||0)+1);
  return used.size ? [...used].sort((a,b)=>b[1]-a[1]).slice(0,3).map(([time])=>time) : ["08:00–13:00"];
}
function takeUsualTime(time) {
  const [start,end] = time.split("–");
  sharedTime = {start,end};
  if(draft.size===1) for(const entry of draft.values()) entry.own=false;
  applySharedTime();
}
// Written the same short way as in the calendar: "08:00–13:00" is "8–13".
const usualButtons = values => `<div class="usual">${usualTimes().map(time=>
  `<button type="button" data-usual="${time}" aria-label="${time}" aria-pressed="${time===values.start+"–"+values.end}">${time.replace(/\b0(?=\d:)/g,"").replaceAll(":00","")}</button>`).join("")}</div>`;
const timeInputs = (values,label="") => `<div class="times">${["start","end"].map(k=>
  `<label>${k==="start"?"Od":"Do"}<input name="${k}" type="time" value="${escapeText(values[k])}" ${label?`aria-label="${k==="start"?"Od":"Do"}, ${label}"`:""}></label>`).join("")}</div>`;
const entryNote = entry => problem(entry) || entry.start+"–"+entry.end;
// Nothing is wrong until something is filled in.
const entryTone = entry => !entry.start && !entry.end ? "quiet" : problem(entry) ? "warn" : "";
const sendLabel = entries => icon("send")+"Odeslat "+plural(entries.length,"žádost","žádosti","žádostí");
function chooseTimes() {
  const entries = ordered();
  const several = entries.length>1;
  return `<button type="button" class="plain back" data-tab="pridat">${icon("left")}Zpět na výběr dnů</button>
    <h1>V kolik můžeš přijít?</h1>
    ${several?`<section class="panel shared-time"><h2>Pro všechny dny</h2>${usualButtons(sharedTime)}${timeInputs(sharedTime,"pro všechny dny")}</section>`:""}
    <form data-action="availability"><section class="panel">
      ${entries.map(entry=>{
        const main=`${dateTile(entry.day)}<span class="line-text"><strong role="status" class="${entryTone(entry)}">${entryNote(entry)}</strong></span>`;
        const fields=`${several?"":usualButtons(entry)}${timeInputs(entry,dateLabel(entry.day))}${button("toggleDraftDay",entry.day,icon("remove")+"Odebrat den","plain")}`;
        return several
          ? `<details class="line period" data-date="${entry.day}" ${keep("time-"+entry.day)}><summary>${main}<span class="ok">Jiný čas</span></summary><div class="line-body">${fields}</div></details>`
          : `<div class="line period" data-date="${entry.day}"><div class="line-main">${main}</div><div class="line-body">${fields}</div></div>`;
      }).join("")}</section>
    <p class="hint">Odesláním říkáš, že v tyhle časy opravdu přijdeš. Směny pak potvrdí vedoucí.</p>
    <button class="primary send" ${entries.some(problem)?"disabled":""}>${sendLabel(entries)}</button></form>`;
}
// Redrawing would take the cursor out of the field, so only the values around it change.
function refreshTimes() {
  const fill = (box,values) => {
    for(const input of box.querySelectorAll("input")) if(input!==document.activeElement) input.value=values[input.name];
    for(const time of box.querySelectorAll("[data-usual]")) time.setAttribute("aria-pressed",time.dataset.usual===values.start+"–"+values.end);
  };
  for(const box of view.querySelectorAll(".shared-time")) fill(box,sharedTime);
  for(const row of view.querySelectorAll(".period")) {
    const entry = draft.get(row.dataset.date);
    fill(row,entry);
    const note = row.querySelector("[role=status]");
    note.textContent = entryNote(entry);
    note.className = entryTone(entry);
  }
  view.querySelector(".send").disabled = ordered().some(problem);
}

/* Hodiny */

let hoursMonth = "";
function workerMonthHours(planned) {
  const logged=planned.filter(shift=>shift.actual);
  return hoursSummary({planned:minutesOf(planned), worked:minutesOf(logged.map(shift=>shift.reported||shift.actual)),
    waiting:minutesOf(logged.filter(shift=>!shift.approved).map(shift=>shift.actual)),
    approved:minutesOf(logged.filter(shift=>shift.approved).map(shift=>shift.actual))});
}
const corrected = shift => Boolean(shift.reported && shift.actual && range(shift.reported)!==range(shift.actual));
function workedLine(shift) {
  const rows = [["Plán",shift],...(corrected(shift)?[["Tvůj zápis",shift.reported],["Opravil vedoucí",shift.actual]]:shift.actual?[["Skutečnost",shift.actual]]:[])];
  const time = shift.actual||shift;
  return line({id:"worked-"+shift.id,day:shift.day,title:range(time),text:`${dutyTag(shift.duty)} · ${unbroken(lasts(time))}`,
    side:workerStatus(!shift.actual?"unrecorded":shift.approved?"approved":"recorded"),
    body:`<dl>${rows.map(([name,time])=>`<dt>${name}</dt><dd>${stamp(time)}</dd>`).join("")}</dl>
      ${corrected(shift)?`<p><small>Důvod opravy</small>${escapeText(shift.actualReason||"Vedoucí ho nezapsal.")}</p>`:""}
      ${shift.approved||shift.pending||locked(shift.day)?"":attendanceForm(shift)}`});
}
function workedHours() {
  const shifts = ownShifts();
  const now = pragueTime().day.slice(0,7), first = state.firstDay.slice(0,7);
  const last = [now,first,...shifts.map(s=>s.day.slice(0,7))].sort().at(-1);
  hoursMonth ||= now<first?first:now;
  const inMonth = item => item.day.startsWith(hoursMonth+"-");
  const planned = shifts.filter(inMonth);
  const worked = planned.filter(s=>s.actual||shiftOver(s));
  const outcomes = (state.ownOutcomes||[]).filter(inMonth).sort(compare);
  return `<h1>Hodiny</h1>
    <section class="panel">${monthSwitch(monthsBetween(first,last),hoursMonth,"hours")}${workerMonthHours(planned)}
      ${planned.some(corrected)?'<p class="hint">Odpracováno je podle tvých zápisů, schváleno i s opravami od vedoucího.</p>':""}
      ${locked(hoursMonth)?'<p class="hint">Měsíc je uzavřený, hodiny už se nemění.</p>':""}</section>
    ${section("Odpracované směny",worked.map(workedLine))||'<p class="hint">V tomhle měsíci zatím nemáš odpracovanou směnu.</p>'}
    ${section("Zrušené směny",outcomes.map(outcomeLine))}`;
}

function workerPage() {
  if(tab==="cas" && !draft.size) tab="pridat";
  const page = {smeny:myShifts,pridat:addShifts,cas:chooseTimes,hodiny:workedHours}[tab]();
  return `${tabBar(tab==="cas"?"pridat":tab,missingAttendance().length,"Chybí docházka")}<div class="worker-page view-${tab}">${page}</div>`;
}
