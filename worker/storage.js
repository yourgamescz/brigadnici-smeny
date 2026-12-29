// The only place that knows the database. Rules work with a plain "plan" object:
// loadPlan() reads it, rules change it in memory, savePlan() writes just the records that differ.

function transaction(db, mode, work) {
  db.exec("BEGIN " + mode);
  try {
    const result = work();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

// Id under which changedAt keeps the weekly capacity.
const weekRecord = "week";
const getSetting = (db, key) => db.prepare("SELECT value FROM settings WHERE key=?").get(key)?.value;
const setSetting = (db, key, value) => upsert(db, "settings", "key", {key, value:String(value)});
const findMember = (db, email) => db.prepare("SELECT id,name,email,role,active,version FROM members WHERE email=?").get(email);
const findRegistration = (db, email) => db.prepare("SELECT id,name FROM registrations WHERE email=?").get(email);

function upsert(db, table, key, row) {
  const columns = Object.keys(row);
  const updates = columns.filter(column => column !== key).map(column => column + "=excluded." + column);
  db.prepare(`INSERT INTO ${table}(${columns}) VALUES(${columns.map(() => "?")}) ON CONFLICT(${key}) DO UPDATE SET ${updates}`)
    .run(...Object.values(row).map(value => value ?? null));
}

// Rules test optional properties with "in" and "delete", so an empty column means a missing property.
const compact = object => Object.fromEntries(Object.entries(object).filter(([, value]) => value !== null && value !== undefined));
const span = (start, end) => start === null ? null : {start, end};
const slotRow = ({day, start, end}) => ({day, start_minute:start, end_minute:end});
const slotFrom = row => ({day:row.day, start:row.start_minute, end:row.end_minute});

const recordTables = {
  members:{
    table:"members",
    toRow:p => ({id:p.id, name:p.name, email:p.email, role:p.role, team:p.group, hourly_rate:p.hourlyRate, active:Number(p.active), version:p.version,
      muted:p.muted.join(" ")}),
    fromRow:r => ({id:r.id, name:r.name, email:r.email, role:r.role, group:r.team, hourlyRate:r.hourly_rate, active:Boolean(r.active), version:r.version,
      muted:r.muted.split(" ").filter(Boolean)}),
    children:{
      field:"rateHistory", table:"member_rates", parent:"member_id", order:"from_day",
      toRow:({from, rate}) => ({from_day:from, rate}),
      fromRow:r => ({from:r.from_day, rate:r.rate})
    }
  },
  registrations:{
    table:"registrations",
    toRow:({id, name, email, group}) => ({id, name, email, team:group}),
    fromRow:({id, name, email, team}) => ({id, name, email, group:team})
  },
  availability:{
    table:"availability",
    toRow:a => ({id:a.id, worker:a.worker, ...slotRow(a)}),
    fromRow:r => ({id:r.id, ...slotFrom(r), worker:r.worker})
  },
  shifts:{
    table:"shifts",
    toRow:s => ({
      id:s.id, ...slotRow(s), status:s.status, worker:s.worker, absent:s.absent, duty:s.duty || "packing", note:s.note,
      pending:s.pending, denied:Number(Boolean(s.denied)), confirmed_at:s.confirmedAt,
      reported_start:s.reported?.start, reported_end:s.reported?.end, actual_start:s.actual?.start, actual_end:s.actual?.end,
      actual_reason:s.actualReason, approved_at:s.approved ? s.approvedAt : null, offered_at:s.offeredAt
    }),
    fromRow:r => compact({
      id:r.id, ...slotFrom(r), status:r.status, worker:r.worker, absent:r.absent, duty:r.duty, note:r.note,
      pending:r.pending, denied:r.denied ? true : null, confirmedAt:r.confirmed_at,
      reported:span(r.reported_start, r.reported_end), actual:span(r.actual_start, r.actual_end), actualReason:r.actual_reason,
      approved:r.approved_at === null ? null : true, approvedAt:r.approved_at, offeredAt:r.offered_at
    }),
    children:{
      field:"changes", table:"shift_changes", parent:"shift_id", order:"position",
      toRow:({at, before, after}, position) => ({
        position, changed_at:at, before_day:before.day, before_start:before.start, before_end:before.end,
        after_day:after.day, after_start:after.start, after_end:after.end
      }),
      fromRow:r => ({
        kind:"rescheduled", at:r.changed_at,
        before:{day:r.before_day, start:r.before_start, end:r.before_end},
        after:{day:r.after_day, start:r.after_start, end:r.after_end}
      })
    }
  },
  requests:{
    table:"cancellation_requests",
    toRow:r => ({id:r.id, shift_id:r.shift, worker:r.worker, ...slotRow(r), reason:r.reason, urgent:Number(r.urgent),
      status:r.status, requested_at:r.requested, decided_at:r.decided}),
    fromRow:r => compact({id:r.id, shift:r.shift_id, worker:r.worker, ...slotFrom(r), reason:r.reason, urgent:Boolean(r.urgent),
      status:r.status, requested:r.requested_at, decided:r.decided_at})
  },
  offerRequests:{
    table:"offer_requests",
    toRow:r => ({id:r.id, shift_id:r.shift, worker:r.worker, ...slotRow(r), duty:r.duty || "packing",
      status:r.status, requested_at:r.requestedAt, decided_at:r.decidedAt}),
    fromRow:r => compact({id:r.id, shift:r.shift_id, worker:r.worker, ...slotFrom(r), duty:r.duty,
      status:r.status, requestedAt:r.requested_at, decidedAt:r.decided_at})
  },
  outcomes:{
    table:"ended_shifts",
    toRow:o => ({id:o.id, shift_id:o.shift, worker:o.worker, ...slotRow(o), duty:o.duty || "packing",
      kind:o.kind, reason:o.reason, ended_at:o.at}),
    fromRow:r => ({id:r.id, shift:r.shift_id, worker:r.worker, ...slotFrom(r), duty:r.duty, kind:r.kind, reason:r.reason, at:r.ended_at})
  },
  extras:{
    table:"extra_hours",
    toRow:e => ({id:e.id, worker:e.worker, day:e.day, minutes:e.minutes, reason:e.reason, added_at:e.at}),
    fromRow:r => ({id:r.id, worker:r.worker, day:r.day, minutes:r.minutes, reason:r.reason, at:r.added_at})
  }
};

// changedAt maps every record id to the revision that last changed it.
function loadPlan(db) {
  const changedAt = new Map();
  const plan = {firstDay:getSetting(db, "first_day"), lastDay:lastPlannableDay()};
  for (const [field, {table, fromRow, children}] of Object.entries(recordTables)) {
    plan[field] = db.prepare(`SELECT * FROM ${table} ORDER BY seq`).all().map(row => {
      changedAt.set(row.id, row.revision);
      return fromRow(row);
    });
    if (!children) continue;
    const byParent = Map.groupBy(db.prepare(`SELECT * FROM ${children.table} ORDER BY ${children.parent},${children.order}`).all(), row => row[children.parent]);
    for (const item of plan[field]) item[children.field] = (byParent.get(item.id) || []).map(children.fromRow);
  }
  plan.capacity = {week:db.prepare("SELECT girls,boys FROM capacity_week ORDER BY weekday").all().map(({girls, boys}) => [girls, boys]), days:{}, closedDays:{}, openedDays:{},
    past:Object.fromEntries(db.prepare("SELECT * FROM capacity_past ORDER BY day").all().map(({day, girls, boys}) => [day, [girls, boys]]))};
  for (const {day, girls, boys, closed, opened} of db.prepare("SELECT * FROM capacity_days ORDER BY day").all()) {
    if (girls !== null) plan.capacity.days[day] = [girls, boys];
    if (closed) plan.capacity.closedDays[day] = true;
    if (opened) plan.capacity.openedDays[day] = true;
  }
  plan.closed = Object.fromEntries(db.prepare("SELECT * FROM closed_months ORDER BY month").all().map(row =>
    [row.month, {at:row.closed_at, version:row.version, report:JSON.parse(row.report), week:JSON.parse(row.week)}]));
  plan.monthLog = db.prepare("SELECT month,at,action,reason FROM month_log ORDER BY seq").all().map(compact);
  plan.invite = getSetting(db, "invite");
  changedAt.set(weekRecord, Number(getSetting(db, "week_revision") ?? 0));
  return {plan, revision:Number(getSetting(db, "revision")), changedAt};
}

// Free shifts which nobody was told about yet. The mark is a time, so the shifts themselves do not change.
function newOffers(db) {
  const previous = Number(getSetting(db, "offers_announced") ?? 0);
  const {latest} = db.prepare("SELECT MAX(offered_at) AS latest FROM shifts WHERE status='open' AND offered_at>?").get(previous);
  return latest === null ? null : {previous, latest};
}
const markOffersAnnounced = (db, time) => setSetting(db, "offers_announced", time);

// The last month workers were told they can apply for.
const announcedMonth = db => getSetting(db, "month_announced");
const markMonthAnnounced = (db, month) => setSetting(db, "month_announced", month);

// Take it before the rules change the plan, savePlan() compares against it.
function snapshot(plan) {
  const records = {};
  for (const [field, {toRow, children}] of Object.entries(recordTables)) {
    records[field] = new Map(plan[field].map(item => {
      const row = toRow(item), rows = children ? (item[children.field] || []).map(children.toRow) : [];
      return [item.id, {row, rows, text:JSON.stringify([row, rows])}];
    }));
  }
  return {records, week:JSON.stringify(plan.capacity.week), days:JSON.stringify([plan.capacity.days, plan.capacity.closedDays, plan.capacity.openedDays]),
    closed:new Map(Object.entries(plan.closed).map(([month, value]) => [month, JSON.stringify(value)])),
    logged:plan.monthLog.length, invite:plan.invite};
}

function savePlan(db, before, plan, revision) {
  const after = snapshot(plan);
  for (const [field, {table, children}] of Object.entries(recordTables)) {
    const previous = before.records[field], current = after.records[field];
    for (const id of previous.keys()) if (!current.has(id)) db.prepare(`DELETE FROM ${table} WHERE id=?`).run(id);
    for (const [id, {row, rows, text}] of current) {
      if (text === previous.get(id)?.text) continue;
      upsert(db, table, "id", {...row, revision});
      if (!children) continue;
      db.prepare(`DELETE FROM ${children.table} WHERE ${children.parent}=?`).run(id);
      for (const child of rows) upsert(db, children.table, children.parent + "," + children.order, {[children.parent]:id, ...child});
    }
  }
  if (after.week !== before.week) {
    plan.capacity.week.forEach(([girls, boys], weekday) => upsert(db, "capacity_week", "weekday", {weekday, girls, boys}));
    for (const [day, [girls, boys]] of Object.entries(plan.capacity.past)) upsert(db, "capacity_past", "day", {day, girls, boys});
    setSetting(db, "week_revision", revision);
  }
  if (after.days !== before.days) {
    const {days, closedDays, openedDays} = plan.capacity;
    db.exec("DELETE FROM capacity_days");
    for (const day of new Set([...Object.keys(days), ...Object.keys(closedDays), ...Object.keys(openedDays)])) {
      upsert(db, "capacity_days", "day", {day, girls:days[day]?.[0], boys:days[day]?.[1],
        closed:Number(Boolean(closedDays[day])), opened:Number(Boolean(openedDays[day]))});
    }
  }
  for (const month of before.closed.keys()) if (!after.closed.has(month)) db.prepare("DELETE FROM closed_months WHERE month=?").run(month);
  for (const [month, text] of after.closed) {
    if (text === before.closed.get(month)) continue;
    const {at, version, report, week} = plan.closed[month];
    upsert(db, "closed_months", "month", {month, closed_at:at, version, report:JSON.stringify(report), week:JSON.stringify(week)});
  }
  for (const {month, action, at, reason} of plan.monthLog.slice(before.logged)) {
    db.prepare("INSERT INTO month_log(month,action,at,reason) VALUES(?,?,?,?)").run(month, action, at, reason ?? null);
  }
  if (after.invite !== before.invite) setSetting(db, "invite", plan.invite);
  setSetting(db, "revision", revision);
}
