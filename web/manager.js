function monthPanel() {
  const report=state.reports?.[month];
  if(!report) return "";
  const {rows,issues,preview}=report;
  const closed=locked();
  const log=state.monthLog.filter(x=>x.month===month).slice().reverse();
  const approved=rows.reduce((n,r)=>n+r.approved,0);
  const worked=rows.reduce((n,r)=>n+r.worked,0);
  const row=r=>`<tr><th scope="row">${escapeText(r.name)}</th><td>${hours(r.worked)}</td><td>${hours(r.worked-r.approved)}</td><td>${hours(r.approved)}</td></tr>`;
  return `<details class="panel team monthly" ${reportOpen?"open":""}>
    <summary>Výkaz a uzávěrka · ${hours(approved)} ${closed?"· 🔒 Uzavřeno · revize "+(state.closed[month].version||1):""}</summary>
    <div class="row"><strong>${closed?"Uzavřený":"Předběžný"} výkaz · ${escapeText(monthLabel(month))}</strong>
      <button class="primary" data-action="exportHours">Stáhnout Excel pro účetní</button></div>
    <p class="hint">Excel obsahuje pouze jména a schválené hodiny v desetinném formátu.</p>
    ${preview?"<p class='hint'>Testovací směny bez jména nejsou v účetním výkazu.</p>":""}
    ${rows.length?`<div class="report-scroll"><table><thead><tr><th>Brigádník</th><th>Odpracováno</th><th>Ke schválení</th><th>Schváleno</th></tr></thead>
      <tbody>${rows.map(row).join("")}</tbody><tfoot>${row({name:"Celkem",approved,worked})}</tfoot></table></div>`:"<p>V tomto měsíci nejsou žádní brigádníci ve výkazu.</p>"}
    ${issues.length?`<h3>Před uzavřením vyřeš · ${issues.length}</h3>
      ${issues.map(i=>{const s=state.shifts.find(s=>s.id===i.id);return `<button class="person" data-day="${i.day}" data-gap="${i.id}"><span>${personLabel(s)}${dateLabel(i.day)} · ${range(s)}</span><strong>${i.issue}</strong></button>`}).join("")}`:""}
    ${closed?`<form data-action="reopenMonth"><label>Důvod opětovného otevření<input name="reason" maxlength="250" required></label><button>Znovu otevřít měsíc</button></form>`:
      `<div class="row"><span>${issues.length?"Uzávěrka čeká na vyřešení položek.":"Kontrola dokončena. Měsíc můžeš uzavřít."}</span><button data-action="closeMonth" ${issues.length?"disabled":""}>Uzavřít měsíc</button></div>`}
    ${log.length?`<details><summary>Historie uzávěrky</summary>${log.map(x=>`<p>${requestTime(x.at)} · ${x.action==="closeMonth"?"Uzavřeno":"Otevřeno · "+escapeText(x.reason)}</p>`).join("")}</details>`:""}
    </details>`;
}

let teamOpen=false, managersOpen=false;
function personLabel(item) {
  const who=item.worker||item.absent;
  if(!who) return "";
  const person=state.members?.find(p=>p.id===who);
  return person ? escapeText(person.name)+" · " : who==="preview" && state.members?.some(p=>!isManager(p)) ? "Test · " : "";
}
const isManager = (person) => person.role==="manager";
function nameChip(person) {
  const color=person.group==="girls"?"red":person.group==="boys"?"blue":"neutral";
  return `<span class="nov-chip ${color}" title="${escapeText(person.name||"Čeká na jméno")}">${escapeText(person.name||"Čeká na jméno")}</span>`;
}
function managerForm(person) {
  const self=person.id===state.account;
  return `<form class="inline member-form" data-action="editMember" data-id="${person.id}">
    <label>E-mail<input type="email" name="email" maxlength="254" autocomplete="off" value="${escapeText(person.email)}" ${self?"readonly":"required"}></label>
    <label>Jméno<input name="name" maxlength="80" autocomplete="off" value="${escapeText(person.name)}" ${person.name?"required":""}></label>
    ${self?"":roleField("manager")}
    <button class="primary">Uložit změny</button></form>
    ${self?'<p class="hint">Svůj e-mail a roli si změnit nemůžeš, musí to udělat jiný vedoucí.</p>':""}`;
}
function roleField(role="worker") {
  return `<label>Role<select name="role"><option value="worker" ${role==="worker"?"selected":""}>Brigádník</option><option value="manager" ${role==="manager"?"selected":""}>Vedoucí</option></select></label>`;
}
function managersPanel() {
  const people=(state.members||[]).filter(isManager);
  return `<details class="panel team" ${managersOpen?"open":""} data-managers><summary>Vedoucí · ${people.filter(p=>p.active).length}</summary>
    <p class="hint">Vedoucí vidí celý rozpis včetně e-mailů a sazeb a chodí mu upozornění. Dalšího přidáš ve Správě brigádníků s rolí Vedoucí.</p>
    ${people.map(p=>`<details class="member"><summary>${escapeText(p.name||p.email)}${p.id===state.account?" · ty":p.active?"":" · v archivu"}</summary>
      ${managerForm(p)}
      ${p.id===state.account?"":`<div class="row">${button(p.active?"archive":"restore",p.id,p.active?"Archivovat":"Obnovit z archivu")}</div>`}</details>`).join("")}</details>`;
}
function memberForm(person) {
  return `<form class="inline member-form" data-action="${person?"editMember":"addMember"}" data-id="${person?.id||""}">
    <label>E-mail<input type="email" name="email" maxlength="254" autocomplete="off" value="${escapeText(person?.email)}" required></label>
    <label>Jméno${person?.name?"":" (nepovinné)"}<input name="name" maxlength="80" autocomplete="off" value="${escapeText(person?.name)}" ${person?.name?"required":""}></label>
    ${roleField()}
    <label>Zařazení<select name="group"><option value="">Bez zařazení</option><option value="girls" ${person?.group==="girls"?"selected":""}>Holka</option><option value="boys" ${person?.group==="boys"?"selected":""}>Kluk</option></select></label>
    <label>Interní sazba (Kč/h)<input type="number" name="hourlyRate" min="0.01" max="100000" step="0.01" value="${escapeText(person?.hourlyRate)}"></label>
    <label>Nová sazba platí od<input type="date" name="rateFrom" min="${state.firstDay}" max="${state.lastDay}"></label>
    <button class="primary">${person?"Uložit změny":"Přidat"}</button></form>`;
}
function registrationPanel() {
  const requests=state.registrations||[];
  if(!requests.length) return "";
  return `<section class="panel team"><h2>Žádosti o registraci · ${requests.length}</h2>
    ${requests.map(r=>`<div class="row"><div><strong>${escapeText(r.name)}</strong><br>${escapeText(r.email||"Bez zápisu do seznamu")}</div>
      <div>${button("approveRegistration",r.id,"Schválit")} ${button("rejectRegistration",r.id,"Zamítnout")}</div></div>`).join("")}</section>`;
}
function invitePanel() {
  if(!state.invite) return `<section class="registration-link"><h3>Registrační odkaz</h3>
    <p class="hint">Vytvoř odkaz a pošli ho novým brigádníkům. Zaregistrují se sami a ty je schválíš.</p>
    ${button("rotateInvite","","Vytvořit registrační odkaz")}</section>`;
  return `<section class="registration-link"><h3>Registrační odkaz</h3>
    <label>Pošli ho novým brigádníkům<input type="url" id="invite-link" readonly value="${escapeText(location.origin+"/registrace/"+state.invite)}"></label>
    <div class="row"><button type="button" class="primary" data-action="copyInvite">Kopírovat odkaz</button>
      ${button("rotateInvite","","Vytvořit nový odkaz")}</div>
    <p class="hint">Každou registraci ještě schvaluješ. Nový odkaz ten starý zneplatní.</p></section>`;
}
function rankedPeople(shifts, people) {
  const counts=new Map();
  for(const shift of shifts)counts.set(shift.worker,(counts.get(shift.worker)||0)+1);
  return people.map(person=>({person,count:counts.get(person.id)||0}))
    .sort((a,b)=>b.count-a.count||(a.person.name||"").localeCompare(b.person.name||"","cs"));
}
const crowns = amount => new Intl.NumberFormat("cs-CZ",{style:"currency",currency:"CZK",maximumFractionDigits:2}).format(amount);
function internalCounters(person) {
  let yearly=0, monthly=0, amount=0, missingRate=false;
  for(const shift of state.shifts){
    if(shift.worker!==person.id||shift.status!=="confirmed"||!shift.actual)continue;
    const minutes=shift.actual.end-shift.actual.start;
    if(shift.day.startsWith(shownYear()+"-"))yearly+=minutes;
    if(shift.day.startsWith(month+"-")){
      monthly+=minutes;
      const rate=person.rateHistory?.length?person.rateHistory.filter(entry=>entry.from<=shift.day).at(-1)?.rate:person.hourlyRate;
      if(rate)amount+=minutes*rate/60;
      else missingRate=true;
    }
  }
  const estimate=missingRate||(!monthly&&!person.hourlyRate)?null:Math.round(amount*100)/100;
  const yearAlert=yearly>300*60, monthAlert=estimate===null?monthly>73*60:estimate>12499;
  return {yearly,monthly,estimate,yearAlert,monthAlert,yearNear:yearly>=270*60,monthNear:estimate===null?monthly>=66*60:estimate>=11250};
}
function internalCounterPanel(person) {
  const c=internalCounters(person);
  return `<div class="internal-counters">
    <small>Zapsaná docházka · interní přehled</small>
    <div class="${c.yearNear?"counter-alert":""}">Rok ${hours(c.yearly)} / 300 h ${c.yearAlert?"· Překročeno":c.yearNear?"· Blíží se hranice":""}</div>
    <div class="${c.monthNear?"counter-alert":""}">${c.estimate===null
      ?`Měsíc ${hours(c.monthly)} / cca 73 h · bez sazby`
      :`Měsíc ${crowns(c.estimate)} / 12 499 Kč · odhad`} ${c.monthAlert?"· Překročeno":c.monthNear?"· Blíží se hranice":""}</div>
  </div>`;
}
function shiftOutcomeCounts(person,period=shownYear()) {
  const inYear=row=>row.worker===person.id&&row.day.startsWith(period+"-");
  const own=(state.requests||[]).filter(row=>inYear(row)&&row.status==="approved").length;
  const outcomes=(state.outcomes||[]).filter(inYear);
  return {own,manager:outcomes.filter(row=>row.kind==="managerCanceled").length,
    noShow:outcomes.filter(row=>row.kind==="noShow").length};
}
function outcomePanel(person) {
  const c=shiftOutcomeCounts(person);
  return `<div class="internal-counters"><small>Historie směn · ${shownYear()}</small>
    <div>Zrušil brigádník <strong>${c.own}</strong></div>
    <div>Zrušil vedoucí <strong>${c.manager}</strong></div>
    <div>Nedorazil <strong>${c.noShow}</strong></div></div>`;
}
function canMarkNoShow(shift) {
  const [day,time]=new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Prague",year:"numeric",month:"2-digit",
    day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(new Date()).split(" ");
  return shift.status==="confirmed"&&!shift.actual&&!shift.pending &&
    (shift.day<day||(shift.day===day&&clock(shift.end)<=time));
}
function monthlyPeople(shifts) {
  const relevant=new Set([
    ...shifts.map(shift=>shift.worker),
    ...(state.requests||[]).filter(row=>row.day.startsWith(month+"-")&&row.status==="approved").map(row=>row.worker),
    ...(state.outcomes||[]).filter(row=>row.day.startsWith(month+"-")).map(row=>row.worker)
  ]);
  const people=(state.members||[]).filter(person=>person.active&&!isManager(person)||relevant.has(person.id));
  const rows=rankedPeople(shifts,people);
  const numberCell=(value,alert=false)=>`<td class="${alert?"counter-alert":""}">${value}</td>`;
  return `<section class="panel manager-monthly-people" aria-labelledby="team-month-heading">
    <h2 id="team-month-heading">Přehled brigádníků · ${escapeText(monthLabel(month))}</h2>
    <p class="hint">Směny a zrušení za vybraný měsíc. Roční hodiny jsou ze zapsané docházky. Částka je interní odhad.</p>
    ${!rows.length?"<p>Zatím tu nikdo není.</p>":`<div class="monthly-people-scroll" tabindex="0" role="region" aria-label="Měsíční přehled brigádníků">
      <table><thead><tr><th scope="col">Brigádník</th><th scope="col">Směny · plánované hodiny</th>
        <th scope="col">Odpracováno</th><th scope="col">Schváleno</th><th scope="col">Roční hodiny</th><th scope="col">Měsíční limit</th>
        <th scope="col">Zrušil brigádník</th><th scope="col">Zrušil vedoucí</th><th scope="col">Nedorazil</th></tr></thead>
      <tbody>${rows.map(({person,count})=>{
        const own=shifts.filter(shift=>shift.worker===person.id);
        const counters=internalCounters(person);
        const outcomes=shiftOutcomeCounts(person,month);
        const annual=hours(counters.yearly)+" / 300 h"+(counters.yearAlert?" · Překročeno":counters.yearNear?" · Blíží se hranice":"");
        const estimate=counters.estimate===null?hours(counters.monthly)+" / cca 73 h · bez sazby":crowns(counters.estimate)+" / 12 499 Kč";
        const monthly=estimate+(counters.monthAlert?" · Překročeno":counters.monthNear?" · Blíží se hranice":"");
        return `<tr><th scope="row">${nameChip(person)}</th>${numberCell(count+" "+(count===1?"směna":count>=2&&count<=4?"směny":"směn")+" · "+total(own))}
          ${numberCell(hours(counters.monthly))}${numberCell(total(own.filter(shift=>shift.approved&&shift.actual).map(shift=>shift.actual)))}
          ${numberCell(annual,counters.yearNear)}${numberCell(monthly,counters.monthNear)}
          ${numberCell(outcomes.own)}${numberCell(outcomes.manager)}${numberCell(outcomes.noShow)}</tr>`;
      }).join("")}</tbody></table></div>`}
    </section>`;
}
function teamPanel(shifts) {
  const people=(state.members||[]).filter(person=>!isManager(person));
  const card=p=>{
    const own=shifts.filter(s=>s.worker===p.id);
    const unused=![...state.shifts,...state.availability,...(state.requests||[]),...(state.outcomes||[])].some(s=>s.worker===p.id || s.absent===p.id);
    return `<details class="member"><summary>${escapeText(p.name || "Čeká na jméno · "+p.email)} · ${total(own)}</summary>
      <h3>${monthTitle()}</h3>
      <p>Plánováno ${total(own)} · Odpracováno ${total(own.filter(s=>s.actual).map(s=>s.actual))} · Schváleno ${total(own.filter(s=>s.approved).map(s=>s.actual))}</p>
      ${own.map(s=>`<button class="person" data-day="${s.day}">${dateLabel(s.day)} · ${stamp(s)}${s.actual?" · Odpracováno "+stamp(s.actual):""}</button>`).join("")||"<p>Žádné potvrzené směny.</p>"}
      ${internalCounterPanel(p)}${outcomePanel(p)}${requestHistory(p.id)}${memberForm(p)}
      <div class="row">${button(p.active?"archive":"restore",p.id,p.active?"Archivovat":"Obnovit z archivu")}${unused?button("deleteMember",p.id,"Smazat"):""}</div></details>`;
  };
  const active=rankedPeople(shifts,people.filter(p=>p.active)).map(row=>row.person), archived=people.filter(p=>!p.active);
  return `<details class="panel team" ${teamOpen?"open":""}><summary>Správa brigádníků · ${active.length}</summary>
    ${invitePanel()}
    <p class="hint">Ruční přidání je volitelné a neposílá pozvánku. Člověk se pak přihlásí svým e-mailem.</p>
    <p><a href="/prihlaseni?pohled=brigadnik&test=1">Vyzkoušet registraci a schválení</a></p>
    ${memberForm()}
    ${active.length?active.map(card).join(""):"<p>Seznam brigádníků je prázdný.</p>"}
    ${archived.length?`<h3>Archiv · ${archived.length}</h3>${archived.map(card).join("")}`:""}</details>`;
}

function coverage(day,list) {
  const capacity=state.capacity;
  const weekday=(new Date(day+"T12:00:00").getDay()+6)%7;
  const override=capacity?.days[day];
  const pair=override||state.closed?.[day.slice(0,7)]?.week?.[weekday]||capacity?.week[weekday]||[0,0];
  const closedDay=Boolean(capacity?.closedDays?.[day]);
  const goal=closedDay?0:pair[0]+pair[1];
  const assigned=list.filter(s=>s.day===day && s.status==="confirmed");
  const packing=new Set(assigned.filter(s=>!["returns","labels"].includes(s.duty)).map(s=>s.worker));
  const extra=new Set(assigned.filter(s=>!packing.has(s.worker)).map(s=>s.worker)).size;
  const count=packing.size;
  const groups={girls:0,boys:0};
  for(const id of packing){
    const group=state.members?.find(person=>person.id===id)?.group;
    if(group==="girls"||group==="boys")groups[group]++;
  }
  const unassigned=count-groups.girls-groups.boys;
  const imbalance=!closedDay&&count>=goal&&goal>0&&!unassigned
    ?[groups.girls<pair[0]?"chybí holky: "+(pair[0]-groups.girls):"",groups.boys<pair[1]?"chybí kluci: "+(pair[1]-groups.boys):""].filter(Boolean).join(" · "):"";
  const status=closedDay?"closed":count>goal?"over":!goal?"closed":!count?"empty":count<goal?"partial":"full";
  const caption={over:"Nad kapacitou o "+(count-goal),closed:"Zavřeno",empty:"Chybí "+goal,partial:"Chybí "+(goal-count),full:"Obsazeno"}[status];
  return {pair,count,extra,goal,status,caption,imbalance,closedDay,custom:Boolean(override)};
}
function packingOverLimit(shift) {
  if (shift.duty === "returns" || shift.duty === "labels") return false;
  const before = coverage(shift.day,state.shifts);
  const after = coverage(shift.day,[...state.shifts,{...shift,status:"confirmed"}]);
  return after.count > before.count && after.count > after.goal;
}
function capacityFields(label,pair) {
  return `<div class="cap-fields"><strong>${label}</strong>
    ${pair.map((v,i)=>`<input type="number" inputmode="numeric" name="${i?"boys":"girls"}" aria-label="${label} · ${i?"Kluci":"Holky"}" min="0" max="999" step="1" value="${v}" required>`).join("")}
    <output>${pair[0]+pair[1]}</output></div>`;
}
const capHeader='<div class="cap-fields cap-head"><span>Den</span><span>Holky</span><span>Kluci</span><span>Celkem</span></div>';
function weekPanel() {
  if(!state.capacity) return "";
  return `<details class="panel team"><summary>Kapacita na týden</summary>
    <p class="hint">Nastavení platí pro celý rozpis kromě uzavřených měsíců. Výjimky u jednotlivých dat zůstanou zachované. Počítá se každý potvrzený člověk jednou za den.</p>
    <form data-action="weekCapacity">${capHeader}${state.capacity.week.map((pair,i)=>capacityFields(weekdays[i],pair)).join("")}
    <button class="primary">Uložit týdenní kapacitu</button></form></details>`;
}
const archivedWorker = (id) => state.members?.some(person => person.id === id && (person.active === false || isManager(person)));
const pendingAvailability = () => state.availability.filter(a => !locked(a.day) && !archivedWorker(a.worker));

function upcomingPanel() {
  const {day}=pragueTime();
  const start=day<state.firstDay?state.firstDay:day;
  const days=Array.from({length:7},(_,offset)=>{
    const date=new Date(start+"T12:00:00Z");
    date.setUTCDate(date.getUTCDate()+offset);
    return date.toISOString().slice(0,10);
  }).filter(day=>!(day>state.lastDay));
  const rows=days.map(day=>{
    if(locked(day)) return "";
    const {count,goal}=coverage(day,state.shifts);
    const missing=Math.max(0,goal-count);
    const waiting=pendingAvailability().filter(onDay(day)).length+
      (state.offerRequests||[]).filter(r=>r.day===day&&r.status==="pending"&&!archivedWorker(r.worker)).length;
    const cancellations=(state.requests||[]).filter(r=>r.day===day&&r.status==="pending"&&!archivedWorker(r.worker)).length;
    if(!missing&&!waiting&&!cancellations) return "";
    return `<button type="button" class="upcoming-day" data-day="${day}" data-focus-day aria-pressed="${day===selectedDay}">
      <strong>${dateLabel(day)}</strong>
      <span class="upcoming-flags">${missing?`<span class="manager-missing">Chybí ${missing} na balení</span>`:""}
        ${waiting?`<span>${waiting} k potvrzení</span>`:""}
        ${cancellations?`<span class="manager-missing">${cancellations===1?"1 žádost o zrušení":cancellations+" žádostí o zrušení"}</span>`:""}</span></button>`;
  }).join("");
  return `<section class="panel upcoming"><h2>Příštích 7 dní</h2>
    ${days.length?`<p class="hint">${dateLabel(days[0])} až ${dateLabel(days.at(-1))}</p>`:""}
    ${rows||(days.length?"<p>Žádné chybějící kapacity ani čekající žádosti.</p>":"<p>V rozpisu pro tento rok už nejsou další dny.</p>")}</section>`;
}
function dayApplicants(slots,planned) {
  if(locked()) return "";
  const applicants=slots.filter(onDay(selectedDay));
  return `<section class="day-applicants"><h3>Zájemci o směnu · ${applicants.length}</h3>
    ${applicants.length?`<div class="report-scroll"><table><thead><tr>
      <th scope="col">Brigádník</th><th scope="col">Dostupnost</th>
      <th scope="col">Směny za měsíc</th><th scope="col">Akce</th></tr></thead>
      <tbody>${applicants.map(a=>`<tr>
        <th scope="row">${nameChip({...approvalPerson(a.worker),name:approvalName(a.worker)})}</th>
        <td>${range(a)}</td><td>${planned.filter(s=>s.worker===a.worker).length}</td>
        <td><details><summary>Potvrdit</summary>${timeForm("shift","Potvrdit směnu",a)}</details></td>
      </tr>`).join("")}</tbody></table></div>`:"<p class='hint'>Na tento den nikdo další nečeká.</p>"}</section>`;
}
function dayPanel(shifts) {
  const c=coverage(selectedDay,shifts);
  if(locked()) return `<p>${c.count}/${c.goal}${c.extra?" (+"+c.extra+")":""} · ${c.caption} · Uzavřeno</p>`;
  const toggle=`<button data-action="toggleDayClosed">${c.closedDay?"Znovu otevřít den":"Zavřít den"}</button>`;
  if(c.closedDay)return `<p>Zavřeno pro nové směny · ${c.count+c.extra} potvrzených</p>${toggle}`;
  return `<details class="daily-cap"><summary>${c.count}/${c.goal}${c.extra?" (+"+c.extra+")":""} · ${c.caption} · ${c.custom?"Výjimka":"Upravit den"}</summary>
    <form data-action="dayCapacity">${capHeader}${capacityFields("Tento den",c.pair)}
    <div class="row"><button class="primary">Uložit jen pro tento den</button>${c.custom?button("resetCapacity","","Vrátit týdenní plán"):""}</div></form></details>
    <p class="hint">Plán na den · Holky ${c.pair[0]} · Kluci ${c.pair[1]}</p>${toggle}`;
}
function difference(s) {
  const delta=s.actual.end-s.actual.start-(s.end-s.start);
  const moved=s.actual.start!==s.start;
  return delta ? (delta>0?"+":"−")+Math.abs(delta)+" min" : moved?"Posun času · 0 min":"Podle plánu";
}
function attendance(s) {
  if(s.status!=="confirmed") return "";
  const changed=s.actual && range(s.actual)!==range(s);
  const corrected=s.reported && s.actual && range(s.reported)!==range(s.actual);
  return `${s.actual?`<div class="attendance ${changed?"variance":""}">
    <div class="row"><strong>${s.approved?"Schváleno":"Čeká na schválení"}</strong><span>${difference(s)}</span></div>
    <p>Plán · ${stamp(s)}</p><p>Skutečnost · ${stamp(s.actual)}</p>
    ${corrected?`<p>Původní zápis · ${range(s.reported)}</p>`:""}
    ${s.actualReason?`<p>Důvod opravy · ${escapeText(s.actualReason)}</p>`:""}
    ${workerPreview?"":s.approved?button("reopenHours",s.id,"Odemknout docházku"):`<button class="primary" data-action="approveHours" data-id="${s.id}">Schválit ${hours(s.actual.end-s.actual.start)}</button>`}</div>`:""}
    ${s.approved?"":`<details><summary>${s.actual?"Upravit":"Zapsat"} docházku</summary>${timeForm("actual","Uložit docházku",s)}${s.actual?button("clearActual",s.id,"Odebrat hodiny"):""}</details>`}`;
}
function attendanceQueue(planned) {
  const waiting=planned.filter(s=>s.actual && !s.approved);
  const missing=planned.filter(canMarkNoShow);
  if(!waiting.length&&!missing.length)return "";
  return `<details class="panel gaps"><summary>Docházka k vyřízení · ${waiting.length+missing.length}</summary>
    ${missing.length?`<h3>Chybí docházka · ${missing.length}</h3>
      ${missing.map(s=>`<button class="person" data-day="${s.day}" data-gap="${s.id}"><span>${personLabel(s)}${dateLabel(s.day)} · ${range(s)}</span><strong>Vyřídit</strong></button>`).join("")}`:""}
    ${waiting.length?`<h3>Ke schválení · ${waiting.length}</h3>
      ${waiting.map(s=>`<button class="person" data-day="${s.day}" data-gap="${s.id}"><span>${personLabel(s)}${dateLabel(s.day)} · ${range(s.actual)}</span><strong>${difference(s)}</strong></button>`).join("")}`:""}</details>`;
}

function calendar(shifts, slots) {
  const m = Number(month.slice(-2));
  const offset = (new Date(shownYear(),m-1,1).getDay()+6)%7;
  const cells = Array.from({length:new Date(shownYear(),m,0).getDate()},(_,i)=>{
    const day = month+"-"+pad(i+1);
    const list = shifts.filter(onDay(day));
    const c=coverage(day,list);
    const free = slots.filter(onDay(day));
    const people=new Set(list.filter(shift=>shift.status==="confirmed"&&shift.worker).map(shift=>shift.worker));
    const label=[...people].map(id=>{
      const person=state.members?.find(member=>member.id===id);
      return nameChip({...person,name:person?.name||"Bez jména"});
    }).join("");
    return `<button class="day ${(offset+i)%7>4?"weekend":""} ${!list.length&&!free.length?"empty-day":""} ${c.goal>c.count?"short-staffed":""}" data-day="${day}" aria-pressed="${day===selectedDay}"><strong>${i+1}.</strong><span class="capacity ${c.status}" title="${c.caption}" aria-label="${c.count} na balení z ${c.goal}, ${c.extra} na vratky nebo štítky · ${c.caption}">${c.extra?c.count+" (+"+c.extra+")":c.status==="closed"?"Uzavřeno":c.count?c.count+" na směně":"Volno"}</span>${c.imbalance?`<span class="manager-missing">${c.imbalance}</span>`:""}${!workerPreview&&c.goal>c.count?`<span class="manager-missing">Chybí ${c.goal-c.count}</span>`:""}${label}${free.length?'<small class="available">Dostupnost</small>':""}</button>`;
  });
  return `<div class="calendar">${["Po","Út","St","Čt","Pá","So","Ne"].map(x=>"<span>"+x+"</span>").join("")}${"<span></span>".repeat(offset)}${cells.join("")}</div>`;
}
function offerCandidates(shift) {
  const records = new Map([...state.availability,...(state.offerRequests||[])].map(item => [item.id,item]));
  return (state.replacements?.[shift?.id]||[]).map(id => records.get(id)).filter(Boolean);
}
function coverPanel(shift) {
  const eligible = offerCandidates(shift);
  const title = shift.absent ? "Náhrada na celou směnu" : "Zájemci o volnou směnu";
  const monthPrefix = shift.day.slice(0,7) + "-";
  return `<section class="cover"><h3>${title} · ${eligible.length}</h3>
    ${eligible.length ? eligible.map(candidate => {
      const count = state.shifts.filter(s => s.worker === candidate.worker && s.status === "confirmed" &&
        s.day.startsWith(monthPrefix)).length;
      return `<div class="row"><div><strong>${escapeText(approvalName(candidate.worker))}</strong><br>
        ${range(candidate)} · Směny za měsíc: ${count}</div>
        <button type="button" class="primary" data-cover="${shift.id}" data-slot="${candidate.id}">${shift.absent?"Potvrdit náhradu":"Potvrdit směnu"}</button></div>`;
    }).join("") : "<p>Na celý čas zatím není k dispozici žádný zájemce.</p>"}
    </section>`;
}
const requestTime=seconds=>new Date(seconds*1000).toLocaleString("cs-CZ",{timeZone:"Europe/Prague",dateStyle:"medium",timeStyle:"short"});
function leadTime(r) {
  const format=new Intl.DateTimeFormat("en-GB",{timeZone:"Europe/Prague",hourCycle:"h23",hour:"2-digit",minute:"2-digit"});
  const [h,m]=format.format(new Date(r.day+"T12:00:00Z")).split(":").map(Number);
  const start=Date.parse(r.day+"T12:00:00Z")+(r.start-h*60-m)*60000;
  const delta=Math.round((start-r.requested*1000)/60000);
  const n=Math.abs(delta);
  return Math.floor(n/60)+" h "+n%60+" min "+(delta>=0?"před začátkem":"po začátku");
}
function requestHistory(worker) {
  const rows=(state.requests||[]).filter(r=>r.status!=="pending" && (!worker||r.worker===worker)).reverse();
  if(!rows.length) return "";
  return `<details class="panel team history"><summary>Historie žádostí o zrušení · ${rows.length}</summary>
    ${rows.map(r=>`<article class="shift"><strong>${personLabel(r)}${dateLabel(r.day)} · ${range(r)}</strong>
    <p>Žádost · ${requestTime(r.requested)} · ${leadTime(r)}</p><p>Důvod · ${escapeText(r.reason)}</p>
    <p>${r.status==="approved"?"Schváleno":"Zamítnuto"} · ${requestTime(r.decided)}</p></article>`).join("")}</details>`;
}
function cancellationQueue() {
  const pending=(state.requests||[]).filter(r=>r.status==="pending").sort((a,b)=>Number(Boolean(b.urgent))-Number(Boolean(a.urgent))||compare(a,b));
  if(!pending.length) return "";
  return `<section class="panel gaps"><h2>Žádosti o zrušení · ${pending.length}</h2>
    ${pending.map(r=>`<button class="person" data-day="${r.day}" data-gap="${r.shift}"><span>${personLabel(r)}${dateLabel(r.day)} · ${range(r)}</span><strong>${r.urgent?"Urgentní · ":""}Rozhodnout</strong></button>`).join("")}</section>`;
}
function cancellation(s) {
  if(workerPreview) return "<p>Žádost čeká na rozhodnutí vedoucího. Směna zatím platí.</p>";
  const r=state.requests.find(x=>x.id===s.pending);
  return `<section class="cover"><h3>Žádost o zrušení</h3>
    <p>${requestTime(r.requested)} · ${leadTime(r)}</p>
    <p><strong>Důvod</strong> · ${escapeText(r.reason)}</p>
    <div class="row"><button class="primary" data-action="grantCancellation" data-id="${s.id}">Schválit zrušení</button>
    ${button("cancelWithoutReplacement",s.id,"Schválit bez náhrady")}
    ${button("denyCancellation",s.id,"Zamítnout")}</div></section>`;
}
const openShiftEditors=new Set();
function managerShiftRow(shift) {
  const open=shift.status==="open", absent="note" in shift;
  const person=state.members?.find(member=>member.id===(shift.worker||shift.absent));
  const status=shift.pending?"Žádost o zrušení":open?(absent?"Výpadek":"Volná směna"):
    shift.approved?"Docházka schválena":shift.actual?"Docházka ke schválení":"Potvrzeno";
  return `<article class="shift day-shift" id="shift-${shift.id}">
    <div class="day-shift-info">${shift.worker||person?nameChip({...person,name:person?.name||"Bez jména"}):""}<strong>${stamp(shift)}</strong>
      <span class="duty-pill">${dutyLabel(shift)}</span>
      <span class="tag ${open||shift.pending?"warning":"ok"}">${status}</span>
      ${locked(shift.day)?"<span>🔒 Uzavřeno</span>":""}</div>
    ${locked(shift.day)?`<p>${shift.actual?"Schváleno · "+stamp(shift.actual):""}</p>`:
      `<details class="shift-editor" data-shift="${shift.id}" ${openShiftEditors.has(shift.id)?"open":""}>
        <summary>Upravit</summary>
        ${shift.pending?cancellation(shift):`
          <form class="inline" data-action="setDuty" data-id="${shift.id}">${dutyField(shift.duty)}<button>Uložit činnost</button></form>
          ${shift.note?`<p>Poznámka · ${escapeText(shift.note)}</p>`:""}
          ${open?coverPanel(shift):""}
          ${shift.denied?"<p>Žádost byla zamítnuta. Směna platí.</p>":""}
          ${!open&&!shift.actual?`<form class="inline" data-action="reschedule" data-id="${shift.id}">
            <label>Nový den<input name="day" type="date" min="${state.firstDay}" max="${state.lastDay}" value="${shift.day}" required></label>
            <label>Od<input name="start" type="time" value="${clock(shift.start)}" required></label>
            <label>Do<input name="end" type="time" value="${clock(shift.end)}" required></label>
            <button>Změnit termín</button></form>`:""}
          ${shift.confirmedAt||shift.changes?.length?`<details><summary>Historie směny</summary>
            ${shift.confirmedAt?`<p>Potvrzeno · ${requestTime(shift.confirmedAt)}</p>`:""}
            ${(shift.changes||[]).map(c=>`<p>${requestTime(c.at)} · ${dateLabel(c.before.day)} ${range(c.before)} → ${dateLabel(c.after.day)} ${range(c.after)}</p>`).join("")}</details>`:""}
          ${attendance(shift)}
          ${!shift.actual?(shift.status==="confirmed"?`<form class="inline" data-action="cancelShift" data-id="${shift.id}">
            <label>Důvod zrušení<input name="reason" required maxlength="250" placeholder="Např. málo práce na balení"></label>
            <button>Zrušit směnu</button></form>`:button("remove",shift.id,"Zrušit volnou směnu")):""}
          ${canMarkNoShow(shift)?button("noShow",shift.id,"Označit jako Nedorazil"):""}
        `}
      </details>`}
    </article>`;
}
function groupedDayShifts(shifts) {
  const records=shifts.filter(onDay(selectedDay));
  const past=(state.outcomes||[]).filter(onDay(selectedDay));
  return ["packing","labels","returns"].map(duty=>{
    const group=records.filter(shift=>dutyLabel(shift)===duties[duty]);
    const confirmed=group.filter(shift=>shift.status==="confirmed").length;
    return `<section class="duty-group"><h3>${duties[duty]} (${confirmed})</h3>
      ${group.map(managerShiftRow).join("")||'<p class="hint">Žádná směna.</p>'}</section>`;
  }).join("")+(past.length?`<details class="duty-group"><summary>Ukončené směny (${past.length})</summary>
    ${past.map(row=>`<div class="row"><span>${personLabel(row)}${range(row)}</span><strong>${row.kind==="noShow"?"Nedorazil":"Zrušil vedoucí"}</strong>
      ${row.reason?`<span>${escapeText(row.reason)}</span>${button("resendCancellation",row.id,"Znovu poslat e-mail")}`:""}</div>`).join("")}</details>`:"");
}
const edits = new Map();
let reviewing=false;
const openApprovalPeople=new Set();
const approvalPerson = worker => state.members?.find(person=>person.id===worker);
const approvalName = worker => approvalPerson(worker)?.name || (worker==="preview"?"Soukromý test":"Čeká na jméno");
function reviewRows() {
  const pending=pendingAvailability().sort(compare);
  for(const a of pending) {
    if(!edits.has(a.id)) edits.set(a.id,{id:a.id,start:clock(a.start),end:clock(a.end),selected:true});
  }
  return pending.map(a=>({a,e:edits.get(a.id)}));
}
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
function packingProjection(slot,edit) {
  const before=coverage(slot.day,state.shifts);
  const included=edit.selected&&!approvalError(slot,edit);
  const added=included?{worker:slot.worker,day:slot.day,status:"confirmed",duty:edit.duty??"packing"}:null;
  const shifts=added?[...state.shifts,added]:state.shifts;
  const after=coverage(slot.day,shifts);
  const people=duty=>new Set(shifts.filter(s=>s.day===slot.day&&s.status==="confirmed"&&s.duty===duty).map(s=>s.worker)).size;
  const returns=people("returns"),labels=people("labels");
  return `<small>Před → po potvrzení</small><strong class="${after.status}">Balení ${before.count}/${before.goal} → ${after.count}/${after.goal}</strong>
    <small>${[returns&&"Vratky +"+returns,labels&&"Štítky +"+labels].filter(Boolean).join(" · ")}</small>`;
}
function approvalPanel() {
  const rows=reviewRows();
  if(!rows.length) {
    reviewing=false;
    return "";
  }
  const groups=new Map();
  for(const row of rows){
    if(!groups.has(row.a.worker))groups.set(row.a.worker,[]);
    groups.get(row.a.worker).push(row);
  }
  const sorted=[...groups].sort(([a],[b])=>approvalName(a).localeCompare(approvalName(b),"cs"));
  return `<details class="panel approvals" ${reviewing?"open":""}>
    <summary>Směny k potvrzení · ${rows.length}</summary>
    <p class="hint">Rozklikni brigádníka, uprav čas a činnost. Odškrtnuté termíny zůstanou čekat.</p>
    ${sorted.map(([worker,items])=>{
      const summary=approvalSummary(items);
      return `<details class="approval-person" data-worker="${escapeText(worker)}" ${openApprovalPeople.has(worker)?"open":""}>
        <summary>${nameChip({...approvalPerson(worker),name:approvalName(worker)})}
          <span>${items.length} termínů · ${total(items.map(r=>r.a))}</span></summary>
        <form data-action="approve" data-worker="${escapeText(worker)}" novalidate>
          <fieldset class="inline approval-bulk"><legend>Stejný čas a činnost pro vybrané dny</legend>
            <label>Od<input type="time" data-bulk="start"></label>
            <label>Do<input type="time" data-bulk="end"></label>
            <label>Činnost<select data-bulk="duty">${Object.entries(duties).map(([key,label])=>`<option value="${key}">${label}</option>`).join("")}</select></label>
            <button type="button" data-apply-approval>Použít pro vybrané</button>
          </fieldset>
          <div class="approval-grid">${items.map(({a,e})=>`
            <div class="approval" data-slot="${a.id}">
              <label class="choose"><input type="checkbox" name="selected" ${e.selected?"checked":""}>
                <span>${dateLabel(a.day)}<small>Dostupnost · ${range(a)}</small></span></label>
              <div class="times">${["start","end"].map(k=>`<label>${k==="start"?"Od":"Do"}<input name="${k}" type="time" value="${escapeText(e[k])}" min="${clock(a.start)}" max="${clock(a.end)}" required ${e.selected?"":"disabled"}></label>`).join("")}</div>
              ${dutyField(e.duty)}
              <small role="status">${approvalError(a,e)}</small>
              <div class="packing-projection" aria-live="polite">${packingProjection(a,e)}</div>
            </div>`).join("")}</div>
          <button class="primary send" ${summary.invalid?"disabled":""}>${summary.label}</button>
        </form></details>`;
    }).join("")}</details>`;
}



function managerPage(heading, shifts, slots, planned) {
  const logged=planned.filter(s=>s.actual);
  const approved=logged.filter(s=>s.approved);
  const totals=`<div class="hours">
    <div>Plánováno<strong>${total(planned)}</strong></div>
    <div>Odpracováno<strong>${total(logged.map(s=>s.actual))}</strong></div>
    <div>Schváleno<strong>${total(approved.map(s=>s.actual))}</strong></div>
    <div>Ke schválení<strong>${total(logged.filter(s=>!s.approved).map(s=>s.actual))}</strong></div>
  </div>`;
  const vacancies=state.shifts.filter(s=>s.status==="open" && !locked(s.day) &&
    (s.absent || state.replacements?.[s.id]?.length)).sort(compare);
  const hasAbsence=vacancies.some(s=>s.absent);
  const hasInterest=vacancies.some(s=>!s.absent);
  const queueTitle=hasAbsence
    ? hasInterest?"Volné směny a náhrady":"Chybí náhrada"
    : "Zájemci o volné směny";
  const vacancyQueue=vacancies.length?`<section class="panel gaps"><h2>${queueTitle} · ${vacancies.length}</h2>
    ${vacancies.map(s=>`<button class="person" data-gap="${s.id}" data-day="${s.day}"><span>${personLabel(s)}${dateLabel(s.day)} · ${range(s)} · ${dutyLabel(s)}</span>
    <strong>${s.absent?"Najít náhradu":"Zobrazit zájemce"} (${state.replacements?.[s.id]?.length||0})</strong></button>`).join("")}</section>`:"";
  const actions=[registrationPanel(),cancellationQueue(),vacancyQueue,attendanceQueue(planned),approvalPanel()].filter(Boolean);
  return `${heading}${upcomingPanel()}${actions.length?`<div class="manager-actions">${actions.join("")}</div>`:""}
    <div class="layout manager-layout"><section class="panel manager-calendar"><div class="nov-key"><span class="nov-chip red">Holky</span><span class="nov-chip blue">Kluci</span><span class="nov-chip neutral">Bez zařazení</span></div>${calendar(shifts,slots)}<div class="cap-key"><span class="empty">Neobsazeno</span><span class="partial">Chybí lidé</span><span class="full">Obsazeno</span><span class="over">Nad kapacitou</span><span class="closed">Zavřeno</span></div><div class="legend"><span>Dostupnost</span><span>Potvrzení brigádníci</span></div></section>
    <aside class="panel totals manager-people"><h2>Směny a hodiny za měsíc</h2>${totals}
      ${button("exportHours","","Stáhnout Excel pro účetní")}
    </aside>
    <section class="panel detail manager-detail"><h2>${dateLabel(selectedDay)}</h2>${dayPanel(shifts)}
    ${dayApplicants(slots,planned)}
    ${groupedDayShifts(shifts)}
    ${locked()?"":`<details><summary>Přidat volnou směnu</summary>${timeForm("shift","Přidat volnou směnu")}</details>`}</section></div>
    <div class="manager-settings">${weekPanel()}${requestHistory()}${monthPanel()}${teamPanel(planned)}${managersPanel()}</div>
    ${monthlyPeople(planned)}`;
}
