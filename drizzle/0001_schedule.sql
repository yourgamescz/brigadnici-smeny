CREATE TABLE schedules (
  account TEXT PRIMARY KEY,
  revision INTEGER NOT NULL,
  payload TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE device_sessions (
  owner_key TEXT NOT NULL,
  session_key TEXT PRIMARY KEY,
  expires INTEGER NOT NULL
);
