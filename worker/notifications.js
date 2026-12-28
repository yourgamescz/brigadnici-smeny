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
  return {to:wanting.map(person => person.email), off:people.length > 0 && !wanting.length, replyTo:managersOf(plan)[0]?.email};
}
const toManagers = (plan, notice) => addressed(plan, managersOf(plan), notice);
const toWorker = (env, plan, worker, notice) =>
  addressed(plan, env.STAFF_LOGIN_ENABLED === "yes" ? plan.members.filter(person => person.id === worker) : [], notice);

function availabilityMail(env, plan, items) {
  const first = items[0];
  const link = applicationLink(env, {pohled:"vedouci", den:first.day});
  if (!link) return "failed";
  const {name} = plan.members.find(person => person.id === first.worker);
  const label = items.length === 1 ? noticeSlot(first) : countLabel(items.length, ["den", "dny", "dní"]);
  return sendNotice(env, toManagers(plan, "availability"), "schedule/" + first.id,
    "YourGames · Vedoucí · Nová žádost o směnu · " + label,
    name + " žádá o směnu.\n\n" + items.map(noticeSlot).join("\n") +
    "\n\nZkontrolovat žádost\n" + link);
}

function absenceMail(env, plan, shift, request, revision) {
  const link = applicationLink(env, {pohled:"vedouci", den:shift.day, vypadek:shift.id});
  if (!link) return "failed";
  const {goal, count} = dayCoverage(plan, shift.day);
  const {name} = plan.members.find(person => person.id === shift.worker);
  const title = (request.urgent ? "Urgentní · " : "") + "Žádost o zrušení směny";
  return sendNotice(env, toManagers(plan, "absence"), "absence/" + shift.id + "/" + revision,
    "YourGames · " + title + " · " + noticeSlot(shift),
    `Žádost čeká na tvoje rozhodnutí. Směna je stále obsazená.\nBrigádník: ${name}\nObsazenost dne: ${count}/${goal}\nDůvod: ${request.reason}\n\nOtevřít žádost a rozhodnout\n${link}`);
}

function offerMail(env, plan, request) {
  const link = applicationLink(env, {pohled:"vedouci", den:request.day, vypadek:request.shift});
  if (!link) return "failed";
  const {name} = plan.members.find(person => person.id === request.worker);
  return sendNotice(env, toManagers(plan, "offer"), "offer/" + request.id,
    "YourGames · Vedoucí · Zájem o volnou směnu · " + noticeSlot(request),
    `${name} má zájem o volnou směnu.\n\n${noticeSlot(request)}\n\nOtevřít směnu a rozhodnout\n${link}`);
}

function decisionMail(env, plan, request) {
  const link = applicationLink(env, {pohled:"brigadnik", den:request.day});
  if (!link) return "failed";
  const approved = request.status === "approved";
  return sendNotice(env, toWorker(env, plan, request.worker, "decision"), "decision/" + request.id,
    `YourGames · Brigádník · Zrušení směny ${approved ? "schváleno" : "zamítnuto"} · ${noticeSlot(request)}`,
    (approved ? "Vedoucí schválil zrušení směny. Už na ni nechoď." : "Vedoucí žádost o zrušení zamítl. Směna platí a máš na ni přijít.") +
    "\n\n" + noticeSlot(request) + "\n\nOtevřít moje směny\n" + link);
}

function assignmentMail(env, plan, shift) {
  const link = applicationLink(env, {pohled:"brigadnik", den:shift.day});
  if (!link) return "failed";
  return sendNotice(env, toWorker(env, plan, shift.worker), "assigned/" + shift.id,
    "YourGames · Brigádník · Nová směna · " + noticeSlot(shift),
    `Vedoucí ti zapsal směnu.\n\n${noticeSlot(shift)} · ${dutyNames[shift.duty] || dutyNames.packing}\n\n` +
    `Jestli nemůžeš přijít, požádej v rozpisu o zrušení.\n\nOtevřít moje směny\n${link}`);
}

const turnOffHint = "Tyhle e-maily si můžeš vypnout v rozpisu, klepni na svoje jméno a na Můj profil.";
function openMonthMail(env, plan, person, month) {
  const link = applicationLink(env, {pohled:"brigadnik", cast:"pridat", den:month + "-01"});
  if (!link) return "failed";
  const name = noticeMonth.format(new Date(month + "-01T12:00:00Z"));
  return sendNotice(env, toWorker(env, plan, person.id, "month"), `month/${month}/${person.id}`,
    "YourGames · Brigádník · Zadej si směny na " + name,
    `Už si můžeš zadat směny na ${name}. Vyber dny, kdy můžeš přijít, a vedoucí ti je potvrdí.\n\nPřidat směny\n${link}\n\n${turnOffHint}`);
}
function freeShiftsMail(env, plan, person, shifts) {
  const sorted = [...shifts].sort((a, b) => a.day.localeCompare(b.day) || a.start - b.start), [first] = sorted;
  const link = applicationLink(env, {pohled:"brigadnik", volne:"1"});
  if (!link) return "failed";
  const many = sorted.length > 1;
  return sendNotice(env, toWorker(env, plan, person.id, "offers"), `offers/${first.id}/${first.offeredAt}/${person.id}`,
    "YourGames · Brigádník · " + (many ? "Volné směny · " + countLabel(sorted.length, ["směna", "směny", "směn"]) : "Volná směna · " + noticeSlot(first)),
    (many ? "Hledáme někoho na tyhle směny. Když můžeš přijít, požádej o ně v rozpisu." : "Hledáme někoho na tuhle směnu. Když můžeš přijít, požádej o ni v rozpisu.") +
    "\n\n" + sorted.map(noticeSlot).join("\n") + "\n\nOtevřít volné směny\n" + link +
    "\n\n" + turnOffHint);
}

async function confirmationMail(env, plan, shifts, keyPrefix="schedule/") {
  const byWorker = new Map();
  for (const shift of shifts) {
    if (!byWorker.has(shift.worker)) byWorker.set(shift.worker, []);
    byWorker.get(shift.worker).push(shift);
  }
  const results = [];
  for (const [worker, items] of byWorker) {
    const first = items[0];
    const link = applicationLink(env, {pohled:"brigadnik", den:first.day});
    if (!link) return "failed";
    const plural = items.length > 1;
    const label = plural ? countLabel(items.length, ["směna", "směny", "směn"]) : noticeSlot(first);
    const title = plural ? "Potvrzené směny" : "Potvrzená směna";
    const intro = plural ? "Vedoucí ti potvrdil tyto směny." : "Vedoucí ti potvrdil směnu.";
    const rows = items.map(s => noticeSlot(s) + " · " + (dutyNames[s.duty] || dutyNames.packing));
    results.push(await sendNotice(env, toWorker(env, plan, worker, "confirmation"), keyPrefix + first.id,
      "YourGames · Brigádník · " + title + " · " + label,
      intro + "\n\n" + rows.join("\n") + "\n\nOtevřít moje směny\n" + link));
  }
  return ["failed","sent","off"].find(status => results.includes(status));
}

function shiftDescription(shift) {
  return shift.day + " · " + clockTime(shift.start) + "–" + clockTime(shift.end);
}
function rescheduleMail(env,plan,shift,revision) {
  const {before,after}=shift.changes.at(-1);
  const link=applicationLink(env,{pohled:"brigadnik",den:shift.day});
  if(!link)return "failed";
  return sendNotice(env,toWorker(env,plan,shift.worker),"reschedule/"+shift.id+"/"+revision,"YourGames · Změna směny",
    "Původní směna: "+shiftDescription(before)+"\nNová směna: "+shiftDescription(after)+"\n\n"+link);
}
function cancellationMail(env,plan,record) {
  const link=applicationLink(env,{pohled:"brigadnik",den:record.day});
  if(!link)return "failed";
  return sendNotice(env,toWorker(env,plan,record.worker),"manager-cancel/"+record.id,"YourGames · Směna zrušena",
    "Vedoucí zrušil směnu "+shiftDescription(record)+".\nDůvod: "+record.reason+"\n\n"+link);
}

function notifyRegistration(env,{id,approved,...people},trial=false) {
  const params={pohled:approved?"brigadnik":"vedouci"};
  if(trial)params.test="1";
  const link=applicationLink(env,params);
  if(!link)return "failed";
  const subject=approved ? "YourGames · Registrace schválena" : "YourGames · Nová žádost o registraci";
  const intro=trial && approved ? "Zkušební registrace je schválená. Otevři odkaz a zkontroluj výsledek." : approved
    ? "Vedoucí schválil tvoji registraci. Otevři rozpis a zadej, kdy můžeš na směnu."
    : "V rozpisu směn čeká nová žádost o registraci. Po přihlášení ji můžeš schválit nebo zamítnout.";
  return sendNotice(env,people,"registration/"+(approved?"approved/":"requested/")+id,
    trial?"[Test] "+subject:subject,(trial?"Soukromá zkouška bez změn v rozpisu.\n\n":"")+intro+"\n\n"+(approved?"Otevřít moje směny":"Otevřít žádosti o registraci")+"\n"+link);
}

// Sends one message to each address. A failure is only logged, the change itself is already stored.
async function sendNotice(env,{to,replyTo,off},key,subject,text) {
  if(off) return "off";
  const kind="e-mail se neodeslal · "+key.split("/")[0];
  if(!to.length) logError(kind,"chybí příjemce");
  const results=await Promise.allSettled(to.map((address,index)=>
    env.sendMail({to:address,replyTo,subject,text,key:index?key+"/"+index:key})));
  for(const {reason} of results.filter(result=>result.status==="rejected")) logError(kind,reason);
  return to.length && results.every(result=>result.status==="fulfilled") ? "sent" : "failed";
}
