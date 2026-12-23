const dutyNames = {packing:"Balení", returns:"Vratky", labels:"Štítky"};
const noticeDate = new Intl.DateTimeFormat("cs-CZ",{
  weekday:"long", day:"numeric", month:"long", year:"numeric", timeZone:"Europe/Prague"
});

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

const managerEmails = plan => plan.members.filter(person => person.active && person.role === "manager").map(person => person.email);
// The worker called "preview" is a manager trying out the worker's view.
function workerEmails(env, plan, worker) {
  if (worker === "preview") return managerEmails(plan).slice(0, 1);
  const member = env.STAFF_LOGIN_ENABLED === "yes" && plan.members.find(person => person.id === worker);
  return member ? [member.email] : [];
}

function availabilityMail(env, plan, items) {
  const first = items[0];
  const link = applicationLink(env, {pohled:"vedouci", den:first.day});
  if (!link) return "failed";
  const name = plan.members.find(person => person.id === first.worker)?.name || "Soukromý test";
  const label = items.length === 1 ? noticeSlot(first) : countLabel(items.length, ["den", "dny", "dní"]);
  return sendNotice(env, {to:managerEmails(plan), replyTo:managerEmails(plan)[0]}, "schedule/" + first.id,
    "YourGames · Vedoucí · Nová žádost o směnu · " + label,
    name + " požádal o směnu.\n\n" + items.map(noticeSlot).join("\n") +
    "\n\nZkontrolovat žádost\n" + link);
}

function absenceMail(env, plan, shift, request, revision) {
  const link = applicationLink(env, {pohled:"vedouci", den:shift.day, vypadek:shift.id});
  if (!link) return "failed";
  const {goal, count} = packingCoverage(plan, shift.day);
  const name = plan.members.find(person => person.id === shift.worker)?.name || "Soukromý test";
  const title = (request.urgent ? "Urgentní · " : "") + "Žádost o zrušení směny";
  return sendNotice(env, {to:managerEmails(plan), replyTo:managerEmails(plan)[0]}, "absence/" + shift.id + "/" + revision,
    "YourGames · " + title + " · " + noticeSlot(shift),
    `Žádost čeká na tvoje rozhodnutí. Směna je stále obsazená.\nBrigádník: ${name}\nObsazenost dne: ${count}/${goal}\nDůvod: ${request.reason}\n\nOtevřít žádost a rozhodnout\n${link}`);
}

async function confirmationMail(env, plan, shifts, keyPrefix="schedule/") {
  const byWorker = new Map();
  for (const shift of shifts) {
    if (!byWorker.has(shift.worker)) byWorker.set(shift.worker, []);
    byWorker.get(shift.worker).push(shift);
  }
  let result = "sent";
  for (const [worker, items] of byWorker) {
    const first = items[0];
    const link = applicationLink(env, {pohled:"brigadnik", den:first.day});
    if (!link) return "failed";
    const plural = items.length > 1;
    const label = plural ? countLabel(items.length, ["směna", "směny", "směn"]) : noticeSlot(first);
    const title = plural ? "Potvrzené směny" : "Potvrzená směna";
    const intro = plural ? "Vedoucí ti potvrdil tyto směny." : "Vedoucí ti potvrdil směnu.";
    const rows = items.map(s => noticeSlot(s) + " · " + (dutyNames[s.duty] || dutyNames.packing));
    const status = await sendNotice(env, {to:workerEmails(env, plan, worker), replyTo:managerEmails(plan)[0]}, keyPrefix + first.id,
      "YourGames · Brigádník · " + title + " · " + label,
      intro + "\n\n" + rows.join("\n") + "\n\nOtevřít moje směny\n" + link);
    if (status !== "sent") result = "failed";
  }
  return result;
}

function shiftDescription(shift) {
  return shift.day + " · " + clockTime(shift.start) + "–" + clockTime(shift.end);
}
function rescheduleMail(env,plan,shift,revision) {
  const {before,after}=shift.changes.at(-1);
  const link=applicationLink(env,{pohled:"brigadnik",den:shift.day});
  if(!link)return "failed";
  return sendNotice(env,{to:workerEmails(env,plan,shift.worker),replyTo:managerEmails(plan)[0]},"reschedule/"+shift.id+"/"+revision,"YourGames · Změna směny",
    "Původní směna: "+shiftDescription(before)+"\nNová směna: "+shiftDescription(after)+"\n\n"+link);
}
function cancellationMail(env,plan,record) {
  const link=applicationLink(env,{pohled:"brigadnik",den:record.day});
  if(!link)return "failed";
  return sendNotice(env,{to:workerEmails(env,plan,record.worker),replyTo:managerEmails(plan)[0]},"manager-cancel/"+record.id,"YourGames · Směna zrušena",
    "Vedoucí zrušil směnu "+shiftDescription(record)+".\nDůvod: "+record.reason+"\n\n"+link);
}

function notifyRegistration(env,{id,approved,to,replyTo},trial=false) {
  const params={pohled:approved?"brigadnik":"vedouci"};
  if(trial)params.test="1";
  const link=applicationLink(env,params);
  if(!link)return "failed";
  const subject=approved ? "YourGames · Registrace schválena" : "YourGames · Nová žádost o registraci";
  const intro=trial && approved ? "Zkušební registrace je schválená. Otevři odkaz a zkontroluj výsledek." : approved
    ? "Vedoucí schválil tvoji registraci. Otevři rozpis a zadej, kdy můžeš na směnu."
    : "V rozpisu směn čeká nová žádost o registraci. Po přihlášení ji můžeš schválit nebo zamítnout.";
  return sendNotice(env,{to,replyTo},"registration/"+(approved?"approved/":"requested/")+id,
    trial?"[Test] "+subject:subject,(trial?"Soukromá zkouška bez změn v rozpisu.\n\n":"")+intro+"\n\n"+(approved?"Otevřít moje směny":"Otevřít žádosti o registraci")+"\n"+link);
}

// Sends one message to each address. A failure is only logged, the change itself is already stored.
async function sendNotice(env,{to,replyTo},key,subject,text) {
  const kind="e-mail se neodeslal · "+key.split("/")[0];
  if(!to.length) logError(kind,"chybí příjemce");
  const results=await Promise.allSettled(to.map((address,index)=>
    env.sendMail({to:address,replyTo,subject,text,key:index?key+"/"+index:key})));
  for(const {reason} of results.filter(result=>result.status==="rejected")) logError(kind,reason);
  return to.length && results.every(result=>result.status==="fulfilled") ? "sent" : "failed";
}
