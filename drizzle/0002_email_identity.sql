CREATE TABLE login_codes (
  challenge TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  client_key TEXT NOT NULL,
  code_key TEXT NOT NULL,
  issued INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  used INTEGER NOT NULL DEFAULT 0
);
--> statement-breakpoint
CREATE INDEX login_codes_email ON login_codes(email, issued);
--> statement-breakpoint
CREATE INDEX login_codes_client ON login_codes(client_key, issued);
--> statement-breakpoint
CREATE TABLE sessions (
  session_key TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  subject TEXT NOT NULL,
  expires INTEGER NOT NULL
);
