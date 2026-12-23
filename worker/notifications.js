const defaultAppOrigin = "https://yourgames-rozpis-smen-2027.lufthonza.chatgpt.site";
const dutyNames = {packing:"Balení", returns:"Vratky", labels:"Štítky"};
const noticeDate = new Intl.DateTimeFormat("cs-CZ",{
  weekday:"long", day:"numeric", month:"long", year:"numeric", timeZone:"Europe/Prague"
});

function applicationLink(env, params) {
  let url;
  try {
    url = new URL(env.APP_BASE_URL?.trim() || defaultAppOrigin);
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

function availabilityMail(env, plan, items) {
  const first = items[0];
  const link = applicationLink(env, {pohled:"vedouci", den:first.day});
  if (!link) return "failed";
  const name = plan.members.find(person => person.id === first.worker)?.name || "Soukromý test";
  const label = items.length === 1 ? noticeSlot(first) : countLabel(items.length, ["den", "dny", "dní"]);
  return sendNotice(env, env.TEST_LOGIN_EMAIL?.trim(), "schedule/" + first.id,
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
  return sendNotice(env, env.TEST_LOGIN_EMAIL?.trim(), "absence/" + shift.id + "/" + revision,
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
    const status = await sendNotice(env, workerRecipient(env, plan, worker), keyPrefix + first.id,
      "YourGames · Brigádník · " + title + " · " + label,
      intro + "\n\n" + rows.join("\n") + "\n\nOtevřít moje směny\n" + link);
    if (status !== "sent") result = "failed";
  }
  return result;
}

function workerRecipient(env,plan,worker) {
  return worker==="preview"?env.TEST_LOGIN_EMAIL?.trim():
    env.STAFF_LOGIN_ENABLED==="yes"?plan.members.find(person=>person.id===worker)?.email:null;
}
function shiftDescription(shift) {
  return shift.day + " · " + clockTime(shift.start) + "–" + clockTime(shift.end);
}
function rescheduleMail(env,plan,shift,revision) {
  const {before,after}=shift.changes.at(-1);
  const link=applicationLink(env,{pohled:"brigadnik",den:shift.day});
  if(!link)return "failed";
  return sendNotice(env,workerRecipient(env,plan,shift.worker),"reschedule/"+shift.id+"/"+revision,"YourGames · Změna směny",
    "Původní směna: "+shiftDescription(before)+"\nNová směna: "+shiftDescription(after)+"\n\n"+link);
}
function cancellationMail(env,plan,record) {
  const recipient=workerRecipient(env,plan,record.worker);
  const link=applicationLink(env,{pohled:"brigadnik",den:record.day});
  if(!link)return "failed";
  return sendNotice(env,recipient,"manager-cancel/"+record.id,"YourGames · Směna zrušena",
    "Vedoucí zrušil směnu "+shiftDescription(record)+".\nDůvod: "+record.reason+"\n\n"+link);
}

function notifyRegistration(env,{id,approved,email},trial=false) {
  const recipient=approved && !trial ? email : env.TEST_LOGIN_EMAIL?.trim();
  const params={pohled:approved?"brigadnik":"vedouci"};
  if(trial)params.test="1";
  const link=applicationLink(env,params);
  if(!link)return "failed";
  const subject=approved ? "YourGames · Registrace schválena" : "YourGames · Nová žádost o registraci";
  const intro=trial && approved ? "Zkušební registrace je schválená. Otevři odkaz a zkontroluj výsledek." : approved
    ? "Vedoucí schválil tvoji registraci. Otevři rozpis a zadej, kdy můžeš na směnu."
    : "V rozpisu směn čeká nová žádost o registraci. Po přihlášení ji můžeš schválit nebo zamítnout.";
  return sendNotice(env,recipient,"registration/"+(approved?"approved/":"requested/")+id,
    trial?"[Test] "+subject:subject,(trial?"Soukromá zkouška bez změn v rozpisu.\n\n":"")+intro+"\n\n"+(approved?"Otevřít moje směny":"Otevřít žádosti o registraci")+"\n"+link);
}

async function sendNotice(env,recipient,key,subject,text) {
  const kind="e-mail se neodeslal · "+key.split("/")[0];
  if(!recipient) {
    logError(kind,"chybí příjemce");
    return "failed";
  }
  try {
    const response = await fetch("https://api.resend.com/emails", {
      method:"POST",
      signal:AbortSignal.timeout(8000),
      headers:{Authorization:"Bearer "+env.RESEND_API_KEY,"Content-Type":"application/json",
        "Idempotency-Key":key},
      body:JSON.stringify({
        from:env.RESEND_FROM || "YourGames <onboarding@resend.dev>",
        to:[recipient],
        reply_to:env.TEST_LOGIN_EMAIL?.trim(),
        subject,
        text
      })
    });
    if(!response.ok) logError(kind,"Resend odpověděl "+response.status);
    return response.ok ? "sent" : "failed";
  } catch (error) {
    logError(kind,error);
    return "failed";
  }
}
