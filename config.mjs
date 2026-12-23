// Nastavení provozního serveru z proměnných prostředí. Popis je v deploy/brigadnici-smeny.env.example.
export function readConfig(env) {
  const problems = [];
  const value = (name) => env[name]?.trim() || "";
  const required = (name) => value(name) || (problems.push("chybí " + name), "");

  const origin = required("APP_BASE_URL");
  if (origin && !/^https:\/\/[a-z0-9.-]+\/?$/.test(origin)) problems.push("APP_BASE_URL má být adresa jako https://smeny.example.cz bez cesty");
  const secret = required("SESSION_SECRET");
  if (secret && secret.length < 32) problems.push("SESSION_SECRET má mít aspoň 32 znaků");
  const manager = required("MANAGER_EMAIL");
  const from = required("MAIL_FROM");
  const database = required("DATABASE_PATH");
  const port = Number(value("PORT") || 8790);
  if (!Number.isInteger(port) || port < 1 || port > 65535) problems.push("PORT není platné číslo portu");

  let mail;
  if (value("RESEND_API_KEY")) mail = { resend: { apiKey: value("RESEND_API_KEY"), from } };
  else {
    const smtpPort = Number(value("SMTP_PORT") || 587);
    if (!Number.isInteger(smtpPort) || smtpPort < 1 || smtpPort > 65535) problems.push("SMTP_PORT není platné číslo portu");
    mail = { smtp: { host: required("SMTP_HOST"), port: smtpPort, user: required("SMTP_USER"), password: required("SMTP_PASSWORD"), from } };
  }
  if (problems.length) throw new Error("Nastavení není v pořádku: " + problems.join(", ") + ".");
  return {
    port, database, mail, origin: new URL(origin).origin,
    app: {
      APP_BASE_URL: new URL(origin).origin, SESSION_SECRET: secret, MANAGER_EMAIL: manager,
      ROSTER_SECONDARY_EMAIL: value("ROSTER_SECONDARY_EMAIL"),
      STAFF_LOGIN_ENABLED: value("STAFF_LOGIN_ENABLED"), SELF_REGISTRATION: value("SELF_REGISTRATION"),
    },
  };
}
