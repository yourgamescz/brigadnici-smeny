const workerActions = ["setNotice","availability","editAvailability","withdraw","requestOffer","withdrawOffer","accept","absence","actual","clearActual"];
const managerActions = ["setNotice",...teamActions,"approveRegistration","rejectRegistration","rotateInvite","closeMonth","reopenMonth","exportHours",
  "grantCancellation","denyCancellation","weekCapacity","dayCapacity","resetCapacity","setDayClosed","approveHours","reopenHours","replace",
  "approve","rejectAvailability","rejectAvailabilityBatch","shift","assign","setDuty","reschedule","remove","cancelShift","resendCancellation","noShow","actual","clearActual","addHours","removeHours"];

const stale = () => reply({error:"Tenhle záznam se mezitím změnil. Zkontroluj aktuální údaje a zkus to znovu."},409);
const invalid = (error) => reply({error},400);

// People work at the same time, so a request collides only when a record it works with
// has changed or disappeared since the revision the person was looking at.
function outdated({action,id,slot,entries,revision:seen}, revision, changedAt) {
  if (!Number.isInteger(seen) || seen > revision) return true;
  if (seen === revision) return false;
  const batch = ["approve","rejectAvailabilityBatch"].includes(action) && Array.isArray(entries) ? entries.map(entry => entry?.id) : [];
  const targets = action === "weekCapacity" ? [weekRecord] : [id, slot, ...batch].filter(Boolean);
  return targets.some(target => !(changedAt.get(target) <= seen));
}

async function schedule(env, actor, data) {
  if (!data) {
    const {plan,revision} = transaction(env.DB,"DEFERRED",() => loadPlan(env.DB));
    return view(env,plan,actor,revision);
  }
  // No await inside: the plan is read, checked and saved as one step.
  const {response,plan,revision,notify} = transaction(env.DB,"IMMEDIATE",() => {
    const {plan,revision,changedAt} = loadPlan(env.DB);
    const before = snapshot(plan);
    const result = handle(env,plan,actor,data,revision,changedAt);
    if (result instanceof Response) return {response:result};
    if (result.save === false) return {plan,revision,notify:result.notify};
    savePlan(env.DB,before,plan,revision+1);
    return {plan,revision:revision+1,notify:result.notify};
  });
  if (response) return response;
  // E-mails go out only after the change is stored.
  const notification = await notify?.(revision);
  if (actor.applicant) return reply({registration:"pending",revision,notification});
  return reply({...project(plan,actor),revision,notification});
}

const isStaff = (actor) => actor.role === "worker";
// Checked again inside the transaction, the role may have changed since the request came.
const currentUser = (plan, actor) => plan.members.find(person => person.active && person.id === actor.account &&
  person.version === actor.version && person.role === actor.role);
const waitingRoom = (plan, actor, revision) => reply({
  registration:plan.registrations.some(request => request.email === actor.applicant) ? "pending" : "new",
  revision
});
const canApply = (env, plan, actor) => env.SELF_REGISTRATION === "yes" && !plan.members.some(person => person.email === actor.applicant);

function view(env, plan, actor, revision) {
  if (actor.applicant) return canApply(env,plan,actor) ? waitingRoom(plan,actor,revision) : forbidden();
  const user = currentUser(plan,actor);
  if (!user) return forbidden();
  if (isStaff(actor) && !user.name) return reply({role:"worker",needsName:true,revision});
  return reply({...project(plan,actor),revision});
}

// Applies the request to the plan. Returns a Response when nothing should be saved,
// otherwise {notify}, a function that sends the related e-mails after saving.
function handle(env, plan, actor, data, revision, changedAt) {
  if (actor.applicant) return register(env,plan,actor,data,revision);
  const user = currentUser(plan,actor);
  if (!user) return forbidden();
  if (isStaff(actor) && !user.name) return completeProfile(user,data);

  // Somebody who only looks has no actions at all.
  const allowed = {manager:managerActions,worker:workerActions}[actor.role] || [];
  if (!allowed.includes(data.action)) return forbidden();
  if (outdated(data,revision,changedAt)) return stale();
  if (!actor.manager && !ownsRecord(plan,actor,data)) return forbidden();

  if (data.action === "setNotice") return setNotice(user,data);
  if (data.action === "resendCancellation") {
    const record = plan.outcomes.find(item => item.id === data.id && item.kind === "managerCanceled" && item.reason);
    if (!record) return reply({error:"Zrušená směna nebyla nalezena."},404);
    return {save:false,notify:() => cancellationMail(env,plan,record)};
  }
  if (data.action === "exportHours") {
    if (!plannableMonth(plan,data.month)) return invalid("Neplatný měsíc.");
    const closed = plan.closed[data.month];
    return excelReport(closed?.report || monthlyReport(plan,data.month),data.month,closed);
  }
  if (["closeMonth","reopenMonth"].includes(data.action)) {
    const error = monthAction(plan,data);
    return error ? invalid(error) : {};
  }
  const frozen = frozenRecords(plan);
  const result = apply(env,plan,actor,data);
  if (!(result instanceof Response) && frozen !== frozenRecords(plan)) {
    return reply({error:"Uzavřený měsíc nelze měnit. Nejdřív ho musí vedoucí otevřít."},423);
  }
  return result;
}

const workersToTell = plan => plan.members.filter(person => person.name && activeWorker(plan,person.id));

// Tells workers about free shifts. One message covers everything offered since the last one and waits until the manager
// adds nothing for a while. The server calls it every minute. The messages are stored together with the mark, so nobody is left out.
function announceOffers(env, quiet=600) {
  transaction(env.DB,"IMMEDIATE",() => {
    const news = newOffers(env.DB);
    if (!news || news.latest > nowSeconds()-quiet) return;
    markOffersAnnounced(env.DB,news.latest);
    const {plan} = loadPlan(env.DB);
    const shifts = plan.shifts.filter(shift => shift.status === "open" && shift.offeredAt > news.previous).map(shift => shift.id);
    for (const {id,email} of workersToTell(plan)) queueMail(env.DB,`offers/${news.latest}/${id}`,email,{announce:"offers",worker:id,shifts});
  });
}

// Another month opens on the first day of each month and workers hear about it in the morning.
// The very first run only remembers where it starts.
function announceMonth(env) {
  transaction(env.DB,"IMMEDIATE",() => {
    const now = pragueNow(), month = lastOpenMonth(now), known = announcedMonth(env.DB);
    if (known >= month || known && now.minutes < 9*60) return;
    markMonthAnnounced(env.DB,month);
    if (!known) return;
    for (const {id,email} of workersToTell(loadPlan(env.DB).plan)) queueMail(env.DB,`month/${month}/${id}`,email,{announce:"month",worker:id,month});
  });
}

// Everybody decides only about their own e-mails.
function setNotice(user, {notice,on}) {
  if (!optionalNotices[user.role].includes(notice) || typeof on !== "boolean") return invalid("Tenhle e-mail vypnout nejde.");
  user.muted = [...user.muted.filter(name => name !== notice),...on ? [] : [notice]];
  return {};
}

function register(env, plan, actor, data, revision) {
  if (!canApply(env,plan,actor) || data.action !== "register" || "email" in data || "id" in data) return forbidden();
  if (plan.registrations.some(request => request.email === actor.applicant)) return waitingRoom(plan,actor,revision);
  const name = profileName(data.name);
  if (!validName(name)) return invalid("Vyplň jméno bez e-mailové adresy.");
  if (!validGroup(data.group)) return invalid("Vyber, jestli jsi holka, nebo kluk.");
  const request = {id:crypto.randomUUID(),name,email:actor.applicant,group:data.group};
  plan.registrations.push(request);
  return {notify:() => notifyRegistration(env,{id:request.id,approved:false,...toManagers(plan,"registration")})};
}

function completeProfile(member, data) {
  if (data.action !== "completeProfile" || "id" in data || "email" in data) return forbidden();
  const name = profileName(data.name);
  if (!validName(name)) return invalid("Zadej jméno bez e-mailové adresy (nejvýše 80 znaků).");
  member.name = name;
  return {};
}

function ownsRecord(plan, actor, {action,id}) {
  const own = (records) => records.some(record => record.id === id && record.worker === actor.id);
  if (["withdraw","editAvailability"].includes(action)) return own(plan.availability);
  if (action === "withdrawOffer") return own(plan.offerRequests);
  if (["absence","actual","clearActual"].includes(action)) return own(plan.shifts);
  return true;
}

function decideRegistration(env, plan, actor, {action,id}) {
  const index = plan.registrations.findIndex(request => request.id === id);
  if (index < 0) return stale();
  const [{name,email,group}] = plan.registrations.splice(index,1);
  if (action === "rejectRegistration") return {};
  const error = manage(plan,{action:"addMember",name,email,group},actor);
  return error ? invalid(error) : {notify:() => notifyRegistration(env,{id,approved:true,to:[email],replyTo:managersOf(plan)[0]?.email})};
}

function addAvailability(env, plan, actor, data) {
  const entries = data.entries === undefined ? [data] : data.entries;
  if (!Array.isArray(entries) || !entries.length || entries.length > 365) return invalid("Vyber alespoň jeden den.");
  const previousCount = plan.availability.length;
  const seen = new Set();
  for (const entry of entries) {
    if (!entry || typeof entry.day !== "string" || seen.has(entry.day)) return invalid("Každý den zadej jen jednou.");
    seen.add(entry.day);
    const error = change(plan,{action:"availability",day:entry.day,start:entry.start,end:entry.end},actor);
    if (error) return invalid(entry.day.slice(0,10)+" · "+error);
  }
  const added = plan.availability.slice(previousCount).sort((a,b) => a.day.localeCompare(b.day));
  return {notify:() => availabilityMail(env,plan,added)};
}

function approveAvailability(env, plan, actor, {entries}) {
  if (!Array.isArray(entries) || !entries.length || entries.length > 365) return invalid("Vyber 1 až 365 směn.");
  for (const entry of entries) {
    const slot = plan.availability.find(item => item.id === entry?.id);
    if (!slot) return invalid("Vybraná dostupnost už není k dispozici.");
    const error = change(plan,{action:"shift",id:slot.id,day:slot.day,start:entry.start,end:entry.end,duty:entry.duty},actor);
    if (error) return invalid(slot.day+" · "+error);
  }
  const added = plan.shifts.slice(-entries.length).sort((a,b) => a.day.localeCompare(b.day) || a.start-b.start);
  return {notify:() => confirmationMail(env,plan,added)};
}

function rejectAvailabilityBatch(plan,{worker,entries}) {
  if(!Array.isArray(entries) || !entries.length || entries.some(entry=>typeof entry?.id!=="string"))
    return invalid("Vyber čekající žádosti o směnu.");
  const ids=new Set(entries.map(entry=>entry.id));
  if(ids.size!==entries.length) return invalid("Každou žádost zadej jen jednou.");
  const matching=plan.availability.filter(a=>ids.has(a.id));
  if(matching.length!==ids.size || matching.some(a=>a.worker!==worker))
    return invalid("Některá žádost už není dostupná nebo patří jinému člověku.");
  plan.availability=plan.availability.filter(a=>!ids.has(a.id));
  return {};
}

function apply(env, plan, actor, data) {
  const {action,id} = data;
  if (action === "approveRegistration" || action === "rejectRegistration") return decideRegistration(env,plan,actor,data);
  if (action === "rotateInvite") {
    if (!registrationEnabled(env)) return invalid("Registrace zatím není na serveru zapnutá.");
    plan.invite = inviteToken();
    return {};
  }
  if (action === "availability") return addAvailability(env,plan,actor,data);
  if (action === "approve") return approveAvailability(env,plan,actor,data);
  if (action === "rejectAvailabilityBatch") return rejectAvailabilityBatch(plan,data);
  const error = ["weekCapacity","dayCapacity","resetCapacity","setDayClosed"].includes(action) ? setCapacity(plan,data)
    : teamActions.includes(action) ? manage(plan,data,actor)
    : ["addHours","removeHours"].includes(action) ? extraHours(plan,data)
    : change(plan,data,actor);
  if (error) return invalid(error);

  const shift = plan.shifts.find(item => item.id === id);
  if (action === "reschedule") return {notify:revision => rescheduleMail(env,plan,shift,revision)};
  if (["requestOffer","accept"].includes(action)) return {notify:() => offerMail(env,plan,plan.offerRequests.at(-1))};
  if (["grantCancellation","denyCancellation"].includes(action)) {
    const request = plan.requests.find(item => item.id === data.requestId);
    return {notify:() => decisionMail(env,plan,request)};
  }
  if (action === "cancelShift") return {notify:() => cancellationMail(env,plan,plan.outcomes.at(-1))};
  if (action === "absence") return {notify:revision => absenceMail(env,plan,shift,plan.requests.at(-1),revision)};
  if (action === "replace") return {notify:revision => confirmationMail(env,plan,[shift],"replacement/"+revision+"/")};
  // Whoever was at work today knows about it, a shift which is still ahead is news.
  if (action === "assign") return shiftEnded(plan.shifts.at(-1)) ? {} : {notify:() => assignmentMail(env,plan,plan.shifts.at(-1))};
  if (action === "shift" && id) return {notify:() => confirmationMail(env,plan,[plan.shifts.at(-1)])};
  return {};
}
