const dutyNames = {packing:"Balení", returns:"Vratky", labels:"Štítky"};
const noticeDate = new Intl.DateTimeFormat("cs-CZ",{
  weekday:"long", day:"numeric", month:"long", year:"numeric", timeZone:"Europe/Prague"
});
const noticeMonth = new Intl.DateTimeFormat("cs-CZ",{month:"long", year:"numeric", timeZone:"Europe/Prague"});

function applicationLink(env, params) {
  let url;
  try {
    url = new URL(env.APP_BASE_URL);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password ||
      url.pathname !== "/" || url.search || url.hash) return null;
  url.search = new URLSearchParams(params);
  return url.href;
}

function clockTime(minutes) {
  return String(Math.floor(minutes / 60)).padStart(2, "0") + ":" + String(minutes % 60).padStart(2, "0");
}

function noticeSlot(item) {
  return noticeDate.format(new Date(item.day + "T12:00:00Z")) + " · " +
    clockTime(item.start) + "–" + clockTime(item.end);
}

function countLabel(count, forms) {
  return count + " " + forms[count === 1 ? 0 : count < 5 ? 1 : 2];
}

// What people can turn off in their profile, web/shared.js has the texts. The rest always arrives: a shift changed,
// cancelled or written down by the manager comes as a surprise and nobody would look for it.
const optionalNotices = {
  manager:["availability","offer","absence","registration"],
  worker:["confirmation","decision","offers","month"]
};
const managersOf = plan => plan.members.filter(person => person.active && person.role === "manager");
// "off" says that nobody gets the message because they do not want it, which is not a failure.
function addressed(plan, people, notice) {
  const wanting = people.filter(person => !person.muted.includes(notice));
  return {to:wanting.map(person => person.email), off:people.length > 0 && !wanting.length, replyTo:managersOf(plan)[0]?.email,
    optional:notice && (optionalNotices.manager.includes(notice) ? "vedouci" : "brigadnik")};
}
const toManagers = (plan, notice) => addressed(plan, managersOf(plan), notice);
const toWorker = (env, plan, worker, notice) =>
  addressed(plan, env.STAFF_LOGIN_ENABLED === "yes" ? plan.members.filter(person => person.id === worker) : [], notice);

// What a message says about a shift. Workers must not see the duty of a free one, so it is added only where it belongs.
const slotOf = ({day,start,end}) => ({day,start,end});
const shiftOf = shift => ({...slotOf(shift), duty:dutyNames[shift.duty] ? shift.duty : "packing"});
const shiftCount = count => countLabel(count, ["směna", "směny", "směn"]);

function availabilityMail(env, plan, items) {
  const first = items[0];
  const link = applicationLink(env, {pohled:"vedouci", den:first.day});
  if (!link) return "failed";
  const {name} = plan.members.find(person => person.id === first.worker);
  const label = items.length === 1 ? noticeSlot(first) : countLabel(items.length, ["den", "dny", "dní"]);
  return sendNotice(env, toManagers(plan, "availability"), "schedule/" + first.id,
    "YourGames · Vedoucí · Nová žádost o směnu · " + label,
    {title:"Nová žádost o směnu", lead:name + " žádá o směnu.", shifts:items.map(slotOf), tone:"warn", action:["Zkontrolovat žádost", link]});
}

function absenceMail(env, plan, shift, request, revision) {
  const link = applicationLink(env, {pohled:"vedouci", den:shift.day, vypadek:shift.id});
  if (!link) return "failed";
  const {goal, count} = dayCoverage(plan, shift.day);
  const {name} = plan.members.find(person => person.id === shift.worker);
  const title = (request.urgent ? "Urgentní · " : "") + "Žádost o zrušení směny";
  return sendNotice(env, toManagers(plan, "absence"), "absence/" + shift.id + "/" + revision,
    "YourGames · " + title + " · " + noticeSlot(shift),
    {title, lead:"Žádost čeká na tvoje rozhodnutí. Směna je stále obsazená.", shifts:[shiftOf(shift)], tone:"warn",
      details:[["Brigádník", name], ["Obsazenost dne", count + "/" + goal], ["Důvod", request.reason]], action:["Otevřít žádost a rozhodnout", link]});
}

function offerMail(env, plan, request) {
  const link = applicationLink(env, {pohled:"vedouci", den:request.day, vypadek:request.shift});
  if (!link) return "failed";
  const {name} = plan.members.find(person => person.id === request.worker);
  return sendNotice(env, toManagers(plan, "offer"), "offer/" + request.id,
    "YourGames · Vedoucí · Zájem o volnou směnu · " + noticeSlot(request),
    {title:"Zájem o volnou směnu", lead:name + " má zájem o volnou směnu.", shifts:[slotOf(request)], tone:"warn", action:["Otevřít směnu a rozhodnout", link]});
}

function decisionMail(env, plan, request) {
  const link = applicationLink(env, {pohled:"brigadnik", den:request.day});
  if (!link) return "failed";
  const approved = request.status === "approved";
  const title = "Zrušení směny " + (approved ? "schváleno" : "zamítnuto");
  return sendNotice(env, toWorker(env, plan, request.worker, "decision"), "decision/" + request.id,
    "YourGames · Brigádník · " + title + " · " + noticeSlot(request),
    {title, lead:approved ? "Vedoucí schválil zrušení směny. Už na ni nechoď." : "Vedoucí žádost o zrušení zamítl. Směna platí a máš na ni přijít.",
      shifts:[{...slotOf(request), past:approved}], tone:approved ? "bad" : "ok", action:["Otevřít moje směny", link]});
}

function assignmentMail(env, plan, shift) {
  const link = applicationLink(env, {pohled:"brigadnik", den:shift.day});
  if (!link) return "failed";
  return sendNotice(env, toWorker(env, plan, shift.worker), "assigned/" + shift.id,
    "YourGames · Brigádník · Nová směna · " + noticeSlot(shift),
    {title:"Nová směna", lead:"Vedoucí ti zapsal směnu.", shifts:[shiftOf(shift)], after:"Jestli nemůžeš přijít, požádej v rozpisu o zrušení.",
      action:["Otevřít moje směny", link]});
}

function openMonthMail(env, plan, person, month) {
  const link = applicationLink(env, {pohled:"brigadnik", cast:"pridat", den:month + "-01"});
  const title = "Zadej si směny na " + noticeMonth.format(new Date(month + "-01T12:00:00Z"));
  return composeNotice(env, toWorker(env, plan, person.id, "month"), `month/${month}/${person.id}`, "YourGames · Brigádník · " + title,
    {title, lead:"Otevřel se další měsíc. Vyber dny, kdy můžeš přijít, a vedoucí ti je potvrdí.", action:["Přidat směny", link]});
}

function freeShiftsMail(env, plan, person, shifts) {
  const sorted = [...shifts].sort((a, b) => a.day.localeCompare(b.day) || a.start - b.start), [first] = sorted;
  const link = applicationLink(env, {pohled:"brigadnik", volne:"1"});
  const many = sorted.length > 1, title = many ? "Volné směny" : "Volná směna";
  return composeNotice(env, toWorker(env, plan, person.id, "offers"), `offers/${first.id}/${first.offeredAt}/${person.id}`,
    "YourGames · Brigádník · " + title + " · " + (many ? shiftCount(sorted.length) : noticeSlot(first)),
    {title, lead:many ? "Hledáme někoho na tyhle směny. Když můžeš přijít, požádej o ně v rozpisu." : "Hledáme někoho na tuhle směnu. Když můžeš přijít, požádej o ni v rozpisu.",
      shifts:sorted.map(slotOf), action:["Otevřít volné směny", link]});
}

async function confirmationMail(env, plan, shifts, keyPrefix="schedule/") {
  const byWorker = new Map();
  for (const shift of shifts) {
    if (!byWorker.has(shift.worker)) byWorker.set(shift.worker, []);
    byWorker.get(shift.worker).push(shift);
  }
  const results = [];
  for (const [worker, items] of byWorker) {
    const first = items[0], many = items.length > 1;
    const link = applicationLink(env, {pohled:"brigadnik", den:first.day});
    if (!link) return "failed";
    const title = many ? "Potvrzené směny" : "Potvrzená směna";
    results.push(await sendNotice(env, toWorker(env, plan, worker, "confirmation"), keyPrefix + first.id,
      "YourGames · Brigádník · " + title + " · " + (many ? shiftCount(items.length) : noticeSlot(first)),
      {title, lead:many ? "Vedoucí ti potvrdil tyto směny." : "Vedoucí ti potvrdil směnu.", shifts:items.map(shiftOf), action:["Otevřít moje směny", link]}));
  }
  return ["failed","later","sent","off"].find(status => results.includes(status));
}

function rescheduleMail(env, plan, shift, revision) {
  const {before, after} = shift.changes.at(-1);
  const link = applicationLink(env, {pohled:"brigadnik", den:shift.day});
  if (!link) return "failed";
  return sendNotice(env, toWorker(env, plan, shift.worker), "reschedule/" + shift.id + "/" + revision, "YourGames · Změna směny",
    {title:"Změna směny", lead:"Vedoucí ti změnil termín směny.",
      shifts:[{...slotOf(before), label:"Původní směna", past:true}, {...slotOf(after), label:"Nová směna"}], action:["Otevřít moje směny", link]});
}

function cancellationMail(env, plan, record) {
  const link = applicationLink(env, {pohled:"brigadnik", den:record.day});
  if (!link) return "failed";
  return sendNotice(env, toWorker(env, plan, record.worker), "manager-cancel/" + record.id, "YourGames · Směna zrušena",
    {title:"Směna zrušena", lead:"Vedoucí zrušil tvoji směnu. Už na ni nechoď.", shifts:[{...slotOf(record), past:true}], tone:"bad",
      details:[["Důvod", record.reason]], action:["Otevřít moje směny", link]});
}

function notifyRegistration(env, {id,approved,...people}, trial=false) {
  const link = applicationLink(env, {pohled:approved ? "brigadnik" : "vedouci", ...trial ? {test:"1"} : {}});
  if (!link) return "failed";
  const title = approved ? "Registrace schválena" : "Nová žádost o registraci";
  const lead = trial && approved ? "Zkušební registrace je schválená. Otevři odkaz a zkontroluj výsledek." : approved
    ? "Vedoucí schválil tvoji registraci. Otevři rozpis a zadej, kdy můžeš na směnu."
    : "V rozpisu směn čeká nová žádost o registraci. Po přihlášení ji můžeš schválit nebo zamítnout.";
  return sendNotice(env, people, "registration/" + (approved ? "approved/" : "requested/") + id, (trial ? "[Test] " : "") + "YourGames · " + title,
    {title, lead:(trial ? "Soukromá zkouška bez změn v rozpisu.\n\n" : "") + lead, action:[approved ? "Otevřít moje směny" : "Otevřít žádosti o registraci", link]});
}

// Messages from the server itself wait in the outbox only as {announce}. They are composed when they are being sent,
// so a late one does not offer a shift which is already taken. Nothing comes back when there is no reason to write.
function announcedMail(env, {announce, worker, shifts, month}) {
  const {plan} = transaction(env.DB, "DEFERRED", () => loadPlan(env.DB));
  if (!activeWorker(plan, worker)) return;
  if (announce === "month") return openMonthMail(env, plan, {id:worker}, month)[0];
  const suitable = plan.shifts.filter(shift => shifts.includes(shift.id) && shift.status === "open" && !offerRequestProblem(plan, shift, {id:worker}));
  if (suitable.length) return freeShiftsMail(env, plan, {id:worker}, suitable)[0];
}

// One mail for each address.
function composeNotice(env, {to, replyTo, optional}, key, subject, message) {
  const bodies = messageBodies(env, {...message, profile:optional && applicationLink(env, {pohled:optional, cast:"profil"})});
  return to.map((address, index) => ({to:address, replyTo, subject, ...bodies, key:index ? key + "/" + index : key}));
}

// The change itself is already stored. "later" says that the message waits in the outbox and will be tried again.
async function sendNotice(env, people, key, subject, message) {
  if (people.off) return "off";
  if (!people.to.length) {
    logError("e-mail se neodeslal · " + key.split("/")[0], "chybí příjemce");
    return "failed";
  }
  for (const mail of composeNotice(env, people, key, subject, message)) queueMail(env.DB, mail.key, mail.to, mail);
  const gone = await Promise.all(people.to.map(address => sendTo(env, address)));
  return gone.every(Boolean) ? "sent" : "later";
}
