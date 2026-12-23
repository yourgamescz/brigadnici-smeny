// Nastavení z proměnných prostředí. Popis je v deploy/brigadnici-smeny.env.example.
function reader(env) {
  const problems = [];
  const value = (name) => env[name]?.trim() || "";
  const required = (name) => value(name) || (problems.push("chybí " + name), "");
  const port = (name, fallback) => {
    const number = Number(value(name) || fallback);
    if (!Number.isInteger(number) || number < 1 || number > 65535) problems.push(name + " není platné číslo portu");
    return number;
  };
  const check = () => {
    if (problems.length) throw new Error("Nastavení není v pořádku: " + problems.join(", ") + ".");
  };
  return { problems, value, required, port, check };
}

function mailSettings({ value, required, port }) {
  const from = required("MAIL_FROM");
  if (value("RESEND_API_KEY")) return { resend: { apiKey: value("RESEND_API_KEY"), from } };
  return { smtp: { host: required("SMTP_HOST"), port: port("SMTP_PORT", 587), user: required("SMTP_USER"), password: required("SMTP_PASSWORD"), from } };
}

export function readMail(env) {
  const settings = reader(env), mail = mailSettings(settings);
  settings.check();
  return mail;
}

export function readConfig(env) {
  const settings = reader(env), { problems, value, required, port, check } = settings;
  const address = required("APP_BASE_URL");
  if (address && !/^https:\/\/[a-z0-9.-]+\/?$/.test(address)) problems.push("APP_BASE_URL má být adresa jako https://smeny.example.cz bez cesty");
  const secret = required("SESSION_SECRET");
  if (secret && secret.length < 32) problems.push("SESSION_SECRET má mít aspoň 32 znaků");
  const config = { port: port("PORT", 8790), database: required("DATABASE_PATH"), mail: mailSettings(settings) };
  check();
  const { origin } = new URL(address);
  return { ...config, origin, app: {
    APP_BASE_URL: origin, SESSION_SECRET: secret,
    STAFF_LOGIN_ENABLED: value("STAFF_LOGIN_ENABLED"), SELF_REGISTRATION: value("SELF_REGISTRATION"),
  } };
}
