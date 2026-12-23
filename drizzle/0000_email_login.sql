CREATE TABLE trial_codes (
  owner_key TEXT PRIMARY KEY,
  challenge TEXT NOT NULL,
  code_key TEXT NOT NULL,
  issued INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  used INTEGER NOT NULL DEFAULT 0
);
--> statement-breakpoint
CREATE TABLE trial_sessions (
  owner_key TEXT PRIMARY KEY,
  session_key TEXT NOT NULL,
  expires INTEGER NOT NULL
);
