-- Rozpis z jednoho JSONu do tabulek, včetně převodu dosavadních dat.
-- "revision" u záznamu je číslo změny, která ho naposledy upravila. Podle něj se pozná kolize.
-- "worker" je id brigádníka, nebo 'preview' pro zkušebního brigádníka vedoucího.
-- Časy jsou minuty od půlnoci, okamžiky unixové sekundy.

CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
) STRICT;

CREATE TABLE members (
  seq INTEGER PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  team TEXT NOT NULL DEFAULT '' CHECK (team IN ('', 'girls', 'boys')),
  hourly_rate REAL,
  active INTEGER NOT NULL CHECK (active IN (0, 1)),
  version INTEGER NOT NULL,
  revision INTEGER NOT NULL
) STRICT;

CREATE TABLE member_rates (
  member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  from_day TEXT NOT NULL,
  rate REAL,
  PRIMARY KEY (member_id, from_day)
) STRICT, WITHOUT ROWID;

CREATE TABLE registrations (
  seq INTEGER PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  revision INTEGER NOT NULL
) STRICT;

CREATE TABLE availability (
  seq INTEGER PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,
  worker TEXT NOT NULL,
  day TEXT NOT NULL,
  start_minute INTEGER NOT NULL,
  end_minute INTEGER NOT NULL,
  revision INTEGER NOT NULL,
  CHECK (start_minute < end_minute)
) STRICT;
CREATE INDEX availability_day ON availability(day);

CREATE TABLE shifts (
  seq INTEGER PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,
  day TEXT NOT NULL,
  start_minute INTEGER NOT NULL,
  end_minute INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('open', 'confirmed')),
  worker TEXT,
  absent TEXT,
  duty TEXT NOT NULL DEFAULT 'packing' CHECK (duty IN ('packing', 'returns', 'labels')),
  note TEXT,
  pending TEXT,
  denied INTEGER NOT NULL DEFAULT 0 CHECK (denied IN (0, 1)),
  confirmed_at INTEGER,
  reported_start INTEGER,
  reported_end INTEGER,
  actual_start INTEGER,
  actual_end INTEGER,
  actual_reason TEXT,
  approved_at INTEGER,
  revision INTEGER NOT NULL,
  CHECK (start_minute < end_minute),
  CHECK ((status = 'confirmed') = (worker IS NOT NULL)),
  CHECK (approved_at IS NULL OR actual_start IS NOT NULL)
) STRICT;
CREATE INDEX shifts_day ON shifts(day);

CREATE TABLE shift_changes (
  shift_id TEXT NOT NULL REFERENCES shifts(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  changed_at INTEGER NOT NULL,
  before_day TEXT NOT NULL,
  before_start INTEGER NOT NULL,
  before_end INTEGER NOT NULL,
  after_day TEXT NOT NULL,
  after_start INTEGER NOT NULL,
  after_end INTEGER NOT NULL,
  PRIMARY KEY (shift_id, position)
) STRICT, WITHOUT ROWID;

-- Žádosti a ukončené směny jsou historie, proto drží vlastní kopii dne a času.
CREATE TABLE cancellation_requests (
  seq INTEGER PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,
  shift_id TEXT NOT NULL,
  worker TEXT NOT NULL,
  day TEXT NOT NULL,
  start_minute INTEGER NOT NULL,
  end_minute INTEGER NOT NULL,
  reason TEXT NOT NULL,
  urgent INTEGER NOT NULL CHECK (urgent IN (0, 1)),
  status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'denied')),
  requested_at INTEGER NOT NULL,
  decided_at INTEGER,
  revision INTEGER NOT NULL
) STRICT;

CREATE TABLE offer_requests (
  seq INTEGER PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,
  shift_id TEXT NOT NULL,
  worker TEXT NOT NULL,
  day TEXT NOT NULL,
  start_minute INTEGER NOT NULL,
  end_minute INTEGER NOT NULL,
  duty TEXT NOT NULL DEFAULT 'packing',
  status TEXT NOT NULL CHECK (status IN ('pending', 'confirmed', 'closed')),
  requested_at INTEGER NOT NULL,
  decided_at INTEGER,
  revision INTEGER NOT NULL
) STRICT;

CREATE TABLE ended_shifts (
  seq INTEGER PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,
  shift_id TEXT NOT NULL,
  worker TEXT NOT NULL,
  day TEXT NOT NULL,
  start_minute INTEGER NOT NULL,
  end_minute INTEGER NOT NULL,
  duty TEXT NOT NULL DEFAULT 'packing',
  kind TEXT NOT NULL CHECK (kind IN ('managerCanceled', 'noShow')),
  reason TEXT NOT NULL DEFAULT '',
  ended_at INTEGER NOT NULL,
  revision INTEGER NOT NULL
) STRICT;

-- 0 je pondělí.
CREATE TABLE capacity_week (
  weekday INTEGER PRIMARY KEY CHECK (weekday BETWEEN 0 AND 6),
  girls INTEGER NOT NULL,
  boys INTEGER NOT NULL
) STRICT;

CREATE TABLE capacity_days (
  day TEXT PRIMARY KEY,
  girls INTEGER,
  boys INTEGER,
  closed INTEGER NOT NULL DEFAULT 0 CHECK (closed IN (0, 1))
) STRICT;

-- Výkaz a týdenní kapacita uzavřeného měsíce jsou zmrazené snímky, proto JSON.
CREATE TABLE closed_months (
  month TEXT PRIMARY KEY,
  closed_at INTEGER NOT NULL,
  version INTEGER NOT NULL,
  report TEXT NOT NULL,
  week TEXT
) STRICT;

CREATE TABLE month_log (
  seq INTEGER PRIMARY KEY,
  month TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('closeMonth', 'reopenMonth')),
  at INTEGER NOT NULL,
  reason TEXT
) STRICT;

-- Převod dat -------------------------------------------------------------

CREATE TEMP VIEW legacy AS SELECT revision, payload FROM schedules WHERE account = 'private-roster-2027';

INSERT INTO settings SELECT 'first_day', '2027-01-01';
INSERT INTO settings SELECT 'revision', CAST(COALESCE((SELECT revision FROM legacy), 0) AS TEXT);
INSERT INTO settings SELECT 'invite', payload ->> '$.invite' FROM legacy WHERE payload ->> '$.invite' IS NOT NULL;

INSERT INTO members(id, name, email, team, hourly_rate, active, version, revision)
SELECT m.value ->> '$.id', COALESCE(m.value ->> '$.name', ''), m.value ->> '$.email', COALESCE(m.value ->> '$.group', ''),
  m.value ->> '$.hourlyRate', m.value ->> '$.active', m.value ->> '$.version', l.revision
FROM legacy l, json_each(l.payload, '$.members') m ORDER BY m.key;

INSERT INTO member_rates(member_id, from_day, rate)
SELECT m.value ->> '$.id', r.value ->> '$.from', r.value ->> '$.rate'
FROM legacy l, json_each(l.payload, '$.members') m, json_each(m.value, '$.rateHistory') r;

INSERT INTO registrations(id, name, email, revision)
SELECT r.value ->> '$.id', r.value ->> '$.name', r.value ->> '$.email', l.revision
FROM legacy l, json_each(l.payload, '$.registrations') r ORDER BY r.key;

INSERT INTO availability(id, worker, day, start_minute, end_minute, revision)
SELECT a.value ->> '$.id', COALESCE(a.value ->> '$.worker', 'preview'), a.value ->> '$.day',
  a.value ->> '$.start', a.value ->> '$.end', l.revision
FROM legacy l, json_each(l.payload, '$.availability') a ORDER BY a.key;

INSERT INTO shifts(id, day, start_minute, end_minute, status, worker, absent, duty, note, pending, denied, confirmed_at,
  reported_start, reported_end, actual_start, actual_end, actual_reason, approved_at, revision)
SELECT s.value ->> '$.id', s.value ->> '$.day', s.value ->> '$.start', s.value ->> '$.end', s.value ->> '$.status',
  CASE WHEN s.value ->> '$.status' = 'confirmed' THEN COALESCE(s.value ->> '$.worker', 'preview') END,
  CASE WHEN json_type(s.value, '$.note') IS NOT NULL THEN COALESCE(s.value ->> '$.absent', 'preview') ELSE s.value ->> '$.absent' END,
  COALESCE(s.value ->> '$.duty', 'packing'), s.value ->> '$.note', s.value ->> '$.pending', COALESCE(s.value ->> '$.denied', 0),
  s.value ->> '$.confirmedAt',
  COALESCE(s.value ->> '$.reported.start', s.value ->> '$.actual.start'), COALESCE(s.value ->> '$.reported.end', s.value ->> '$.actual.end'),
  s.value ->> '$.actual.start', s.value ->> '$.actual.end', s.value ->> '$.actualReason',
  CASE WHEN s.value ->> '$.approved' THEN COALESCE(s.value ->> '$.approvedAt', 0) END, l.revision
FROM legacy l, json_each(l.payload, '$.shifts') s ORDER BY s.key;

INSERT INTO shift_changes
SELECT s.value ->> '$.id', c.key, c.value ->> '$.at', c.value ->> '$.before.day', c.value ->> '$.before.start', c.value ->> '$.before.end',
  c.value ->> '$.after.day', c.value ->> '$.after.start', c.value ->> '$.after.end'
FROM legacy l, json_each(l.payload, '$.shifts') s, json_each(s.value, '$.changes') c;

INSERT INTO cancellation_requests(id, shift_id, worker, day, start_minute, end_minute, reason, urgent, status, requested_at, decided_at, revision)
SELECT r.value ->> '$.id', r.value ->> '$.shift', COALESCE(r.value ->> '$.worker', 'preview'), r.value ->> '$.day', r.value ->> '$.start', r.value ->> '$.end',
  r.value ->> '$.reason', COALESCE(r.value ->> '$.urgent', 0), r.value ->> '$.status', r.value ->> '$.requested', r.value ->> '$.decided', l.revision
FROM legacy l, json_each(l.payload, '$.requests') r ORDER BY r.key;

INSERT INTO offer_requests(id, shift_id, worker, day, start_minute, end_minute, duty, status, requested_at, decided_at, revision)
SELECT r.value ->> '$.id', r.value ->> '$.shift', r.value ->> '$.worker', r.value ->> '$.day', r.value ->> '$.start', r.value ->> '$.end',
  COALESCE(r.value ->> '$.duty', 'packing'), r.value ->> '$.status', r.value ->> '$.requestedAt', r.value ->> '$.decidedAt', l.revision
FROM legacy l, json_each(l.payload, '$.offerRequests') r ORDER BY r.key;

INSERT INTO ended_shifts(id, shift_id, worker, day, start_minute, end_minute, duty, kind, reason, ended_at, revision)
SELECT o.value ->> '$.id', o.value ->> '$.shift', o.value ->> '$.worker', o.value ->> '$.day', o.value ->> '$.start', o.value ->> '$.end',
  COALESCE(o.value ->> '$.duty', 'packing'), o.value ->> '$.kind', COALESCE(o.value ->> '$.reason', ''), o.value ->> '$.at', l.revision
FROM legacy l, json_each(l.payload, '$.outcomes') o ORDER BY o.key;

INSERT INTO capacity_week VALUES (0, 2, 2), (1, 4, 2), (2, 4, 2), (3, 4, 2), (4, 2, 2), (5, 0, 0), (6, 0, 0);
INSERT INTO capacity_week
SELECT w.key, w.value ->> '$[0]', w.value ->> '$[1]' FROM legacy l, json_each(l.payload, '$.capacity.week') w WHERE true
ON CONFLICT(weekday) DO UPDATE SET girls = excluded.girls, boys = excluded.boys;

INSERT INTO capacity_days(day, girls, boys)
SELECT d.key, d.value ->> '$[0]', d.value ->> '$[1]' FROM legacy l, json_each(l.payload, '$.capacity.days') d;
INSERT INTO capacity_days(day, closed)
SELECT d.key, 1 FROM legacy l, json_each(l.payload, '$.capacity.closedDays') d WHERE d.value
ON CONFLICT(day) DO UPDATE SET closed = 1;

INSERT INTO closed_months
SELECT c.key, c.value ->> '$.at', COALESCE(c.value ->> '$.version', 1), c.value -> '$.report', c.value -> '$.week'
FROM legacy l, json_each(l.payload, '$.closed') c;

INSERT INTO month_log(month, action, at, reason)
SELECT m.value ->> '$.month', m.value ->> '$.action', m.value ->> '$.at', m.value ->> '$.reason'
FROM legacy l, json_each(l.payload, '$.monthLog') m ORDER BY m.key;

DROP VIEW legacy;
DROP TABLE schedules;
DROP TABLE trial_codes;
DROP TABLE trial_sessions;
DROP TABLE device_sessions;
