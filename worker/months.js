const forMonth=(month,item)=>item.day.slice(0,7)===month;
function lastDayOf(month) {
  const next=new Date(month+"-01T12:00:00Z");
  next.setUTCMonth(next.getUTCMonth()+1,0);
  return next.toISOString().slice(0,10);
}
function monthlyReport(plan,month) {
  const shifts=plan.shifts.filter(s=>forMonth(month,s)&&s.status==="confirmed");
  const totals=new Map();
  const issues=[];
  for(const s of shifts) {
    const issue=s.pending?"Žádost o zrušení":!s.actual?"Chybí docházka":!s.approved?"Čeká na schválení":null;
    if(issue) issues.push({day:s.day,id:s.id,issue});
    const line=totals.get(s.worker)||{worked:0,approved:0};
    if(s.actual) {
      const minutes=s.actual.end-s.actual.start;
      line.worked+=minutes;
      if(s.approved) line.approved+=minutes;
    }
    totals.set(s.worker,line);
  }
  for(const {worker,minutes} of plan.extras.filter(entry=>forMonth(month,entry))) {
    const line=totals.get(worker)||{worked:0,approved:0};
    totals.set(worker,{worked:line.worked+minutes,approved:line.approved+minutes});
  }
  const rows=plan.members.filter(p=>(p.active && p.name && p.role==="worker")||totals.has(p.id)).map(p=>({
    name:p.name,worked:totals.get(p.id)?.worked||0,approved:totals.get(p.id)?.approved||0
  })).sort((a,b)=>a.name.localeCompare(b.name,"cs"));
  return {rows,issues};
}
function monthAction(plan,data) {
  const {month,action}=data;
  if(!plannableMonth(plan,month)) return "Neplatný měsíc.";
  const closed=plan.closed[month];
  const at=nowSeconds();
  if(action==="closeMonth") {
    if(closed) return "Měsíc už je uzavřený.";
    // Earlier it would lock a month in which people still ask for shifts.
    if(pragueNow().day<lastDayOf(month)) return "Měsíc jde uzavřít až od jeho posledního dne.";
    const report=monthlyReport(plan,month);
    if(report.issues.length) return "Nejdřív dořeš žádosti o zrušení, docházku a schválení hodin.";
    const version=plan.monthLog.filter(entry=>entry.month===month&&entry.action==="closeMonth").length+1;
    plan.closed[month]={at,report,week:plan.capacity.week,version};
    plan.monthLog.push({month,at,action});
  } else {
    if(!closed) return "Měsíc není uzavřený.";
    const reason=typeof data.reason==="string"?data.reason.trim():"";
    if(!reason||reason.length>250) return "Uveď důvod otevření měsíce (1 až 250 znaků).";
    plan.monthLog.push({month,at,action,reason});
    delete plan.closed[month];
  }
}
// Compare actual affected records, including IDs resolved by the server and multi-month batches.
function frozenRecords(plan) {
  const locked=entry=>plan.closed[entry.day.slice(0,7)];
  return JSON.stringify([plan.shifts.filter(locked),plan.availability.filter(locked),
    plan.requests.filter(locked),plan.offerRequests.filter(locked),plan.outcomes.filter(locked),plan.extras.filter(locked),Object.entries(plan.capacity.days).filter(([day])=>locked({day})),Object.entries(plan.capacity.closedDays||{}).filter(([day])=>locked({day}))]);
}
