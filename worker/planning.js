function interval(data) {
  function minutes(value) {
    if (typeof value !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) return -1;
    return Number(value.slice(0,2))*60 + Number(value.slice(3));
  }
  const start = minutes(data.start), end = minutes(data.end);
  return start >= 0 && end > start ? {start,end} : null;
}

const isDay = (value) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString().startsWith(value);
// People apply for the rest of this month and for two whole months after it.
function lastOpenMonth(now = pragueNow()) {
  const month = new Date(now.day.slice(0,7) + "-01T12:00:00Z");
  month.setUTCMonth(month.getUTCMonth() + 2);
  return month.toISOString().slice(0,7);
}
// Next year opens in November, when people start to apply for January.
const lastPlannableDay = () => lastOpenMonth().slice(0,4) + "-12-31";
const plannable = (plan, day) => isDay(day) && day >= plan.firstDay && day <= plan.lastDay;
const plannableMonth = (plan, month) => typeof month === "string" && plannable(plan, month + "-01");

function plannableDays(plan) {
  const days = [];
  for (const date = new Date(plan.firstDay); ; date.setUTCDate(date.getUTCDate() + 1)) {
    const day = date.toISOString().slice(0,10);
    if (day > plan.lastDay) return days;
    days.push(day);
  }
}

const forbidden = () => reply({error:"K této akci nemáš oprávnění."},403);
const teamActions = ["addMember","editMember","archive","restore","deleteMember"];
function profileName(value) {
  return typeof value==="string" ? value.trim().replace(/\s+/gu," ") : "";
}
function validName(name) {
  return name.length<=80 && /\p{L}/u.test(name) && !name.includes("@");
}
const validGroup = group => group==="girls" || group==="boys";
function manage(plan,data,actor) {
  const members=plan.members;
  const person=members.find(p=>p.id===data.id);
  if(data.action!=="addMember" && !person) return "Záznam nenalezen.";
  // Somebody has to stay in charge, so managers cannot lock themselves out.
  const self=person?.id===actor.account;
  if(self && data.action!=="editMember") return "Svůj účet archivovat ani smazat nemůžeš.";
  const upcoming=()=>plan.shifts.some(s=>s.worker===person.id && s.status==="confirmed" && !shiftEnded(s));
  if(data.action==="archive" || data.action==="restore") {
    if(data.action==="archive" && upcoming()) return "Před archivací dořeš potvrzené směny, které ještě neskončily.";
    person.active=data.action==="restore";
    person.version++;
    return;
  }
  if(data.action==="deleteMember") {
    if([...plan.shifts,...plan.availability,...plan.requests,...plan.outcomes,...plan.offerRequests,...plan.extras].some(x=>x.worker===person.id || x.absent===person.id))
      return "Kvůli historii směn použij archivaci.";
    members.splice(members.indexOf(person),1);
    return;
  }
  const name=profileName(data.name);
  const email=typeof data.email==="string" ? data.email.trim().toLowerCase() : "";
  if((name || (data.action==="editMember" && person.name)) && !validName(name))
    return "Zadej jméno bez e-mailové adresy (nejvýše 80 znaků).";
  if(email.length>254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    return "Vyplň platný e-mail.";
  const role=data.role??person?.role??"worker";
  if(!["worker","viewer","manager"].includes(role)) return "Neplatná role.";
  if(self && (role!=="manager" || email!==person.email))
    return "Svoji roli ani přihlašovací e-mail si změnit nemůžeš. Může to udělat jiný vedoucí.";
  if(person?.role==="worker" && role!=="worker" && upcoming())
    return "Před změnou role dořeš potvrzené směny, které ještě neskončily.";
  if(members.some(p=>p!==person && p.role==="manager" && p.email===email)) return "Tento e-mail patří vedoucímu.";
  if(plan.registrations.some(r=>r.email===email)) return "Tento e-mail už čeká na schválení v žádostech.";
  if(members.some(p=>p.email===email && (data.action==="addMember" || p!==person)))
    return "Tento e-mail už je v seznamu nebo v archivu.";
  const group=data.group??(person?.group||"boys");
  if(!validGroup(group))return "Vyber, jestli je to holka, nebo kluk.";
  const rate=data.hourlyRate===undefined?person?.hourlyRate??null:
    data.hourlyRate===""||data.hourlyRate===null?null:Number(data.hourlyRate);
  if(rate!==null && (!Number.isFinite(rate)||rate<=0||rate>100000))
    return "Zadej platnou hodinovou sazbu.";
  const rateHistory=person?.rateHistory?.slice()||[];
  if(rate!== (person?.hourlyRate??null) || data.rateFrom){
    const from=data.rateFrom;
    if(!plannable(plan,from))return "Při změně sazby vyplň, od kterého dne platí.";
    if(!rateHistory.length && person?.hourlyRate)rateHistory.push({from:plan.firstDay,rate:person.hourlyRate});
    const existing=rateHistory.find(entry=>entry.from===from);
    if(existing)existing.rate=rate;
    else rateHistory.push({from,rate});
    rateHistory.sort((a,b)=>a.from.localeCompare(b.from));
  }
  const latest=rateHistory.length?rateHistory.at(-1).rate:rate;
  if(data.action==="addMember") members.push({id:crypto.randomUUID(),name,email,role,group,hourlyRate:latest,rateHistory,active:true,version:1,muted:[]});
  else {
    if(person.email!==email || person.role!==role) person.version++;
    Object.assign(person,{name,email,role,group,hourlyRate:latest,rateHistory});
  }
}
const pragueClock = new Intl.DateTimeFormat("sv-SE",{
  timeZone:"Europe/Prague",year:"numeric",month:"2-digit",
  day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"
});

// Capacity is Monday first. Composition is a planning note, never an eligibility rule.
function weekPair(plan, day) {
  const weekday = (new Date(day + "T12:00:00Z").getUTCDay() + 6) % 7;
  return plan.capacity.past[day] || plan.closed[day.slice(0,7)]?.week?.[weekday] || plan.capacity.week[weekday];
}
function capacityOn(plan, day) {
  const pair = plan.capacity.days[day] || weekPair(plan, day);
  const closed = dayIsClosed(plan.capacity,day);
  return {closed, pair, goal:closed ? 0 : pair[0] + pair[1]};
}

// Everybody takes one place, no matter what they do and how many shifts they have.
function dayCoverage(plan, day) {
  const {goal} = capacityOn(plan, day);
  const workers = new Set(plan.shifts
    .filter(s => s.day === day && s.status === "confirmed")
    .map(s => s.worker));
  return {goal, count:workers.size};
}

function setCapacity(plan,data) {
  const valid=pair=>Array.isArray(pair) && pair.length===2 &&
    pair.every(n=>Number.isInteger(n) && n>=0 && n<=999);
  if(data.action==="weekCapacity") {
    if(!Array.isArray(data.week)||data.week.length!==7||!data.week.every(valid)) return "Zadej počty pro všech sedm dnů.";
    // The new week starts today. Days which are over keep what they had.
    const today=pragueNow().day;
    for(const day of plannableDays(plan)) if(day<today) plan.capacity.past[day]=weekPair(plan,day);
    plan.capacity.week=data.week;
    return;
  }
  const day=data.day;
  if(!plannable(plan,day)) return "Neplatné datum.";
  if(data.action==="setDayClosed") {
    if(typeof data.closed!=="boolean")return "Neplatný stav dne.";
    delete plan.capacity.closedDays[day];
    delete plan.capacity.openedDays[day];
    if(calendarDay(day)) {
      if(!data.closed)plan.capacity.openedDays[day]=true;
    } else if(data.closed) plan.capacity.closedDays[day]=true;
  } else if(data.action==="resetCapacity") delete plan.capacity.days[day];
  else if(valid(data.pair)) plan.capacity.days[day]=data.pair;
  else return "Zadej nezáporné celé počty.";
}
const timesOverlap = (a,b) => a.start < b.end && b.start < a.end;
const overlaps = (a,b) => a.day === b.day && timesOverlap(a,b);
const activeWorker = (plan,id) => plan.members.some(member => member.id === id && member.active && member.role === "worker");
const confirmedConflict = (plan, worker, slot) => plan.shifts.some(s =>
  s.worker === worker && s.status === "confirmed" &&
  s.day === slot.day && (timesOverlap(s,slot) || (s.actual && timesOverlap(s.actual,slot)))
);

function candidates(plan,shift) {
  if (shift.status !== "open" || dayIsClosed(plan.capacity,shift.day) || plan.closed[shift.day.slice(0,7)]) return [];
  const interests = plan.offerRequests.filter(r => r.shift === shift.id && r.status === "pending")
    .sort((a,b) => a.requestedAt - b.requestedAt);
  const available = shift.absent ? plan.availability.filter(a =>
    a.day === shift.day && a.start <= shift.start && a.end >= shift.end
  ) : [];
  const eligible = new Map();
  for (const candidate of [...interests, ...available]) {
    const {worker} = candidate;
    if (worker === shift.absent || eligible.has(worker) || !activeWorker(plan,worker) ||
        confirmedConflict(plan,worker,shift)) continue;
    eligible.set(worker,candidate);
  }
  return [...eligible.values()];
}

function offerRequestProblem(plan,shift,actor,now=pragueNow()) {
  if (shift?.status !== "open" || shift.absent === actor.id ||
      dayIsClosed(plan.capacity,shift.day) || plan.closed[shift.day.slice(0,7)]) {
    return "Tato nabídka už není dostupná.";
  }
  if (actor.limitWindow!==false && !availableWindow(shift.day,shift.start,now)) {
    return "O volnou směnu jde požádat před jejím začátkem a nejvýš dva měsíce dopředu.";
  }
  if (confirmedConflict(plan,actor.id,shift)) return "Čas se překrývá s tvojí směnou.";
  if (plan.offerRequests.some(r => r.shift === shift.id && r.worker === actor.id && r.status === "pending")) {
    return "O tuto směnu už jsi požádal.";
  }
}

function closeOfferRequests(plan,shift,selectedId) {
  for (const request of plan.offerRequests) {
    if (request.shift !== shift.id || request.status !== "pending") continue;
    request.status = request.id === selectedId ? "confirmed" : "closed";
    request.decidedAt = nowSeconds();
  }
}

function workerCrew(plan,actor,now) {
  const ownDays=new Set(plan.shifts.filter(s=>s.status==="confirmed"&&s.worker===actor.id).map(s=>s.day));
  const peopleById=new Map(plan.members.map(person=>[person.id,person]));
  const byDay=new Map();
  for(const day of plannableDays(plan)){
    if(ownDays.has(day)||(!plan.closed[day.slice(0,7)]&&(actor.limitWindow===false||availableWindow(day,1440,now))))
      byDay.set(day,new Map());
  }
  for(const shift of plan.shifts) {
    if(shift.status!=="confirmed"||!shift.worker||!byDay.has(shift.day))continue;
    const members=byDay.get(shift.day);
    if(!members.has(shift.worker))members.set(shift.worker,new Set());
    members.get(shift.worker).add(["returns","labels"].includes(shift.duty)?shift.duty:"packing");
  }
  return Object.fromEntries([...byDay].map(([day,members])=>{
    const {closed,goal,pair}=capacityOn(plan,day);
    const people=[...members].map(([id,duties])=>({
      name:id===actor.id?"Ty":peopleById.get(id)?.name||"Člen týmu",duties:[...duties]
    }));
    if(goal>0 && people.length>=goal) {
      const girls=[...members.keys()].filter(id=>peopleById.get(id)?.group==="girls").length;
      const shortage=[Math.max(0,pair[0]-girls),Math.max(0,pair[1]-(people.length-girls))];
      if(shortage.some(Boolean)) return [day,{people,limit:goal,closed,shortage}];
    }
    return [day,{people,limit:goal,closed}];
  }));
}

// Who comes when and what is free, for somebody who only looks. Whatever is not listed here stays with the managers:
// e-mails, rates, attendance, reasons and requests.
function projectOverview(plan) {
  const shifts=plan.shifts.filter(s=>s.status!=="open" || !dayIsClosed(plan.capacity,s.day))
    .map(({id,day,start,end,status,worker,duty})=>({id,day,start,end,status,worker,duty}));
  const planned=new Set(shifts.map(shift=>shift.worker));
  return {
    role:"viewer", firstDay:plan.firstDay, lastDay:plan.lastDay, capacity:plan.capacity,
    closed:Object.fromEntries(Object.entries(plan.closed).map(([month,{week}])=>[month,{week}])),
    members:plan.members.filter(person=>planned.has(person.id)).map(({id,name,group,active,role})=>({id,name,group,active,role})),
    shifts, availability:[]
  };
}
function project(plan,actor) {
  if(actor.role==="viewer") return projectOverview(plan);
  if(actor.manager) {
    const replacements=Object.fromEntries(plan.shifts.filter(s=>s.status==="open")
      .map(s=>[s.id,candidates(plan,s).map(a=>a.id)]));
    const reports={};
    for(const month of new Set(plannableDays(plan).map(day=>day.slice(0,7)))) {
      reports[month]=plan.closed[month]?.report||monthlyReport(plan,month);
    }
    return {...plan,reports,replacements,role:"manager",account:actor.account,
      muted:plan.members.find(person=>person.id===actor.account).muted};
  }
  const own = record => record.worker === actor.id;
  const now = pragueNow();
  const crew = workerCrew(plan,actor,now);
  const shifts = plan.shifts.filter(s => own(s) || (
    s.status === "open" && !plan.closed[s.day.slice(0,7)] && crew[s.day] && !crew[s.day].closed &&
    (actor.limitWindow===false || availableWindow(s.day,s.start,now))
  )).map(s => {
    if (s.status !== "open") {
      const {changes, ...visible} = s;
      return visible;
    }
    const {id,day,start,end,status} = s;
    // What the work will be is decided by the manager, workers learn it with the confirmation.
    return {id,day,start,end,status,canRequest:!offerRequestProblem(plan,s,actor,now)};
  });
  const ownOutcomes = [
    ...plan.outcomes.filter(own),
    ...plan.requests.filter(r => own(r) && r.status === "approved").map(r => ({...r,kind:"workerCanceled"}))
  ].map(({day,start,end,kind,reason}) => ({day,start,end,kind,reason}));
  const offerRequests = plan.offerRequests.filter(r => own(r) && r.status !== "confirmed")
    .map(({id,shift,day,start,end,status}) => ({id,shift,day,start,end,status}));
  return {
    role:"worker", firstDay:plan.firstDay, lastDay:plan.lastDay, openUntil:lastDayOf(lastOpenMonth(now)),
    closed:Object.fromEntries(Object.keys(plan.closed).map(m => [m,true])),
    availability:plan.availability.filter(own), shifts, crew, ownOutcomes, offerRequests,
    extras:plan.extras.filter(own).map(({id,day,minutes,reason}) => ({id,day,minutes,reason})),
    muted:plan.members.find(person => person.id === actor.id).muted
  };
}

function pragueNow() {
  const [day,time]=pragueClock.format(new Date()).split(" ");
  const [hour,minute]=time.split(":").map(Number);
  return {day,minutes:hour*60+minute};
}
function shiftUrgent(shift) {
  const local=pragueNow();
  const days=(Date.parse(shift.day)-Date.parse(local.day))/86400000;
  return days*1440+shift.start-local.minutes<1440;
}
function shiftEnded(shift) {
  const local=pragueNow();
  return shift.day<local.day || (shift.day===local.day && shift.end<=local.minutes);
}
function availableWindow(day,start,now=pragueNow()) {
  return day>=now.day && day.slice(0,7)<=lastOpenMonth(now) &&
    (day!==now.day || start>now.minutes);
}
// Hours which do not belong to any shift, so they take no place in the capacity. Written by the manager, so nobody approves them again.
function extraHours(plan,{action,id,worker,day,hours,reason}) {
  if(action==="removeHours") {
    const index=plan.extras.findIndex(entry=>entry.id===id);
    if(index<0)return "Záznam už není dostupný.";
    plan.extras.splice(index,1);
    return;
  }
  if(!activeWorker(plan,worker))return "Vyber brigádníka ze seznamu.";
  if(!plannable(plan,day)||day>pragueNow().day)return "Vyber den, který už byl.";
  const minutes=Math.round(Number(hours)*60);
  if(!["string","number"].includes(typeof hours)||!(minutes>0&&minutes<=6000))return "Zadej počet hodin, nejvýš 100.";
  const text=typeof reason==="string"?reason.trim():"";
  if(!text||text.length>250)return "Napiš, za co hodiny jsou (1 až 250 znaků).";
  plan.extras.push({id:crypto.randomUUID(),worker,day,minutes,reason:text,at:nowSeconds()});
}
// The manager writes down somebody who agreed in another way, or who came without a plan.
function assignShift(plan,{day,duty,worker},time) {
  if(!activeWorker(plan,worker))return "Vyber brigádníka ze seznamu.";
  if(!time||!plannable(plan,day))return "Zkontroluj datum a čas. Konec musí být po začátku.";
  if(dayIsClosed(plan.capacity,day))return "Tento den je zavřený.";
  const shift={id:crypto.randomUUID(),day,...time,worker,status:"confirmed",confirmedAt:nowSeconds(),duty:duty??"packing",changes:[]};
  if(confirmedConflict(plan,worker,shift))return "V tomhle čase už má tenhle člověk jinou směnu.";
  // Nobody has to write the hours of a shift which is over, they are the ones just filled in. They still wait for approval.
  if(shiftEnded(shift))shift.reported=shift.actual=time;
  // What they asked for at the same time is settled by this.
  plan.availability=plan.availability.filter(item=>item.worker!==worker||!overlaps(item,shift));
  plan.shifts.push(shift);
}
function change(plan, data, actor) {
  const {availability, shifts} = plan;
  const {day, action, id} = data;
  const time = interval(data);
  const conflict = "Časy se překrývají s jiným záznamem.";
  const invalid = "Zkontroluj datum a čas. Konec musí být po začátku.";
  const missing = "Záznam už není dostupný.";
  const slot = availability.find(a => a.id === id);
  const shift = shifts.find(s => s.id === id);
  const worker=action==="shift" ? slot?.worker : actor.id;
  if(action==="requestOffer" || action==="accept") {
    const problem=offerRequestProblem(plan,shift,actor);
    if(problem)return problem;
    const {day,start,end,duty}=shift;
    plan.offerRequests.push({
      id:crypto.randomUUID(), shift:shift.id, worker:actor.id,
      day,start,end,duty,status:"pending",requestedAt:nowSeconds()
    });
    return;
  }
  if(action==="withdrawOffer") {
    const index=plan.offerRequests.findIndex(r=>r.id===id && r.worker===actor.id && r.status==="pending");
    if(index<0)return missing;
    plan.offerRequests.splice(index,1);
    return;
  }
  if(shift?.pending && !["grantCancellation","denyCancellation"].includes(action))
    return "Nejdřív musí vedoucí rozhodnout o žádosti o zrušení.";
  if(shift?.approved && ["actual","clearActual","approveHours"].includes(action)) return "Docházka je schválená a uzamčená.";
  if(slot && action==="shift" && !activeWorker(plan,slot.worker))
    return "Nejdřív obnov brigádníka z archivu.";
  if(action==="reschedule") {
    if(!actor.manager||shift?.status!=="confirmed")return missing;
    if(shift.actual)return "Směna má zapsanou docházku.";
    if(!time||!plannable(plan,day))return invalid;
    if(dayIsClosed(plan.capacity,day))return "Tento den je zavřený.";
    const next={day,...time};
    if(shifts.some(s=>s!==shift&&s.status==="confirmed"&&s.worker===shift.worker&&overlaps(s,next)))return conflict;
    if(shift.day===day&&shift.start===time.start&&shift.end===time.end)return "Čas směny se nezměnil.";
    shift.changes.push({kind:"rescheduled",at:nowSeconds(),before:{day:shift.day,start:shift.start,end:shift.end},after:next});
    Object.assign(shift,next);
    return;
  }
  if(["shift","setDuty","assign"].includes(action)) {
    if(!actor.manager)return "Činnost nastavuje vedoucí.";
    if(!["packing","returns","labels"].includes(data.duty??"packing"))return "Neplatná činnost.";
    if(action==="setDuty") {
      if(!shift)return missing;
      shift.duty=data.duty??"packing";
      return;
    }
  }
  if(action==="assign") return assignShift(plan,data,time) || undefined;
  if(action==="editAvailability" && (!slot||slot.worker!==actor.id))return missing;
  if (["availability","editAvailability","shift"].includes(action)) {
    if (!time || !plannable(plan,day)) return invalid;
    if(dayIsClosed(plan.capacity,day))return "Tento den je zavřený.";
    const item = {id:crypto.randomUUID(),day,...time};
    if (worker && shifts.some(s => s.worker===worker && s.status === "confirmed" && overlaps(s,item))) return conflict;
    if (action === "availability" || action==="editAvailability") {
      if(actor.limitWindow!==false && !availableWindow(day,time.start))
        return "Směny jde zadat na tenhle měsíc a dva další, vždy před začátkem směny.";
      item.worker=worker;
      if (availability.some(a => a!==slot && a.worker===worker && overlaps(a,item))) return conflict;
      if(action==="editAvailability")Object.assign(slot,{day,...time});
      else availability.push(item);
    } else {
      if (id && (!slot || slot.day !== day || slot.start > time.start || slot.end < time.end))
        return "Směna musí být v zadané dostupnosti.";
      if(worker) item.worker=worker;
      item.status = id ? "confirmed" : "open";
      item[id ? "confirmedAt" : "offeredAt"]=nowSeconds();
      item.duty=data.duty??"packing";
      item.changes=[];
      if (slot) availability.splice(availability.indexOf(slot),1);
      shifts.push(item);
    }
  } else if (["withdraw","rejectAvailability"].includes(action) && slot) {
    availability.splice(availability.indexOf(slot),1);
  } else if (["remove","cancelShift","noShow"].includes(action) && shift) {
    if(!actor.manager)return "Tuto akci provádí vedoucí.";
    if(shift.actual)return "Nejdřív odeber zapsané hodiny.";
    if(action==="noShow" && (shift.status!=="confirmed" || !shift.worker || !shiftEnded(shift)))
      return "Nedorazil lze označit jen u potvrzené směny po jejím skončení.";
    const reason=typeof data.reason==="string"?data.reason.trim():"";
    if(action==="cancelShift" && (shift.status!=="confirmed"||!shift.worker||!reason||reason.length>250))
      return "U potvrzené směny vyplň důvod zrušení (1 až 250 znaků).";
    if(shift.status==="confirmed" && shift.worker) {
      plan.outcomes.push({id:crypto.randomUUID(),shift:shift.id,worker:shift.worker,day:shift.day,
        start:shift.start,end:shift.end,duty:shift.duty,at:nowSeconds(),reason,kind:action==="noShow"?"noShow":"managerCanceled"});
    }
    if(shift.status==="open")closeOfferRequests(plan,shift);
    shifts.splice(shifts.indexOf(shift),1);
  } else if (action === "replace" && shift?.status === "open") {
    if(dayIsClosed(plan.capacity,shift.day))return "Tento den je zavřený.";
    const match=candidates(plan,shift).find(a=>a.id===data.slot);
    if(!match) return "Náhrada už není dostupná na celou směnu.";
    shift.worker=match.worker;
    shift.status="confirmed";
    shift.confirmedAt=nowSeconds();
    delete shift.absent;
    delete shift.note;
    delete shift.offeredAt;
    closeOfferRequests(plan,shift,match.id);
    const availabilityIndex=availability.indexOf(match);
    if(availabilityIndex>=0)availability.splice(availabilityIndex,1);
  } else if (action === "absence" && shift?.status === "confirmed" && !shift.actual) {
    const reason=typeof data.note==="string"?data.note.trim():"";
    if(!reason || reason.length>250) return "Vyplň důvod zrušení (1 až 250 znaků).";
    shift.pending=crypto.randomUUID();
    delete shift.denied;
    plan.requests.push({id:shift.pending,shift:shift.id,worker:shift.worker,day:shift.day,
      start:shift.start,end:shift.end,reason,requested:nowSeconds(),urgent:shiftUrgent(shift),status:"pending"});
  } else if(["grantCancellation","denyCancellation"].includes(action) && shift?.pending && actor.manager) {
    const record=plan.requests.find(r=>r.id===shift.pending && r.id===data.requestId &&
      r.status==="pending" && r.worker===shift.worker && r.shift===shift.id);
    if(!record) return "Tato žádost už není aktuální.";
    if(action==="grantCancellation" && data.offer!==false && dayIsClosed(plan.capacity,shift.day)) return "Den je zavřený. Otevři ho, nebo zruš směnu bez náhrady.";
    record.decided=nowSeconds();
    delete shift.pending;
    if(action==="grantCancellation") {
      record.status="approved";
      if(data.offer===false) shifts.splice(shifts.indexOf(shift),1);
      else {
        shift.absent=shift.worker;
        delete shift.worker;
        shift.status="open";
        shift.offeredAt=nowSeconds();
        shift.note="";
      }
    } else {
      record.status="denied";
      shift.denied=true;
    }
  } else if(action==="approveHours" && shift?.status==="confirmed" && shift.actual) {
    shift.approved=true;
    shift.approvedAt=nowSeconds();
  } else if(action==="reopenHours" && shift?.approved) {
    delete shift.approved;
    delete shift.approvedAt;
  } else if (action === "actual" && shift?.status === "confirmed") {
    if (!time) return invalid;
    const reason=typeof data.reason==="string"?data.reason.trim():"";
    if(actor.manager && shift.reported && (shift.reported.start!==time.start||shift.reported.end!==time.end)){
      if(!reason||reason.length>250)return "Zadej důvod opravy docházky.";
    }
    if(reason.length>250)return "Důvod může mít nejvýše 250 znaků.";
    if(reason)shift.actualReason=reason;
    if (shifts.some(s => s !== shift && s.worker===shift.worker && s.actual && s.day === shift.day && timesOverlap(s.actual,time))) return conflict;
    if(!actor.manager || !shift.reported) shift.reported=time;
    shift.actual = time;
  } else if (action === "clearActual" && shift?.actual) {
    delete shift.actual;
    delete shift.reported;
    delete shift.actualReason;
  } else return missing;
}
