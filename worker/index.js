const headers = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "default-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'",
};
const reply = (data, status = 200, extra = {}) => Response.json(data, { status, headers: { ...headers, ...extra } });
const encoder = new TextEncoder();
const nowSeconds = () => Math.floor(Date.now() / 1000);
// Never log e-mails, names, codes or invite tokens.
const logError = (where, error) => console.error("Rozpis · " + where + " ·", error instanceof Error ? error.stack || error.name : error);
const failure = () => reply({ error: "E-mailový odesílatel zatím není připojený." }, 503);

async function digest(key, value) {
  const hmac = await crypto.subtle.importKey("raw", encoder.encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const bytes = await crypto.subtle.sign("HMAC", hmac, encoder.encode(value));
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function randomCode() {
  const value = new Uint32Array(1);
  do crypto.getRandomValues(value); while (value[0] >= 4_294_000_000);
  return String(value[0] % 1_000_000).padStart(6, "0");
}

const rosterKey = "private-roster-2027";
const normalizeEmail = (value) => typeof value === "string" ? value.trim().toLowerCase() : "";
const validEmail = (email) => email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
const isManager = (env, email) => Boolean(email) &&
  [env.TEST_LOGIN_EMAIL, env.ROSTER_SECONDARY_EMAIL].some((value) => normalizeEmail(value) === email);

async function loadRoster(env) {
  const row = await env.DB.prepare("SELECT payload FROM schedules WHERE account=?").bind(rosterKey).first();
  return row ? JSON.parse(row.payload) : {};
}

const registrationEnabled = (env) => env.STAFF_LOGIN_ENABLED === "yes" && env.SELF_REGISTRATION === "yes";
const validInvite = (env, roster, token) => registrationEnabled(env) && Boolean(roster.invite) && token === roster.invite;

function inviteToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_");
}

async function requestCode(env, request, data, trial) {
  const email = normalizeEmail(data.email);
  if (!validEmail(email)) return reply({ error: "Zadej platný e-mail." }, 400);
  if (isManager(env, email)) return issue(env, request, email, true);
  if (trial) return refuse(env, request, { error: "Zkoušku si může projít jen vedoucí." }, 403);
  const invited = data.invite !== undefined;
  const roster = await loadRoster(env);
  if (invited && !validInvite(env, roster, data.invite)) {
    return reply({ error: "Registrační odkaz už neplatí. Požádej vedoucího o nový." }, 403);
  }
  if (env.STAFF_LOGIN_ENABLED !== "yes") {
    return refuse(env, request, { error: "Přihlášení brigádníků zatím není zapnuté. Ozvi se vedoucímu." }, 403);
  }
  const member = roster.members?.find((person) => person.email === email);
  if (member && !member.active) {
    return refuse(env, request, { error: "Tvůj účet je teď v archivu. Ozvi se vedoucímu, může ho obnovit." }, 403);
  }
  // Someone who already has an account or a waiting request signs in, no matter which page they came from.
  if (member || roster.registrations?.some((registration) => registration.email === email)) {
    return issue(env, request, email, true);
  }
  if (!invited) {
    return refuse(env, request, { unknown: true, error: "Tenhle e-mail tu ještě nemáme. Zkontroluj, jestli v něm není překlep. " +
      "Pokud jsi tu poprvé, požádej vedoucího o registrační odkaz." }, 404);
  }
  if (!validName(profileName(data.name))) return reply({ error: "Vyplň jméno a příjmení bez e-mailové adresy." }, 400);
  return issue(env, request, email, false);
}

// Limits: one code a minute and ten a day per address, sixty requests an hour per client.
async function takeSlot(env, request, { challenge, email, codeKey, used }) {
  const now = nowSeconds();
  const clientKey = await digest(env.RESEND_API_KEY, "client:" + (request.headers.get("CF-Connecting-IP") || challenge));
  await env.DB.prepare("DELETE FROM login_codes WHERE issued<=?").bind(now - 86400).run();
  return env.DB.prepare(
    `INSERT INTO login_codes(challenge,email,client_key,code_key,issued,used)
     SELECT ?,?,?,?,?,? WHERE
       NOT EXISTS(SELECT 1 FROM login_codes WHERE email=? AND issued>?)
       AND (SELECT COUNT(*) FROM login_codes WHERE email=?)<10
       AND (SELECT COUNT(*) FROM login_codes WHERE client_key=? AND issued>?)<60
     RETURNING challenge`,
  ).bind(challenge, email, clientKey, codeKey, now, used, email, now - 60, email, clientKey, now - 3600).first();
}

// A refusal says whether an address has an account, so it counts toward the client limit.
// The address itself is not stored: a newcomer may come back with a registration link right away.
async function refuse(env, request, body, status) {
  const challenge = crypto.randomUUID();
  const slot = await takeSlot(env, request, { challenge, email: challenge, codeKey: "", used: 1 });
  return slot ? reply(body, status) : reply({ error: "Příliš mnoho pokusů. Zkus to prosím za hodinu." }, 429);
}

async function issue(env, request, email, registered) {
  const challenge = crypto.randomUUID();
  const code = randomCode();
  const codeKey = await digest(env.RESEND_API_KEY, "code:" + challenge + ":" + code);
  if (!await takeSlot(env, request, { challenge, email, codeKey, used: 0 })) {
    return reply({ error: "Nový kód teď poslat nejde. Zkus to prosím za minutu." }, 429);
  }

  let sent;
  try {
    sent = await fetch("https://api.resend.com/emails", {
      method: "POST",
      signal: AbortSignal.timeout(8000),
      headers: { Authorization: "Bearer " + env.RESEND_API_KEY, "Content-Type": "application/json",
        "Idempotency-Key": "roster-trial/" + challenge },
      body: JSON.stringify({
        from: env.RESEND_FROM || "YourGames <onboarding@resend.dev>",
        to: [email],
        subject: "YourGames · přihlašovací kód",
        text: `Tvůj kód pro přihlášení do rozpisu směn je ${code}. Platí 10 minut.`,
      }),
    });
  } catch (error) {
    sent = null;
    logError("přihlašovací kód se neodeslal", error);
  }
  if (!sent?.ok) {
    if (sent) logError("přihlašovací kód se neodeslal", "Resend odpověděl " + sent.status);
    await env.DB.prepare("UPDATE login_codes SET used=1 WHERE challenge=?").bind(challenge).run();
    return reply({ error: "Kód se nepodařilo předat k odeslání. Zkus to za minutu." }, 502);
  }
  return reply({ challenge, registered });
}

// A session belongs to a verified e-mail. Its subject ends it when the member is archived or gets another e-mail.
const memberSubject = (member) => member.id + ":" + member.version;

async function verify(env, challenge, code) {
  if (typeof challenge !== "string" || !/^[0-9a-f-]{36}$/.test(challenge) || typeof code !== "string" || !/^\d{6}$/.test(code)) {
    return reply({ error: "Zadej šestimístný kód." }, 400);
  }
  const now = nowSeconds();
  const codeKey = await digest(env.RESEND_API_KEY, "code:" + challenge + ":" + code);
  const claim = await env.DB.prepare(
    `UPDATE login_codes SET attempts=attempts+1,used=CASE WHEN code_key=? THEN 1 ELSE 0 END
     WHERE challenge=? AND issued>=? AND used=0 AND attempts<5 RETURNING used,email`,
  ).bind(codeKey, challenge, now - 600).first();
  if (!claim?.used) return reply({ error: "Kód není správný nebo už vypršel." }, 400);
  const { email } = claim;
  const member = (await loadRoster(env)).members?.find((person) => person.email === email);
  const subject = isManager(env, email) ? "manager" : member ? memberSubject(member) : "applicant";
  const token = crypto.randomUUID() + crypto.randomUUID();
  const sessionKey = await digest(env.RESEND_API_KEY, "session:" + token);
  await env.DB.batch([
    env.DB.prepare("DELETE FROM sessions WHERE expires<=?").bind(now),
    env.DB.prepare("INSERT INTO sessions VALUES(?,?,?,?)").bind(sessionKey, email, subject, now + 604800)
  ]);
  return reply({ ok: true }, 200, {
    "Set-Cookie": `__Host-roster-trial=${token}; Path=/; Max-Age=604800; Secure; HttpOnly; SameSite=Strict`,
  });
}

async function currentSession(env, request) {
  const token = request.headers.get("Cookie")?.match(/(?:^|;\s*)__Host-roster-trial=([a-f0-9-]{72})(?:;|$)/)?.[1];
  if (!token) return null;
  const key = await digest(env.RESEND_API_KEY, "session:" + token);
  return env.DB.prepare("SELECT email,subject FROM sessions WHERE session_key=? AND expires>?").bind(key, nowSeconds()).first();
}

// Returns the actor for the roster API, or the response that ends the request.
async function authorize(env, session, { mine, trial }) {
  const expired = () => ({ denied: reply({ error: "Přihlas se znovu." }, 401) });
  if (!session) return expired();
  const { email, subject } = session;
  if (isManager(env, email)) {
    if (trial) return { actor: mine ? { trial: true, applicant: email } : { trial: true, manager: true } };
    return { actor: { manager: !mine, preview: mine, id: "preview" } };
  }
  if (trial || !mine || env.STAFF_LOGIN_ENABLED !== "yes") return { denied: forbidden() };
  const member = (await loadRoster(env)).members?.find((person) => person.email === email);
  if (member) {
    if (!member.active) return { denied: forbidden() };
    // An approved applicant keeps the session. Version 1 means nothing has been revoked since approval.
    if (subject !== memberSubject(member) && !(subject === "applicant" && member.version === 1)) return expired();
    return { actor: { manager: false, preview: false, id: member.id, version: member.version,
      limitWindow: env.TEST_SKIP_AVAILABILITY_WINDOW !== "yes" } };
  }
  if (subject !== "applicant") return expired();
  if (!registrationEnabled(env)) return { denied: forbidden() };
  return { actor: { applicant: email } };
}

const routes = new Map([
  ["/", ["index.html", "text/html"]], ["/prihlaseni", ["login.html", "text/html"]],
  ["/style.css", ["style.css", "text/css"]], ["/app.js", ["app.js", "text/javascript"]],
  ["/login.js", ["login.js", "text/javascript"]],
]);

async function readJson(request, maxBytes) {
  const tooLarge = () => ({status:413, error:"Požadavek je příliš dlouhý."});
  if (Number(request.headers.get("Content-Length")) > maxBytes) return tooLarge();
  if (!request.body) return {status:400, error:"Chybí údaje požadavku."};
  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8",{fatal:true});
  let bytes = 0;
  let raw = "";
  try {
    for (;;) {
      const {done,value} = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBytes) {
        await reader.cancel().catch(() => {});
        return tooLarge();
      }
      raw += decoder.decode(value,{stream:true});
    }
    const data = JSON.parse(raw + decoder.decode());
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      return {status:400,error:"Zkontroluj zadané údaje."};
    }
    return {data};
  } catch {
    return {status:400,error:"Zkontroluj zadané údaje."};
  } finally {
    reader.releaseLock();
  }
}

const page = (name, type = "text/html", status = 200) =>
  new Response(assets[name], { status, headers: { ...headers, "Content-Type": type + "; charset=utf-8" } });

async function handleRequest(request, env) {
  const url = new URL(request.url);
  if (url.pathname === "/yourgames.webp" && request.method === "GET") {
    const bytes=Uint8Array.from(atob(assets.logo),c=>c.charCodeAt(0));
    return new Response(bytes,{headers:{...headers,"Content-Type":"image/webp"}});
  }
  const asset = routes.get(url.pathname);
  if (asset && request.method === "GET") return page(...asset);
  const registration = request.method === "GET" && url.pathname.match(/^\/registrace(?:\/([^/]*))?\/?$/);
  if (!registration && !["/api/mine","/api/schedule", "/api/trial/code", "/api/trial/verify", "/api/trial/session"].includes(url.pathname)) {
    return reply({ error: "Stránka nebyla nalezena." }, 404);
  }
  if (!env.RESEND_API_KEY || !env.DB || !normalizeEmail(env.TEST_LOGIN_EMAIL)) return failure();
  if (registration) {
    return validInvite(env, await loadRoster(env), registration[1])
      ? page("register.html") : page("invite-invalid.html", "text/html", 404);
  }
  const trial=url.searchParams.get("test")==="1";
  const planKey=trial?"registration-rehearsal-v1":rosterKey;
  const mine=url.pathname==="/api/mine";
  const roster=mine || url.pathname==="/api/schedule";
  if (url.pathname === "/api/trial/session") return reply({ok:Boolean(await currentSession(env,request))});
  let actor;
  if (roster) {
    const access = await authorize(env, await currentSession(env, request), {mine, trial});
    if (access.denied) return access.denied;
    actor = access.actor;
    if (request.method === "GET") return schedule(env,planKey,actor);
  }
  const type = request.headers.get("Content-Type")?.split(";",1)[0].trim();
  if (request.method !== "POST" || request.headers.get("Origin") !== url.origin ||
      type?.toLowerCase() !== "application/json") {
    return reply({ error: "Nepovolený požadavek." }, 403);
  }
  const {data,status,error} = await readJson(request,roster ? 65536 : 2048);
  if (error) return reply({error},status);
  if (roster) return schedule(env,planKey,actor,data);
  if (url.pathname === "/api/trial/code") return requestCode(env, request, data, trial);
  return verify(env, data.challenge, data.code);
}

export default {
  async fetch(request, env) {
    try {
      return await handleRequest(request,env);
    } catch (error) {
      const path = new URL(request.url).pathname.replace(/^\/registrace\/.*/, "/registrace/…");
      logError("chyba serveru · " + request.method + " " + path, error);
      return reply({error:"Rozpis se nepodařilo načíst nebo uložit. Zkus to znovu."},500);
    }
  },
};
