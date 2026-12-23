async function schedule(env, account, actor, data) {
  const db = env.DB;
  const row = await db.prepare("SELECT revision,payload FROM schedules WHERE account=?").bind(account).first();
  const revision = row?.revision ?? 0;
  const plan = row ? JSON.parse(row.payload) : {availability:[],shifts:[]};
  plan.closed ??= {};
  plan.monthLog ??= [];
  plan.members ??= [];
  plan.registrations ??= [];
  const trialView=(rev,notification)=>reply({
    trial:true,revision:rev,notification,
    registration:plan.approved?"approved":plan.registrations.length?"pending":"new",
    ...(actor.manager?{registrations:plan.registrations}:{})
  });
  if(actor.trial) {
    if(!data) return trialView(revision);
    if(actor.manager) {
      if(!["approveRegistration","rejectRegistration","resetTrial"].includes(data.action)) return forbidden();
    } else {
      if(data.action!=="register" || "email" in data || "id" in data) return forbidden();
      if(plan.approved || plan.registrations.length) return trialView(revision);
    }
  }
  const registrationView=()=>reply({
    registration:plan.registrations.some(r=>r.email===actor.applicant)?"pending":"new",
    canManage:false,revision
  });
  if(actor.applicant && !actor.trial) {
    if(env.SELF_REGISTRATION!=="yes" || plan.members.some(p=>p.email===actor.applicant)) return forbidden();
    if(!data) return registrationView();
    if(data.action!=="register" || "email" in data || "id" in data) return forbidden();
    if(plan.registrations.some(r=>r.email===actor.applicant)) return registrationView();
  }
  plan.requests ??= [];
  plan.outcomes ??= [];
  plan.offerRequests ??= [];
  plan.capacity ??= defaultCapacity();
  for(const a of plan.availability) a.worker ??= "preview";
  for(const s of plan.shifts) {
    if(s.actual && !s.reported) s.reported={...s.actual};
    if(s.status==="confirmed") s.worker ??= "preview";
    else if("note" in s) s.absent ??= "preview";
  }
  const staff=!actor.manager && !actor.preview && !actor.applicant;
  const member=staff && plan.members.find(p=>p.active && p.id===actor.id && p.version===actor.version);
  if(staff && !member) return forbidden();
  const needsName=staff && !member.name;
  if(needsName && !data) return reply({role:"worker",canManage:false,needsName:true,revision});
  if (!data) return reply({...project(plan,actor),revision});
  if(actor.applicant || needsName) {
    if(needsName && (data.action!=="completeProfile" || "id" in data || "email" in data)) return forbidden();
  } else if(!actor.manager) {
    if(!["availability","editAvailability","withdraw","requestOffer","withdrawOffer","accept","absence","actual","clearActual"].includes(data.action)) return forbidden();
    if(["withdraw","editAvailability"].includes(data.action) && !plan.availability.some(a=>a.id===data.id && a.worker===actor.id)) return forbidden();
    if(data.action==="withdrawOffer" && !plan.offerRequests.some(r=>r.id===data.id && r.worker===actor.id)) return forbidden();
    if(["absence","actual","clearActual"].includes(data.action) && !plan.shifts.some(s=>s.id===data.id && s.worker===actor.id)) return forbidden();
  } else if(!actor.trial && ![...teamActions,"approveRegistration","rejectRegistration","rotateInvite","closeMonth","reopenMonth","exportHours","grantCancellation","denyCancellation","weekCapacity","dayCapacity","resetCapacity","setDayClosed","approveHours","reopenHours","replace","approve","shift","setDuty","reschedule","remove","cancelShift","resendCancellation","noShow","actual","clearActual"].includes(data.action)) return forbidden();
  const stale = () => reply({error:"Rozpis se mezitím změnil. Zkontroluj aktuální údaje a zkus to znovu."},409);
  if (revision !== data.revision) return stale();
  if(data.action==="resendCancellation") {
    const record=plan.outcomes.find(item=>item.id===data.id&&item.kind==="managerCanceled"&&item.reason);
    if(!record)return reply({error:"Zrušená směna nebyla nalezena."},404);
    const notification=await cancellationMail(env,plan,record);
    return reply({...project(plan,actor),revision,notification});
  }
  if(data.action==="exportHours") {
    if(typeof data.month!=="string"||!monthPattern.test(data.month)) return reply({error:"Neplatný měsíc."},400);
    const closed=plan.closed[data.month];
    return excelReport(closed?.report||monthlyReport(plan,data.month),data.month,closed);
  }
  let registrationNotice;
  const previousCount = plan.availability.length;
  const closing=["closeMonth","reopenMonth"].includes(data.action);
  const before=closing?null:frozenRecords(plan);
  if(actor.trial && data.action==="resetTrial") {
    plan.registrations=[];
    delete plan.approved;
  } else if(actor.applicant) {
    const name=actor.trial?"Soukromý test":profileName(data.name);
    if(!validName(name)) return reply({error:"Vyplň jméno bez e-mailové adresy."},400);
    const request={id:crypto.randomUUID(),name,...(actor.trial?{}:{email:actor.applicant})};
    plan.registrations.push(request);
    registrationNotice={id:request.id,approved:false};
  } else if(data.action==="approveRegistration" || data.action==="rejectRegistration") {
    const index=plan.registrations.findIndex(r=>r.id===data.id);
    if(index<0) return stale();
    const [pending]=plan.registrations.splice(index,1);
    if(data.action==="approveRegistration") {
      registrationNotice={id:pending.id,approved:true,email:pending.email};
      if(actor.trial) plan.approved=true;
      else {
        const error=manage(plan,{action:"addMember",name:pending.name,email:pending.email},env);
        if(error) return reply({error},400);
      }
    }
  } else if(data.action==="rotateInvite") {
    if(!registrationEnabled(env)) return reply({error:"Registrace zatím není na serveru zapnutá."},400);
    plan.invite=inviteToken();
  } else if(needsName) {
    const name=profileName(data.name);
    if(!validName(name)) return reply({error:"Zadej jméno bez e-mailové adresy (nejvýše 80 znaků)."},400);
    member.name=name;
  } else if(closing) {
    const error=monthAction(plan,data);
    if(error) return reply({error},400);
  } else
  if(["weekCapacity","dayCapacity","resetCapacity","setDayClosed"].includes(data.action)) {
    const error=setCapacity(plan,data);
    if(error) return reply({error},400);
  } else if(teamActions.includes(data.action)) {
    const error=manage(plan,data,env);
    if(error) return reply({error},400);
  } else if (data.action === "availability") {
    const entries = data.entries === undefined ? [data] : data.entries;
    if (!Array.isArray(entries) || !entries.length || entries.length > 365)
      return reply({error:"Vyber alespoň jeden den."},400);
    const seen = new Set();
    for (const entry of entries) {
      if (!entry || typeof entry.day !== "string" || seen.has(entry.day))
        return reply({error:"Každý den zadej jen jednou."},400);
      seen.add(entry.day);
      const error = change(plan,{action:"availability",day:entry.day,start:entry.start,end:entry.end},actor);
      if (error) return reply({error:entry.day.slice(0,10)+" · "+error},400);
    }
  } else if (data.action === "approve") {
    if (!Array.isArray(data.entries) || !data.entries.length || data.entries.length > 365)
      return reply({error:"Vyber 1 až 365 směn."},400);
    for (const entry of data.entries) {
      const slot = plan.availability.find(a=>a.id===entry?.id);
      if (!slot) return reply({error:"Vybraná dostupnost už není k dispozici."},400);
      const error = change(plan,{action:"shift",id:slot.id,day:slot.day,start:entry.start,end:entry.end,duty:entry.duty},actor);
      if (error) return reply({error:slot.day+" · "+error},400);
    }
  } else {
    const error = change(plan,data,actor);
    if (error) return reply({error},400);
  }
  if(!closing && before!==frozenRecords(plan)) return reply({error:"Uzavřený měsíc nelze měnit. Nejdřív ho musí vedoucí otevřít."},423);
  const updated = await db.prepare(
    "INSERT INTO schedules VALUES(?,?,?) ON CONFLICT(account) DO UPDATE SET revision=excluded.revision,payload=excluded.payload WHERE schedules.revision=? RETURNING revision"
  ).bind(account,revision+1,JSON.stringify(plan),revision).first();
  if (!updated) return stale();
  let notification;
  if(registrationNotice) notification=await notifyRegistration(env,registrationNotice,actor.trial);
  if(actor.trial) return trialView(updated.revision,notification);
  if(actor.applicant) return reply({registration:"pending",canManage:false,revision:updated.revision,notification});
  if(data.action==="reschedule"){
    const shift=plan.shifts.find(item=>item.id===data.id);
    const recipient=workerRecipient(env,plan,shift.worker);
    const change=shift.changes.at(-1);
    const link=applicationLink(env,{pohled:"brigadnik",den:shift.day});
    notification=!link?"failed":await sendNotice(env,recipient,"reschedule/"+shift.id+"/"+updated.revision,"YourGames · Změna směny",
      "Původní směna: "+shiftDescription(change.before)+"\nNová směna: "+shiftDescription(change.after)+"\n\n"+link);
  } else if(data.action==="cancelShift"){
    notification=await cancellationMail(env,plan,plan.outcomes.at(-1));
  } else if (data.action === "absence") {
    const shift=plan.shifts.find(s=>s.id===data.id);
    notification=await absenceMail(env,plan,shift,plan.requests.at(-1),updated.revision);
  } else if (data.action === "availability") {
    const added=plan.availability.slice(previousCount).sort((a,b)=>a.day.localeCompare(b.day));
    notification=await availabilityMail(env,plan,added);
  } else if (data.action === "approve") {
    const added=plan.shifts.slice(-data.entries.length).sort((a,b)=>a.day.localeCompare(b.day)||a.start-b.start);
    notification=await confirmationMail(env,plan,added);
  } else if (data.action === "replace") {
    const shift=plan.shifts.find(s=>s.id===data.id);
    notification=await confirmationMail(env,plan,[shift],"replacement/"+updated.revision+"/");
  } else if (data.action === "shift" && data.id) {
    notification=await confirmationMail(env,plan,[plan.shifts.at(-1)]);
  }
  return reply({...project(plan,actor),revision:updated.revision,notification});
}
