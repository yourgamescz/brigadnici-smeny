/* People */

const isManager = person => person.role==="manager";
const isWorker = person => person.role==="worker";
const memberOf = id => state.members?.find(person=>person.id===id);
// The same everywhere: what the person does on the shift, the name and a mark of the group.
const nameTag = (person,done=[],name=person?.name||"Čeká na jméno") =>
  `<span class="name ${person?.group||"nobody"}">${done.map(dutyIcon).join("")}<span>${escapeText(name)}</span></span>`;
const shiftName = shift => {
  const person=memberOf(shift.worker||shift.absent);
  return nameTag(person,[dutyOf(shift)],person?undefined:"Volná směna");
};
const groupKey = (group,text) => `<span class="group ${group}">${text}</span>`;
// "Jana Nováková" becomes "Jana N.", unless somebody else would look the same.
function shortName(name="Bez jména") {
  const shorten = full => full.trim().replace(/\s+(?:.*\s)?(\S)\S*$/u," $1.");
  return (state.members||[]).filter(person=>person.active && person.name && shorten(person.name)===shorten(name)).length>1 ? name : shorten(name);
}
const archivedWorker = id => state.members?.some(person=>person.id===id && (person.active===false || !isWorker(person)));
const pendingAvailability = () => state.availability.filter(a=>!locked(a.day) && !dayIsClosed(state.capacity,a.day) && !archivedWorker(a.worker));
const inMonth = item => item.day.startsWith(month+"-");
const plannedShifts = () => state.shifts.filter(s=>s.status==="confirmed" && inMonth(s)).sort(compare);
const monthShifts = item => plural(state.shifts.filter(s=>s.worker===item.worker && s.status==="confirmed" && s.day.startsWith(item.day.slice(0,8))).length,"směna","směny","směn")+" za měsíc";
const planMonths = () => monthsBetween(state.firstDay.slice(0,7),state.lastDay);
const pageHead = (title,extra="") => `<header class="page-head"><h1>${title}</h1>${extra}</header>`;
const seeDay = shift => `<button type="button" class="plain" data-day="${shift.day}" data-gap="${shift.id}">${icon("calendar")}Otevřít den v kalendáři</button>`;
const requestTime = seconds => new Date(seconds*1000).toLocaleString("cs-CZ",{timeZone:"Europe/Prague",dateStyle:"medium",timeStyle:"short"});

/* How many people a day has and needs */

function coverage(day,list) {
  const capacity=state.capacity;
  const weekday=(new Date(day+"T12:00:00").getDay()+6)%7;
  const override=capacity?.days[day];
  const pair=override||capacity?.past?.[day]||state.closed?.[day.slice(0,7)]?.week?.[weekday]||capacity?.week[weekday]||[0,0];
  const closedDay=dayIsClosed(capacity,day);
  const goal=closedDay?0:pair[0]+pair[1];
  const assigned=list.filter(s=>s.day===day && s.status==="confirmed");
  // Everybody takes one place, no matter what they do and how many shifts they have.
  const people=new Set(assigned.map(s=>s.worker));
  const count=people.size;
  const groups={girls:0,boys:0};
  for(const id of people) groups[memberOf(id)?.group==="girls"?"girls":"boys"]++;
  const imbalance=!closedDay&&count>=goal&&goal>0
    ?shortageText(pair[0]-groups.girls,pair[1]-groups.boys):"";
  const status=closedDay?"closed":count>goal?"over":!goal?"closed":!count?"empty":count<goal?"partial":"full";
  const caption={over:"Nad kapacitou o "+(count-goal),closed:closedDay?"Zavřeno":"Bez plánu",empty:"Chybí "+goal,partial:"Chybí "+(goal-count),full:"Obsazeno"}[status];
  return {pair,count,goal,status,caption,imbalance,closedDay,groups,custom:Boolean(override)};
}
function overLimit(shift) {
  const before = coverage(shift.day,state.shifts);
  const after = coverage(shift.day,[...state.shifts,{...shift,status:"confirmed"}]);
  return after.count > before.count && after.count > after.goal;
}
// First by what they do, then in the order they come.
const byDuty = (a,b) => dutyRank(dutyOf(a))-dutyRank(dutyOf(b)) || compare(a,b);
// Who takes part in a day and everything they do there.
function dayWorkers(list) {
  const people=new Map();
  for(const shift of list.filter(s=>s.status==="confirmed" && s.worker).sort(byDuty)) people.set(shift.worker,new Set([...people.get(shift.worker)||[],dutyOf(shift)]));
  return [...people].map(([id,done])=>[id,[...done]]);
}
const dayPeople = list => dayWorkers(list).map(([id,done])=>nameTag(memberOf(id),done,shortName(memberOf(id)?.name))).join("");
// One day in the calendar and in the week ahead. A phone has room only for the numbers.
function dayCell(day,names=true) {
  const today=pragueTime().day, past=day<today;
  const special=calendarDay(day);
  const list=state.shifts.filter(onDay(day)), c=coverage(day,list);
  const missing=past?0:Math.max(0,c.goal-c.count);
  // Only those who can still be confirmed, the same people as in the detail of the day.
  const eligible=new Set(list.flatMap(s=>state.replacements?.[s.id]||[]));
  const waiting=pendingAvailability().filter(onDay(day)).length+(state.offerRequests||[]).filter(r=>eligible.has(r.id)).length;
  const leaving=(state.requests||[]).filter(r=>r.day===day&&r.status==="pending"&&!archivedWorker(r.worker)).length;
  const open=list.filter(s=>s.status==="open").length;
  const lacking=!past&&c.imbalance?["girls","boys"].map((group,index)=>[group,c.pair[index]-c.groups[group]]).filter(([,size])=>size>0):[];
  // Each has a colour, an icon, a short form for a phone and the whole text.
  const flags=[
    [missing,"warn","","","Chybí "+missing],
    [lacking.length,"warn","",lacking.map(([group,size])=>groupKey(group,"−"+size)).join(" "),"Chybí "+c.imbalance],
    [leaving,"warn","alert",leaving,plural(leaving,"žádost o zrušení","žádosti o zrušení","žádostí o zrušení")],
    [open,"warn","plus",open,plural(open,"volná směna","volné směny","volných směn")],
    [waiting,"wait","person",waiting,plural(waiting,"zájemce","zájemci","zájemců")]
  ].filter(([on])=>on);
  const empty=!c.goal&&!c.count;
  return `<button type="button" class="day ${past?"past":""} ${empty?"off":""} ${day===today?"today":""}" data-day="${day}" aria-pressed="${tab==="kalendar"&&day===selectedDay}"
    aria-label="${[dateLabel(day),special?.label,...day===today?["dnes"]:[],c.closedDay?"zavřeno pro nové směny":"",empty?c.closedDay?"":c.caption:c.count+" z "+c.goal+" míst",...flags.map(flag=>flag[4])].filter(Boolean).join(", ")}">
    <span class="day-top">${calendarDate(Number(day.slice(8)),special,c.closedDay)}${empty?`<span class="capacity wide">${c.closedDay?"zavřeno":"bez plánu"}</span>`:
      `<span class="capacity ${missing?"warn":""}">${c.count}/${c.goal}</span>`}</span>
    ${empty?"":places(c.count,c.goal)}
    ${flags.map(([,tone,sign,short,text])=>`<span class="flag ${tone} ${short?"":"wide"}">${sign?icon(sign):""}<span class="short">${short}</span><span class="wide">${text}</span></span>`).join("")}
    ${names?`<span class="day-people wide">${dayPeople(list)}</span>`:""}</button>`;
}
// What stands around a name.
const peopleLegend = (style="") => [...Object.keys(duties).map(dutyTag),groupKey("girls","Holky"),groupKey("boys","Kluci")]
  .map(item=>`<span class="${style}">${item}</span>`).join("");
const calendarLegend = () => `<div class="legend">${calendarDayLegend}${closedDayLegend()}<span>${places(2,3)}obsazená a volná místa</span><span>${places(1,0)}nad plán</span>${peopleLegend("wide")}</div>`;

/* Things to decide, the same in the overview and in the calendar */

function offerCandidates(shift) {
  const records = new Map([...state.availability,...(state.offerRequests||[])].map(item => [item.id,item]));
  return (state.replacements?.[shift?.id]||[]).map(id => records.get(id)).filter(Boolean);
}
function coverPanel(shift) {
  const eligible = offerCandidates(shift);
  return `<h4>${shift.absent?"Náhrada na celou směnu":"Zájemci o volnou směnu"}${count(eligible.length)}</h4>
    ${eligible.map(candidate=>`<div class="line"><div class="line-main"><span class="line-text"><strong>${nameTag(memberOf(candidate.worker))}</strong>
      <small>${range(candidate)} · ${monthShifts(candidate)}</small></span>
      <button type="button" class="primary" data-cover="${shift.id}" data-slot="${candidate.id}">${shift.absent?"Potvrdit náhradu":"Potvrdit směnu"}</button></div></div>`).join("")||'<p class="hint">Na celý čas zatím nikdo není.</p>'}`;
}
function leadTime(r) {
  const format=new Intl.DateTimeFormat("en-GB",{timeZone:"Europe/Prague",hourCycle:"h23",hour:"2-digit",minute:"2-digit"});
  const [h,m]=format.format(new Date(r.day+"T12:00:00Z")).split(":").map(Number);
  const start=Date.parse(r.day+"T12:00:00Z")+(r.start-h*60-m)*60000;
  const delta=Math.round((start-r.requested*1000)/60000);
  const n=Math.abs(delta);
  return Math.floor(n/60)+" h "+n%60+" min "+(delta>=0?"před začátkem":"po začátku");
}
function cancellation(s) {
  const r=state.requests.find(x=>x.id===s.pending);
  return `<p><small>Důvod</small>${escapeText(r.reason)}</p>
    <p class="hint">Žádost přišla ${requestTime(r.requested)}, ${leadTime(r)}.</p>
    <div class="actions">${dayIsClosed(state.capacity,s.day)?"":button("grantCancellation",s.id,"Schválit zrušení","primary")}
    ${button("cancelWithoutReplacement",s.id,"Schválit bez náhrady")}
    ${button("denyCancellation",s.id,"Zamítnout")}</div>`;
}
const canMarkNoShow = shift => shift.status==="confirmed"&&!shift.actual&&!shift.pending&&shiftOver(shift);
function difference(s) {
  const delta=s.actual.end-s.actual.start-(s.end-s.start);
  return delta ? (delta>0?"+":"−")+Math.abs(delta)+" min" : s.actual.start!==s.start?"Posun času · 0 min":"Podle plánu";
}
function attendance(s) {
  if(!s.actual) return "";
  const corrected=s.reported && range(s.reported)!==range(s.actual);
  return `<dl><dt>Plán</dt><dd>${stamp(s)}</dd><dt>Skutečnost</dt><dd>${stamp(s.actual)}</dd>
    <dt>Rozdíl</dt><dd ${range(s.actual)!==range(s)?'class="warn"':""}>${difference(s)}</dd>
    ${corrected?`<dt>Původní zápis</dt><dd>${stamp(s.reported)}</dd>`:""}</dl>
    ${s.actualReason?`<p><small>Důvod opravy</small>${escapeText(s.actualReason)}</p>`:""}
    ${s.approved?button("reopenHours",s.id,icon("lock")+"Odemknout docházku"):button("approveHours",s.id,icon("check")+"Schválit "+lasts(s.actual),"primary")}`;
}
const attendanceEditor = s => `${timeForm("actual","Uložit docházku",s)}${s.actual?button("clearActual",s.id,icon("remove")+"Odebrat hodiny","plain"):""}
  ${canMarkNoShow(s)?button("noShow",s.id,icon("cross")+"Označit jako Nedorazil","plain"):""}`;

/* Requests for shifts. What the manager changes waits in "edits" until it is confirmed. */

const edits = new Map();
function reviewRows() {
  const pending=pendingAvailability().sort(compare);
  for(const a of pending) {
    if(!edits.has(a.id)) edits.set(a.id,{id:a.id,start:clock(a.start),end:clock(a.end),selected:true});
  }
  return pending.map(a=>({a,e:edits.get(a.id)}));
}
// New requests must not appear among those which are just being confirmed.
const reviewing = () => !workerView && tab==="prehled" && Boolean(state?.availability) && pendingAvailability().some(a=>opened.get("review-"+a.worker));
function approvalError(a,e) {
  if(!e.selected) return "";
  if(!e.start || !e.end || e.start>=e.end) return "Doplň platný začátek a konec.";
  if(e.start<clock(a.start)||e.end>clock(a.end)) return "Čas musí být v rozsahu dostupnosti.";
  if(state.shifts.some(s=>s.worker===a.worker && s.status==="confirmed" && s.day===a.day && clock(s.start)<e.end && clock(s.end)>e.start))
    return "Čas se překrývá s jinou směnou.";
  return "";
}
function approvalSummary(rows) {
  const selected=rows.filter(({e})=>e.selected);
  const invalid=!selected.length || selected.length>365 || selected.some(({a,e})=>approvalError(a,e));
  const minutes=t=>Number(t.slice(0,2))*60+Number(t.slice(3));
  const duration=invalid?"": " · "+hours(selected.reduce((n,{e})=>n+minutes(e.end)-minutes(e.start),0));
  const label=selected.length===rows.length?"Potvrdit všechny směny":"Potvrdit vybrané směny";
  return {invalid,label:label+" ("+selected.length+")"+duration};
}
// What the day will look like once the request is confirmed.
function dayProjection(slot,edit) {
  const before=coverage(slot.day,state.shifts);
  const included=edit.selected&&!approvalError(slot,edit);
  const added=included?{worker:slot.worker,day:slot.day,status:"confirmed",duty:edit.duty??"packing"}:null;
  const shifts=added?[...state.shifts,added]:state.shifts;
  const after=coverage(slot.day,shifts);
  const people=duty=>new Set(shifts.filter(s=>s.day===slot.day&&s.status==="confirmed"&&dutyOf(s)===duty).map(s=>s.worker)).size;
  return `<span class="${after.status==="full"?"ok":after.status==="over"?"warn":""}">Obsazeno ${before.count}/${before.goal} → ${after.count}/${after.goal}</span>
    <small>${Object.keys(duties).filter(people).map(duty=>duties[duty]+" "+people(duty)).join(" · ")}</small>`;
}
function reviewForm(worker,items) {
  const summary=approvalSummary(items);
  return `<form data-action="approve" data-worker="${escapeText(worker)}" novalidate>
    ${items.length>1?fold("bulk-"+worker,"pencil","Stejný čas a činnost pro vybrané dny",`<div class="fields three">
      <label>Od<input type="time" data-bulk="start"></label><label>Do<input type="time" data-bulk="end"></label>
      <label>Činnost<select data-bulk="duty">${dutyOptions()}</select></label>
      <button type="button" data-apply-approval>Použít pro vybrané</button></div>`):""}
    ${items.map(({a,e})=>`<div class="approval" data-slot="${a.id}">
      <div class="choose">
        <input id="choose-${a.id}" type="checkbox" name="selected" ${e.selected?"checked":""}>
        <button type="button" class="reject-request" data-action="rejectAvailability" data-id="${a.id}" aria-label="Zamítnout žádost: ${dateLabel(a.day)}" title="Zamítnout žádost">${icon("cross")}</button>
        <label for="choose-${a.id}">${dateLabel(a.day)}<small>Může ${range(a)}</small></label>
      </div>
      <div class="projection" aria-live="polite">${dayProjection(a,e)}</div>
      <div class="fields three">${["start","end"].map(k=>`<label>${k==="start"?"Od":"Do"}<input name="${k}" type="time" value="${escapeText(e[k])}" min="${clock(a.start)}" max="${clock(a.end)}" required ${e.selected?"":"disabled"}></label>`).join("")}${dutyField(e.duty)}</div>
      <small role="status">${approvalError(a,e)}</small></div>`).join("")}
    <button class="primary send" ${summary.invalid?"disabled":""}>${summary.label}</button>
    ${items.length>1?button("rejectAvailabilityBatch",escapeText(worker),icon("cross")+`Zamítnout všechny zbývající (${items.length})`,"danger reject-batch"):""}</form>`;
}

/* Přehled */

const registrationLine = r => line({title:nameTag(r),text:escapeText(r.email||"Bez zápisu do seznamu"),
  side:`<span class="actions">${button("approveRegistration",r.id,icon("check")+"Schválit")} ${button("rejectRegistration",r.id,icon("cross")+"Zamítnout","plain")}</span>`,style:"wrap"});
// Everything that waits for the manager, in the order it should be dealt with.
function queues() {
  const running=state.shifts.filter(s=>s.status==="confirmed" && !locked(s.day)).sort(compare);
  const reviews=new Map();
  for(const row of reviewRows()) reviews.set(row.a.worker,[...reviews.get(row.a.worker)||[],row]);
  return {
    leaving:(state.requests||[]).filter(r=>r.status==="pending").sort((a,b)=>Number(Boolean(b.urgent))-Number(Boolean(a.urgent))||compare(a,b)),
    gaps:state.shifts.filter(s=>s.status==="open" && !locked(s.day) && (s.absent || state.replacements?.[s.id]?.length)).sort(compare),
    reviews:[...reviews].sort(([a],[b])=>(memberOf(a)?.name||"").localeCompare(memberOf(b)?.name||"","cs")),
    registrations:state.registrations||[],
    unrecorded:running.filter(canMarkNoShow),
    recorded:running.filter(s=>s.actual && !s.approved)
  };
}
const queueSize = q => q.leaving.length+q.gaps.length+q.reviews.reduce((sum,[,items])=>sum+items.length,0)+q.registrations.length+q.unrecorded.length+q.recorded.length;
function leavingLine(r) {
  const shift=state.shifts.find(s=>s.id===r.shift);
  return line({id:"leaving-"+r.id,day:r.day,title:shiftName(shift),text:`${range(r)} · ${duties[dutyOf(shift)]}`,
    side:r.urgent?status("warn","alert","Urgentní"):"",open:Boolean(r.urgent),body:cancellation(shift)+seeDay(shift)});
}
function interest(shift) {
  const eligible=state.replacements?.[shift.id]?.length||0;
  return `<span class="${eligible?"ok":"warn"}">${eligible?plural(eligible,"zájemce","zájemci","zájemců"):"nikdo"}</span>`;
}
function gapLine(shift) {
  return line({id:"gap-"+shift.id,day:shift.day,title:shiftName(shift),text:`${shift.absent?"Nemůže přijít · ":""}${unbroken(range(shift))} · ${duties[dutyOf(shift)]}`,
    side:interest(shift),
    body:`${coverPanel(shift)}<div class="actions">${seeDay(shift)}${button("remove",shift.id,icon("remove")+"Zrušit volnou směnu","plain")}</div>`});
}
const reviewLine = ([worker,items]) => line({id:"review-"+worker,title:nameTag(memberOf(worker)),
  text:`${plural(items.length,"termín","termíny","termínů")} · ${total(items.map(({a})=>a))}`,
  side:`<span class="quiet">od ${shortDate(items[0].a.day)}</span>`,body:reviewForm(worker,items)});
const unrecordedLine = shift => line({id:"unrecorded-"+shift.id,day:shift.day,title:shiftName(shift),text:stamp(shift),
  body:attendanceEditor(shift)+seeDay(shift)});
// The hours can be approved straight away, the details are one tap further. Only a difference from the plan is written.
const recordedLine = shift => `<div class="quick">${line({id:"recorded-"+shift.id,day:shift.day,title:shiftName(shift),
  text:range(shift.actual)+(range(shift.actual)===range(shift)?"":` <span class="unbroken warn">${difference(shift)}</span>`),
  body:`${attendance(shift)}${fold("edit-hours-"+shift.id,"pencil","Upravit docházku",attendanceEditor(shift))}${seeDay(shift)}`})}
  <button type="button" data-action="approveHours" data-id="${shift.id}" aria-label="Schválit ${lasts(shift.actual)}">${icon("check")}<span class="wide">Schválit&nbsp;</span>${lasts(shift.actual)}</button></div>`;
function weekAhead() {
  const {day}=pragueTime(), start=day<state.firstDay?state.firstDay:day;
  const days=Array.from({length:7},(_,offset)=>addDays(start,offset)).filter(day=>!(day>state.lastDay));
  if(!days.length) return "";
  return `<section class="panel"><h2>Příštích 7 dní</h2><div class="calendar week">
    ${days.map(value=>`<span>${value===day?"dnes":weekday(value)}</span>`).join("")}${days.map(value=>dayCell(value)).join("")}</div>
    <div class="legend">${peopleLegend()}</div></section>`;
}
function overviewPage() {
  const q=queues(), warning=icon("alert");
  const reviews=q.reviews.reduce((sum,[,items])=>sum+items.length,0);
  const waiting=queueSize(q);
  return `${pageHead("Přehled",`<span class="quiet">${dateLabel(pragueTime().day)}</span>`)}
    ${weekAhead()}
    ${waiting?duo([
      section(warning+"Žádosti o zrušení",q.leaving.map(leavingLine),{style:"urgent",waiting:true}),
      section(warning+"Volné směny a náhrady",q.gaps.map(gapLine),{style:"urgent",waiting:true}),
      reviews?`<section class="panel"><h2>Směny k potvrzení${todo(reviews)}<span class="count">od ${plural(q.reviews.length,"člověka","lidí","lidí")}</span></h2>${shorter("reviews",q.reviews.map(reviewLine),8)}</section>`:"",
      section("Žádosti o registraci",q.registrations.map(registrationLine),{waiting:true})
    ],[
      section("Docházka ke schválení",q.recorded.map(recordedLine),{key:"recorded",waiting:true}),
      section("Chybí docházka",q.unrecorded.map(unrecordedLine),{key:"unrecorded",waiting:true})
    ]):emptyState("Všechno je vyřízené","Až někdo požádá o směnu nebo zapíše docházku, objeví se to tady.")}`;
}

/* Kalendář */

const capacityFields = (label,pair) => `<div class="cap-fields"><strong>${label}</strong>
  ${pair.map((v,i)=>`<input type="number" inputmode="numeric" name="${i?"boys":"girls"}" aria-label="${label} · ${i?"Kluci":"Holky"}" min="0" max="999" step="1" value="${v}" required>`).join("")}
  <output>${pair[0]+pair[1]}</output></div>`;
const capHeader='<div class="cap-fields cap-head"><span></span><span>Holky</span><span>Kluci</span><span>Celkem</span></div>';
function weekPanel() {
  if(!state.capacity||onlyLooks()) return "";
  return `<details class="panel" ${keep("week-capacity")}><summary>Kapacita na týden</summary>
    <p class="hint">Změna platí ode dneška. Proběhlé dny, uzavřené měsíce a dny s vlastní kapacitou zůstanou, jak jsou. Počítá se každý člověk jednou, ať dělá cokoli.</p>
    <form data-action="weekCapacity" class="narrow-form">${capHeader}${state.capacity.week.map((pair,i)=>capacityFields(weekdays[i],pair)).join("")}
    <button class="primary">Uložit týdenní kapacitu</button></form></details>`;
}
function dayFacts(c) {
  const group=(key,label,index)=>{
    const plan=c.closedDay?0:c.pair[index];
    return c.groups[key]||plan?groupKey(key,`${label} ${c.groups[key]}/${plan}`):"";
  };
  return `<div class="split"><span>${icon("people")}Obsazeno <strong>${c.count}/${c.goal}</strong></span><span class="${{full:"ok",closed:"quiet"}[c.status]||"warn"}">${c.closedDay?"Zavřeno pro nové směny":c.caption}</span></div>
    ${c.goal||c.count?places(c.count,c.goal):""}
    <p class="facts">${group("girls","Holky",0)}${group("boys","Kluci",1)}</p>
    <p class="facts">${dutyCounts(dayWorkers(state.shifts.filter(onDay(selectedDay))).map(([,done])=>done))}</p>
    ${c.imbalance?`<p class="warn">${icon("alert")}Obsazeno, ale chybí ${c.imbalance}</p>`:""}`;
}
const activeWorkers = () => (state.members||[]).filter(person=>person.active&&isWorker(person))
  .sort((a,b)=>(a.name||a.email).localeCompare(b.name||b.email,"cs"));
const personOption = person => `<option value="${person.id}">${escapeText(person.name||person.email)}</option>`;
// A free shift is offered to everybody. With a person chosen it is valid at once, on a day which is over even with the hours.
function newShiftForm() {
  const over=selectedDay<pragueTime().day, people=activeWorkers();
  if(over&&!people.length) return '<p class="hint">Zatím tu není žádný brigádník, kterému by šla směna zapsat.</p>';
  return `<form class="fields three" data-action="shift">
    <label class="whole">${over?"Kdo přišel":"Kdo přijde"}<select name="worker" ${over?"required":""}><option value="">${over?"Vyber brigádníka":"Zatím nikdo, nabídnout jako volnou"}</option>
      ${people.map(personOption).join("")}</select></label>
    <label>Od<input type="time" name="start" value="08:00" required></label><label>Do<input type="time" name="end" value="13:00" required></label>${dutyField()}
    <button class="primary">Přidat směnu</button></form>
    <p class="hint">${over?"Směna se zapíše i s docházkou. Pak ji ještě schval."
      :"Volnou směnu uvidí brigádníci bez činnosti a přijde jim o ní e-mail. Když vybereš člověka, směna platí hned a dáme mu vědět."}</p>`;
}
function daySettings(c) {
  if(locked()||onlyLooks()) return "";
  return `<h3>Nastavení dne</h3>
    ${c.closedDay?"":fold("open-"+selectedDay,"plus","Přidat směnu",newShiftForm())}
    ${c.closedDay?"":fold("capacity-"+selectedDay,"people",`Kapacita dne${c.custom?" · upravená":""}`,`<form data-action="dayCapacity">${capHeader}${capacityFields("Tento den",c.pair)}
      <div class="actions"><button class="primary">Uložit jen pro tento den</button>${c.custom?button("resetCapacity","","Vrátit týdenní plán"):""}</div></form>`)}
    ${button("toggleDayClosed","",icon("lock")+(c.closedDay?"Otevřít den pro nové směny":"Zavřít den pro nové směny"),"fold-action")}`;
}
function dayApplicants() {
  const applicants=pendingAvailability().filter(onDay(selectedDay)).sort(compare);
  return applicants.length?`<h3>Zájemci o směnu${count(applicants.length)}</h3>
    ${applicants.map(a=>line({id:"apply-"+a.id,title:nameTag(memberOf(a.worker)),text:`${range(a)} · ${monthShifts(a)}`,
      side:'<span class="ok">Potvrdit</span>',body:timeForm("shift","Potvrdit směnu",a)})).join("")}`:"";
}
// A shift which is simply confirmed needs no comment.
function shiftNote(shift) {
  if(onlyLooks()) return "";
  if(shift.pending) return status("warn","alert","Žádost o zrušení");
  if(shift.status==="open") return interest(shift);
  if(shift.approved) return status("ok","check","Schváleno");
  if(shift.actual) return status("wait","waiting","Ke schválení");
  return shiftOver(shift)?status("warn","alert","Chybí docházka"):"";
}
function shiftEditor(shift) {
  if(shift.pending) return cancellation(shift);
  const open=shift.status==="open", {id}=shift;
  const history=[...shift.confirmedAt?[`Potvrzeno · ${requestTime(shift.confirmedAt)}`]:[],
    ...(shift.changes||[]).map(c=>`${requestTime(c.at)} · ${dateLabel(c.before.day)} ${range(c.before)} → ${dateLabel(c.after.day)} ${range(c.after)}`)];
  const record=open||shift.approved?"":fold("hours-"+id,"clock",shift.actual?"Upravit docházku":"Zapsat docházku",attendanceEditor(shift),canMarkNoShow(shift));
  // Attendance is the main thing once the shift starts, until then it would only be in the way.
  const started=shift.actual||shiftStarted(shift);
  return `${shift.note?`<p><small>Poznámka</small>${escapeText(shift.note)}</p>`:""}
    ${shift.denied?"<p>Žádost o zrušení byla zamítnuta. Směna platí.</p>":""}
    ${open?coverPanel(shift):attendance(shift)}
    ${started?record:""}
    ${fold("duty-"+id,dutyOf(shift),"Změnit činnost",`<form class="fields" data-action="setDuty" data-id="${id}">${dutyField(shift.duty)}<button>Uložit činnost</button></form>`)}
    ${open||shift.actual?"":fold("move-"+id,"calendar","Změnit termín",`<form class="fields" data-action="reschedule" data-id="${id}">
      <label class="whole">Nový den<input name="day" type="date" min="${state.firstDay}" max="${state.lastDay}" value="${shift.day}" required></label>
      <label>Od<input name="start" type="time" value="${clock(shift.start)}" required></label>
      <label>Do<input name="end" type="time" value="${clock(shift.end)}" required></label>
      <button>Změnit termín</button></form>`)}
    ${open||shift.actual?"":fold("cancel-"+id,"cross","Zrušit směnu",`<form class="fields" data-action="cancelShift" data-id="${id}">
      <label class="whole">Důvod zrušení<input name="reason" required maxlength="250" placeholder="Např. málo práce na balení"></label>
      <button class="danger">Zrušit směnu</button></form>`)}
    ${started?"":record}
    ${open?button("remove",id,icon("remove")+"Zrušit volnou směnu","plain"):""}
    ${history.length?fold("history-"+id,"history","Historie směny",history.map(text=>`<p>${text}</p>`).join("")):""}`;
}
function managerShiftRow(shift) {
  return `<article id="shift-${shift.id}">${line({id:"shift-"+shift.id,title:shiftName(shift),
    text:(shift.absent?"Nemůže přijít · ":"")+unbroken(stamp(shift.actual||shift)),side:shiftNote(shift),body:onlyLooks()||locked(shift.day)?"":shiftEditor(shift)})}</article>`;
}
// Only the people who ask for a shift need a heading to tell them from the confirmed ones.
function dayShifts(shifts,applicants) {
  const records=shifts.filter(onDay(selectedDay)).sort(byDuty);
  const past=(state.outcomes||[]).filter(onDay(selectedDay));
  return (applicants&&records.length?`<h3>Směny${count(records.length)}</h3>`:"")+records.map(managerShiftRow).join("")+(past.length?fold("ended-"+selectedDay,"cross",`Ukončené směny (${past.length})`,past.map(row=>line({title:nameTag(memberOf(row.worker),[dutyOf(row)]),
    text:`${range(row)} · ${row.kind==="noShow"?"Nedorazil":"Zrušil vedoucí"}${row.reason?" · "+escapeText(row.reason):""}`,
    side:row.reason?button("resendCancellation",row.id,icon("mail")+"Znovu poslat e-mail","plain"):"",style:"wrap"})).join("")):"");
}
function calendarPage() {
  const today=pragueTime().day, {offset,days}=monthDays(month), c=coverage(selectedDay,state.shifts), applicants=locked()?"":dayApplicants();
  const planned=today>=state.firstDay&&today<=state.lastDay;
  const workweek=days.every((day,index)=>{
    if((offset+index)%7<5) return true;
    const {goal,count}=coverage(day,state.shifts);
    return !goal&&!count;
  });
  // In the running month the weeks which are over show only numbers, so that this week is on the first screen.
  const monday=addDays(today,-(new Date(today+"T12:00:00").getDay()+6)%7);
  const names=day=>month!==today.slice(0,7) || day>=monday;
  return `${pageHead("Kalendář",`<div class="actions">${planned&&month!==today.slice(0,7)?`<button type="button" data-day="${today}">Dnes</button>`:""}${monthSwitch(planMonths(),month,"month")}</div>`)}
    <div class="manager-layout"><section class="panel manager-calendar"><div class="calendar ${workweek?"workweek":""}">${dayNames}${"<span></span>".repeat(offset)}${days.map(day=>dayCell(day,names(day))).join("")}</div>${calendarLegend()}</section>
    <section class="panel manager-detail"><h2 tabindex="-1">${dateLabel(selectedDay)}${selectedDay===today?'<span class="count ok">dnes</span>':""}</h2>
      ${calendarDayNote(selectedDay)}
      ${locked()?`<p>${icon("lock")}Měsíc je uzavřený.</p>`:""}${dayFacts(c)}
      ${applicants}${dayShifts(state.shifts,applicants)}${daySettings(c)}</section></div>
    ${weekPanel()}`;
}

/* Hodiny */

const crowns = amount => new Intl.NumberFormat("cs-CZ",{style:"currency",currency:"CZK",minimumFractionDigits:0,maximumFractionDigits:2}).format(amount);
function internalCounters(person) {
  let yearly=0, monthly=0, amount=0, missingRate=false;
  const worked=[...state.shifts.filter(shift=>shift.worker===person.id&&shift.status==="confirmed"&&shift.actual)
    .map(({day,actual})=>({day,minutes:actual.end-actual.start})),...extrasIn(shownYear(),person.id)];
  for(const {day,minutes} of worked){
    if(day.startsWith(shownYear()+"-"))yearly+=minutes;
    if(inMonth({day})){
      monthly+=minutes;
      const rate=person.rateHistory?.length?person.rateHistory.filter(entry=>entry.from<=day).at(-1)?.rate:person.hourlyRate;
      if(rate)amount+=minutes*rate/60;
      else missingRate=true;
    }
  }
  const estimate=missingRate||(!monthly&&!person.hourlyRate)?null:Math.round(amount*100)/100;
  const yearAlert=yearly>300*60, monthAlert=estimate===null?monthly>73*60:estimate>12499;
  return {yearly,monthly,estimate,yearAlert,monthAlert,yearNear:yearly>=270*60,monthNear:estimate===null?monthly>=66*60:estimate>=11250};
}
// How much of the yearly and monthly limit is used, with a bar in the same colours everywhere.
function limits(person) {
  const c=internalCounters(person);
  const show=(text,value,limit,near,over)=>`<span class="${over?"bad":near?"warn":""}">${text}${over?" · Překročeno":near?" · Blíží se hranice":""}</span>
    ${share(limit,[[Math.min(value,limit),over?"bad":near?"warn":"on"]])}`;
  return {
    warning:c.yearAlert||c.monthAlert?"bad":c.yearNear||c.monthNear?"warn":"",
    year:show(hours(c.yearly)+" / 300 h",c.yearly,300*60,c.yearNear,c.yearAlert),
    month:c.estimate===null?show(hours(c.monthly)+" / cca 73 h · bez sazby",c.monthly,73*60,c.monthNear,c.monthAlert)
      :show(crowns(c.estimate)+" / 12 499 Kč",c.estimate,12499,c.monthNear,c.monthAlert)
  };
}
function shiftOutcomeCounts(person,period=shownYear()) {
  const inPeriod=row=>row.worker===person.id&&row.day.startsWith(period+"-");
  const outcomes=(state.outcomes||[]).filter(inPeriod);
  return {own:(state.requests||[]).filter(row=>inPeriod(row)&&row.status==="approved").length,
    manager:outcomes.filter(row=>row.kind==="managerCanceled").length, noShow:outcomes.filter(row=>row.kind==="noShow").length};
}
function managerHours(shifts,extra) {
  const logged=shifts.filter(s=>s.actual), time=list=>minutesOf(list.map(s=>s.actual));
  return hoursSummary({planned:minutesOf(shifts),worked:time(logged)+extra,waiting:time(logged.filter(s=>!s.approved)),approved:time(logged.filter(s=>s.approved))+extra});
}
function rankedPeople(shifts,people) {
  const counts=new Map();
  for(const shift of shifts)counts.set(shift.worker,(counts.get(shift.worker)||0)+1);
  return people.map(person=>({person,amount:counts.get(person.id)||0}))
    .sort((a,b)=>b.amount-a.amount||(a.person.name||"").localeCompare(b.person.name||"","cs"));
}
function monthlyPeople(shifts) {
  const ended=[...(state.requests||[]).filter(row=>row.status==="approved"),...(state.outcomes||[])].filter(inMonth);
  const relevant=new Set([...shifts,...ended,...extrasIn(month)].map(row=>row.worker));
  const rows=rankedPeople(shifts,(state.members||[]).filter(person=>person.active&&isWorker(person)||relevant.has(person.id)));
  const cell=(label,value)=>`<td data-label="${label}" ${value?"":'class="none"'}>${value}</td>`;
  return `<section class="panel"><h2>Brigádníci v měsíci</h2>
    ${!rows.length?"<p>Zatím tu nikdo není.</p>":`<div class="table-scroll" tabindex="0" role="region" aria-label="Měsíční přehled brigádníků">
      <table class="people-table"><thead><tr><th scope="col">Brigádník</th><th scope="col">Směny</th><th scope="col">Plán</th><th scope="col">Odpracováno</th><th scope="col">Schváleno</th>
        <th scope="col" class="limit">Rok ${shownYear()}</th><th scope="col" class="limit">Měsíční limit</th><th scope="col">Zrušil sám</th><th scope="col">Zrušil vedoucí</th><th scope="col">Nedorazil</th></tr></thead>
      <tbody>${rows.map(({person,amount})=>{
        const own=shifts.filter(shift=>shift.worker===person.id), logged=own.filter(shift=>shift.actual), extra=extraMinutes(month,person.id);
        const limit=limits(person), outcomes=shiftOutcomeCounts(person,month);
        return `<tr><th scope="row">${nameTag(person)}</th>${cell("Směny",amount)}${cell("Plán",total(own))}${cell("Odpracováno",hours(extra+minutesOf(logged.map(shift=>shift.actual))))}
          ${cell("Schváleno",hours(extra+minutesOf(logged.filter(shift=>shift.approved).map(shift=>shift.actual))))}
          <td class="limit" data-label="Rok ${shownYear()}">${limit.year}</td><td class="limit" data-label="Měsíční limit">${limit.month}</td>
          ${cell("Zrušil sám",outcomes.own)}${cell("Zrušil vedoucí",outcomes.manager)}${cell("Nedorazil",outcomes.noShow)}</tr>`;
      }).join("")}</tbody></table></div>
      <p class="hint">Rok a měsíční limit jsou ze zapsané docházky, částka je interní odhad.</p>`}</section>`;
}
const issueLine = shift => `<button type="button" class="line" data-day="${shift.day}" data-gap="${shift.id}"><span class="line-main">${dateTile(shift.day)}
  <span class="line-text"><strong>${shiftName(shift)}</strong><small>${range(shift)}</small></span>${icon("right")}</span></button>`;
function reportTable(rows) {
  if(!rows.length) return "<p>V tomhle měsíci není ve výkazu nikdo.</p>";
  const cell=minutes=>`<td ${minutes?"":'class="none"'}>${hours(minutes)}</td>`;
  const row=(name,worked,approved)=>`<tr><th scope="row">${escapeText(name)}</th>${cell(worked)}${cell(worked-approved)}${cell(approved)}</tr>`;
  const sum=key=>rows.reduce((n,r)=>n+r[key],0);
  return `<div class="table-scroll"><table class="report"><thead><tr><th>Brigádník</th><th>Odpracováno</th><th>Ke schválení</th><th>Schváleno</th></tr></thead>
    <tbody>${rows.map(r=>row(r.name,r.worked,r.approved)).join("")}</tbody><tfoot>${row("Celkem",sum("worked"),sum("approved"))}</tfoot></table></div>`;
}
// Closing a month in three steps: finish the attendance, download the report, close.
function closingPanel() {
  const report=state.reports?.[month];
  if(!report) return "";
  const {rows,issues}=report, closed=locked(), lastDay=monthDays(month).days.at(-1), early=pragueTime().day<lastDay;
  const kinds=new Map();
  for(const {id,issue} of issues) {
    const shift=state.shifts.find(s=>s.id===id);
    const kind=issue==="Chybí docházka"&&!shiftOver(shift)?"Směna ještě neproběhla":issue;
    kinds.set(kind,[...kinds.get(kind)||[],shift]);
  }
  const log=(state.monthLog||[]).filter(entry=>entry.month===month).reverse();
  const step=(number,done,title,body)=>`<li class="${done?"done":""}"><b>${done?icon("check"):number}</b><div><h3>${title}</h3>${body}</div></li>`;
  return `<section class="panel"><div class="split"><h2>Uzávěrka měsíce</h2>${closed?status("ok","lock","Uzavřeno · revize "+(state.closed[month].version||1)):'<span class="quiet">Otevřeno</span>'}</div>
    <ol class="steps">
    ${step(1,!issues.length&&!early,"Docházka a žádosti",issues.length?`<p>Před uzavřením zbývá vyřešit <strong>${issues.length}</strong></p>
      ${[...kinds].map(([kind,shifts])=>fold("issue-"+month+kind,kind==="Směna ještě neproběhla"?"calendar":kind==="Čeká na schválení"?"waiting":"alert",kind+count(shifts.length),shifts.sort(compare).map(issueLine).join(""))).join("")}`
      :`<p>${early?"Zatím není co řešit.":"Všechno je vyřešené."}</p>`)}
    ${step(2,false,"Výkaz pro účetní",`<p class="hint">${closed?"Konečný":"Zatím předběžný"} výkaz. V Excelu jsou jen jména a schválené hodiny.</p>
      ${button("exportHours","",icon("download")+"Stáhnout Excel pro účetní","primary")}`)}
    ${step(3,closed,"Uzavření měsíce",closed?`<p>Směny, docházka i výkaz jsou zamčené.</p>
      ${fold("reopen-"+month,"lock","Znovu otevřít měsíc",'<form class="fields" data-action="reopenMonth"><label class="whole">Důvod opětovného otevření<input name="reason" maxlength="250" required></label><button>Znovu otevřít měsíc</button></form>')}`
      :`<p class="hint">Směny, dostupnost a docházka se tím uzamknou.${early?` Půjde to od ${shortDate(lastDay)}`:""}</p><button type="button" data-action="closeMonth" ${early||issues.length?"disabled":'class="primary"'}>${icon("lock")}Uzavřít měsíc</button>`)}
    </ol>
    ${fold("report-"+month,"people",`Zobrazit výkaz${count(plural(rows.length,"člověk","lidé","lidí")+" · "+hours(rows.reduce((n,r)=>n+r.approved,0))+" schváleno")}`,reportTable(rows))}
    ${log.length?fold("log-"+month,"history","Historie uzávěrky",log.map(entry=>`<p>${requestTime(entry.at)} · ${entry.action==="closeMonth"?"Uzavřeno":"Otevřeno · "+escapeText(entry.reason)}</p>`).join("")):""}</section>`;
}
// What people did outside of shifts. It counts as approved at once, there is nobody else to check it.
function extrasPanel() {
  const today=pragueTime().day, {days}=monthDays(month), first=days[0]<state.firstDay?state.firstDay:days[0], last=days.at(-1)<today?days.at(-1):today;
  const lines=extrasIn(month).map(e=>line({id:"extra-"+e.id,day:e.day,title:nameTag(memberOf(e.worker)),text:unbroken(hours(e.minutes))+" · "+escapeText(e.reason),
    body:locked()?"":`<p class="hint">Připsáno ${requestTime(e.at)}.</p>${button("removeHours",e.id,icon("remove")+"Odebrat hodiny","plain")}`}));
  const people=activeWorkers(), open=!locked()&&first<=last&&people.length;
  if(!open&&!lines.length) return "";
  return `<section class="panel"><h2>Hodiny mimo směny${lines.length?count(hours(extraMinutes(month))):""}</h2>${shorter("extras-"+month,lines)}
    ${open?fold("add-hours","plus","Připsat hodiny",`<form class="fields" data-action="addHours">
      <label class="whole">Komu<select name="worker" required><option value="">Vyber brigádníka</option>${people.map(personOption).join("")}</select></label>
      <label>Den<input type="date" name="day" min="${first}" max="${last}" value="${last}" required></label>
      <label>Počet hodin<input type="number" inputmode="decimal" name="hours" min="0.25" max="100" step="0.25" required></label>
      <label class="whole">Za co<input name="reason" maxlength="250" placeholder="Např. inventura" required></label>
      <button class="primary">Připsat hodiny</button></form>
      <p class="hint">Rovnou se počítají jako schválené, jdou do výkazu a brigádník je uvidí. Když byl na směně, která chybí v rozpisu, zapiš ji v Kalendáři u toho dne.</p>`):""}</section>`;
}
function hoursPage() {
  const planned=plannedShifts();
  return `${pageHead("Hodiny",monthSwitch(planMonths(),month,"month"))}
    <section class="panel"><h2>Všichni dohromady${count(plural(planned.length,"směna","směny","směn"))}</h2>${managerHours(planned,extraMinutes(month))}</section>
    ${extrasPanel()}
    ${closingPanel()}
    ${monthlyPeople(planned)}`;
}

/* Lidé */

function requestHistory(worker) {
  const rows=(state.requests||[]).filter(r=>r.status!=="pending" && (!worker||r.worker===worker)).reverse();
  return rows.length?fold("requests-"+(worker||"all"),"history",`Historie žádostí o zrušení (${rows.length})`,rows.map(r=>line({id:"request-"+r.id+(worker?"-own":""),day:r.day,
    title:worker?range(r):nameTag(memberOf(r.worker)),text:worker?lasts(r):range(r),side:status(...r.status==="approved"?["ok","check","Schváleno"]:["bad","cross","Zamítnuto"]),
    body:`<p><small>Důvod</small>${escapeText(r.reason)}</p><p class="hint">Žádost ${requestTime(r.requested)}, ${leadTime(r)}. Rozhodnuto ${requestTime(r.decided)}.</p>`})).join("")):"";
}
function roleField(role="worker") {
  return `<label>Role<select name="role">${Object.entries(roleNames).map(([key,label])=>`<option value="${key}" ${key===role?"selected":""}>${label}</option>`).join("")}</select></label>`;
}
function managerForm(person) {
  const self=person.id===state.account;
  return `<form class="fields" data-action="editMember" data-id="${person.id}">
    <label class="whole">E-mail<input type="email" name="email" maxlength="254" autocomplete="off" value="${escapeText(person.email)}" ${self?"readonly":"required"}></label>
    <label class="whole">Jméno<input name="name" maxlength="80" autocomplete="off" value="${escapeText(person.name)}" ${person.name?"required":""}></label>
    ${self?"":roleField(person.role)}<button class="primary">Uložit změny</button></form>
    ${self?'<p class="hint">Svůj e-mail a roli si změnit nemůžeš, musí to udělat jiný vedoucí.</p>':button(person.active?"archive":"restore",person.id,person.active?"Archivovat":"Obnovit z archivu","plain")}`;
}
function memberForm(person) {
  return `<form class="fields" data-action="${person?"editMember":"addMember"}" data-id="${person?.id||""}">
    <label class="whole">E-mail<input type="email" name="email" maxlength="254" autocomplete="off" value="${escapeText(person?.email)}" required></label>
    <label class="whole">Jméno${person?.name?"":" (nepovinné)"}<input name="name" maxlength="80" autocomplete="off" value="${escapeText(person?.name)}" ${person?.name?"required":""}></label>
    ${roleField()}
    <label>Holka, nebo kluk<select name="group">${Object.entries(groupNames).map(([group,label])=>`<option value="${group}" ${(person?.group||"boys")===group?"selected":""}>${label}</option>`).join("")}</select></label>
    <label>Interní sazba (Kč/h)<input type="number" name="hourlyRate" min="0.01" max="100000" step="0.01" value="${escapeText(person?.hourlyRate)}"></label>
    <label>Nová sazba platí od<input type="date" name="rateFrom" min="${state.firstDay}" max="${state.lastDay}"></label>
    <button class="primary">${person?"Uložit změny":"Přidat"}</button></form>`;
}
function invitePanel() {
  return `<section class="panel"><h2>Registrační odkaz</h2>${state.invite?`
    <label>Pošli ho novým brigádníkům<input type="url" id="invite-link" readonly value="${escapeText(location.origin+"/registrace/"+state.invite)}"></label>
    <div class="actions"><button type="button" class="primary" data-action="copyInvite">${icon("link")}Kopírovat odkaz</button>${button("rotateInvite","","Vytvořit nový odkaz","plain")}</div>
    <p class="hint">Každou registraci ještě schvaluješ. Nový odkaz ten starý zneplatní.</p>`
    :`<p class="hint">Vytvoř odkaz a pošli ho novým brigádníkům. Zaregistrují se sami a ty je schválíš.</p>${button("rotateInvite","",icon("link")+"Vytvořit registrační odkaz","primary")}`}
    <a class="fold-action" href="/prihlaseni?pohled=brigadnik&test=1">${icon("tasks")}Vyzkoušet registraci a schválení</a>
    ${fold("add-member","plus","Přidat člověka ručně",`<p class="hint">Pozvánka se neposílá. Člověk se pak přihlásí svým e-mailem.</p>${memberForm()}`)}</section>`;
}
function memberLine(person,shifts) {
  const own=shifts.filter(s=>s.worker===person.id), limit=limits(person), outcomes=shiftOutcomeCounts(person);
  const unused=![...state.shifts,...state.availability,...(state.requests||[]),...(state.outcomes||[]),...(state.extras||[])].some(s=>s.worker===person.id || s.absent===person.id);
  return line({id:"member-"+person.id,title:nameTag(person),text:person.name?`${plural(own.length,"směna","směny","směn")} · ${total(own)}`:escapeText(person.email),
    side:limit.warning?status(limit.warning,"alert","Limit"):"",
    body:`${managerHours(own,extraMinutes(month,person.id))}
      <div class="limits"><div><small>Rok ${shownYear()}</small>${limit.year}</div><div><small>${monthTitle()} · odhad</small>${limit.month}</div></div>
      <dl class="outcomes"><dt>Zrušil brigádník</dt><dd>${outcomes.own}</dd><dt>Zrušil vedoucí</dt><dd>${outcomes.manager}</dd><dt>Nedorazil</dt><dd>${outcomes.noShow}</dd></dl>
      ${own.length?fold("shifts-"+person.id,"calendar",`Směny v měsíci (${own.length})`,own.map(shift=>`<button type="button" class="line" data-day="${shift.day}" data-gap="${shift.id}"><span class="line-main">${dateTile(shift.day)}
        <span class="line-text"><strong>${range(shift)}</strong><small>${dutyTag(shift.duty)} · ${lasts(shift)}</small></span>${shift.actual?`<span class="line-time"><small>Odpracováno</small>${stamp(shift.actual)}</span>`:""}${icon("right")}</span></button>`).join("")):""}
      ${requestHistory(person.id)}
      ${fold("edit-"+person.id,"pencil","Upravit údaje",memberForm(person))}
      <div class="actions">${button(person.active?"archive":"restore",person.id,person.active?"Archivovat":"Obnovit z archivu","plain")}${unused?button("deleteMember",person.id,"Smazat","plain bad"):""}</div>`});
}
function peoplePage() {
  const shifts=plannedShifts(), everyone=state.members||[], people=everyone.filter(isWorker), managers=everyone.filter(person=>!isWorker(person)).sort((a,b)=>isManager(b)-isManager(a));
  const active=rankedPeople(shifts,people.filter(p=>p.active)).map(row=>row.person), archived=people.filter(p=>!p.active);
  return `${pageHead("Lidé",monthSwitch(planMonths(),month,"month"))}
    ${duo([
      section("Žádosti o registraci",(state.registrations||[]).map(registrationLine),{waiting:true}),
      `<section class="panel"><h2>Brigádníci${count(active.length)}</h2>${active.map(p=>memberLine(p,shifts)).join("")||"<p>Zatím tu nikdo není. Pošli novým lidem registrační odkaz.</p>"}
        ${archived.length?fold("archive","remove",`Archiv (${archived.length})`,archived.map(p=>memberLine(p,shifts)).join("")):""}</section>`
    ],[
      invitePanel(),
      `<section class="panel"><h2>Vedoucí a manažeři${count(managers.filter(p=>p.active).length)}</h2>
        ${managers.map(p=>line({id:"manager-"+p.id,title:escapeText(p.name||p.email),text:p.name?escapeText(p.email):"",side:p.id===state.account?'<span class="ok">ty</span>':`<span class="quiet">${p.active?roleNames[p.role]:"v archivu"}</span>`,body:managerForm(p)})).join("")}
        <p class="hint">Vedoucí mění rozpis, vidí e-maily a sazby a chodí mu upozornění. Manažer vidí jen kalendář a nic v něm nezmění. Oba přidáš ručně s jejich rolí.</p></section>`,
      (state.requests||[]).some(r=>r.status!=="pending")?`<section class="panel">${requestHistory()}</section>`:""
    ],"wide-left")}`;
}

function managerPage() {
  if(onlyLooks()) return `<div class="view-kalendar">${calendarPage()}</div>`;
  const page={prehled:overviewPage,kalendar:calendarPage,hodiny:hoursPage,lide:peoplePage,profil:profilePage}[tab]();
  return `${tabBar(tab,queueSize(queues()),"Čeká na vyřízení")}<div class="view-${tab}">${page}</div>`;
}
