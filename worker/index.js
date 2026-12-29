const headers = {
  "Cache-Control": "no-store",
  "App-Version": assets.version,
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

const normalizeEmail = (value) => typeof value === "string" ? value.trim().toLowerCase() : "";
const validEmail = (email) => email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);

const registrationEnabled = (env) => env.STAFF_LOGIN_ENABLED === "yes" && env.SELF_REGISTRATION === "yes";
function validInvite(env, token) {
  const invite = getSetting(env.DB, "invite");
  return registrationEnabled(env) && Boolean(invite) && token === invite;
}

function inviteToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_");
}

async function requestCode(env, request, data, trial) {
  const email = normalizeEmail(data.email);
  if (!validEmail(email)) return reply({ error: "Zadej platný e-mail." }, 400);
  const member = findMember(env.DB, email);
  if (member?.role === "manager" && member.active) return issue(env, request, email, true);
  if (trial) return refuse(env, request, { error: "Zkoušku si může projít jen vedoucí." }, 403);
  const invited = data.invite !== undefined;
  if (invited && !validInvite(env, data.invite)) {
    return reply({ error: "Registrační odkaz už neplatí. Požádej vedoucího o nový." }, 403);
  }
  if (env.STAFF_LOGIN_ENABLED !== "yes") {
    return refuse(env, request, { error: "Přihlášení brigádníků zatím není zapnuté. Ozvi se vedoucímu." }, 403);
  }
  if (member && !member.active) {
    return refuse(env, request, { error: "Tvůj účet je teď v archivu. Ozvi se vedoucímu, může ho obnovit." }, 403);
  }
  // Someone who already has an account or a waiting request signs in, no matter which page they came from.
  if (member || findRegistration(env.DB, email)) {
    return issue(env, request, email, true);
  }
  if (!invited) {
    return refuse(env, request, { unknown: true, error: "Tenhle e-mail tu ještě nemáme. Zkontroluj, jestli v něm není překlep. " +
      "Pokud jsi tu poprvé, požádej vedoucího o registrační odkaz." }, 404);
  }
  if (!validName(profileName(data.name))) return reply({ error: "Vyplň jméno a příjmení bez e-mailové adresy." }, 400);
  return issue(env, request, email, false);
}

// CF-Connecting-IP is set by Cloudflare, which overwrites whatever the visitor sends. Nothing else can reach the server.
// Limits: one code a minute per address, sixty requests an hour per client. One client gets ten codes a day for an address,
// all of them together thirty, so a stranger cannot use up all codes of somebody else.
async function takeSlot(env, request, { challenge, email, codeKey, used }) {
  const now = nowSeconds();
  const clientKey = await digest(env.SESSION_SECRET, "client:" + (request.headers.get("CF-Connecting-IP") || challenge));
  env.DB.prepare("DELETE FROM login_codes WHERE issued<=?").run(now - 86400);
  return env.DB.prepare(
    `INSERT INTO login_codes(challenge,email,client_key,code_key,issued,used)
     SELECT ?,?,?,?,?,? WHERE
       NOT EXISTS(SELECT 1 FROM login_codes WHERE email=? AND issued>?)
       AND (SELECT COUNT(*) FROM login_codes WHERE email=? AND client_key=?)<10
       AND (SELECT COUNT(*) FROM login_codes WHERE email=?)<30
       AND (SELECT COUNT(*) FROM login_codes WHERE client_key=? AND issued>?)<60
     RETURNING challenge`,
  ).get(challenge, email, clientKey, codeKey, now, used, email, now - 60, email, clientKey, email, clientKey, now - 3600);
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
  const codeKey = await digest(env.SESSION_SECRET, "code:" + challenge + ":" + code);
  if (!await takeSlot(env, request, { challenge, email, codeKey, used: 0 })) {
    return reply({ error: "Nový kód teď poslat nejde. Zkus to prosím za minutu." }, 429);
  }

  try {
    await env.sendMail({
      to: email,
      subject: "YourGames · přihlašovací kód",
      ...messageBodies(env, { title: "Přihlašovací kód", lead: "Tvůj kód pro přihlášení do rozpisu směn:", code, after: "Platí 10 minut." }),
      key: "login/" + challenge,
    });
  } catch (error) {
    logError("přihlašovací kód se neodeslal", error);
    env.DB.prepare("UPDATE login_codes SET used=1 WHERE challenge=?").run(challenge);
    return reply({ error: "Kód se nepodařilo předat k odeslání. Zkus to za minutu." }, 502);
  }
  return reply({ challenge, registered });
}

// A session belongs to a verified e-mail. Its subject ends it when the person is archived, gets another e-mail or another role.
const memberSubject = (member) => member.id + ":" + member.version;

// Somebody stays signed in for a month from the last visit.
const sessionLength = 30 * 86400;
const sessionCookie = (token, age) => `__Host-roster-trial=${token}; Path=/; Max-Age=${age}; Secure; HttpOnly; SameSite=Strict`;

async function verify(env, challenge, code) {
  if (typeof challenge !== "string" || !/^[0-9a-f-]{36}$/.test(challenge) || typeof code !== "string" || !/^\d{6}$/.test(code)) {
    return reply({ error: "Zadej šestimístný kód." }, 400);
  }
  const now = nowSeconds();
  const codeKey = await digest(env.SESSION_SECRET, "code:" + challenge + ":" + code);
  const claim = env.DB.prepare(
    `UPDATE login_codes SET attempts=attempts+1,used=CASE WHEN code_key=? THEN 1 ELSE 0 END
     WHERE challenge=? AND issued>=? AND used=0 AND attempts<5 RETURNING used,email`,
  ).get(codeKey, challenge, now - 600);
  if (!claim?.used) return reply({ error: "Kód není správný nebo už vypršel." }, 400);
  const { email } = claim;
  const member = findMember(env.DB, email);
  const subject = member ? memberSubject(member) : "applicant";
  const token = crypto.randomUUID() + crypto.randomUUID();
  const sessionKey = await digest(env.SESSION_SECRET, "session:" + token);
  env.DB.prepare("DELETE FROM sessions WHERE expires<=?").run(now);
  env.DB.prepare("INSERT INTO sessions VALUES(?,?,?,?)").run(sessionKey, email, subject, now + sessionLength);
  return reply({ ok: true }, 200, { "Set-Cookie": sessionCookie(token, sessionLength) });
}

const sessionToken = (request) => request.headers.get("Cookie")?.match(/(?:^|;\s*)__Host-roster-trial=([a-f0-9-]{72})(?:;|$)/)?.[1];
async function requestSessionKey(env, request) {
  const token = sessionToken(request);
  return token ? digest(env.SESSION_SECRET, "session:" + token) : null;
}

async function currentSession(env, request) {
  const key = await requestSessionKey(env, request);
  return key && env.DB.prepare("SELECT session_key AS key,email,subject,expires FROM sessions WHERE session_key=? AND expires>?").get(key, nowSeconds());
}

// Moves the end of the session, once a day is enough.
function stayIn(env, request, session, response) {
  const expires = nowSeconds() + sessionLength;
  if (!response.ok || expires - session.expires < 86400) return response;
  env.DB.prepare("UPDATE sessions SET expires=? WHERE session_key=?").run(expires, session.key);
  response.headers.set("Set-Cookie", sessionCookie(sessionToken(request), sessionLength));
  return response;
}

async function logout(env, request) {
  const key = await requestSessionKey(env, request);
  if (key) env.DB.prepare("DELETE FROM sessions WHERE session_key=?").run(key);
  return reply({ ok: true }, 200, {
    "Set-Cookie": sessionCookie("", 0),
  });
}

// An approved applicant keeps the session. Version 1 means nothing has been revoked since approval.
const sessionHolds = ({ subject }, member) => member
  ? subject === memberSubject(member) || (subject === "applicant" && member.version === 1)
  : subject === "applicant";

// Who the top bar shows as signed in. People only ever get their own name and e-mail here.
// An archived person stays signed in, the roster just refuses them.
function accountOf(env, session) {
  if (!session) return null;
  const { email } = session;
  const member = findMember(env.DB, email);
  if (member?.active !== 0 && !sessionHolds(session, member)) return null;
  return member ? { name: member.name, email, role: member.role }
    : { name: findRegistration(env.DB, email)?.name ?? "", email, role: "applicant" };
}

// Returns the actor for the roster API, or the response that ends the request.
function authorize(env, session, { mine, trial }) {
  const expired = () => ({ denied: reply({ error: "Přihlas se znovu." }, 401) });
  if (!session) return expired();
  const { email } = session;
  const member = findMember(env.DB, email);
  const manager = member?.role === "manager", viewer = member?.role === "viewer";
  if (!manager && (trial || (!mine && !viewer) || env.STAFF_LOGIN_ENABLED !== "yes")) return { denied: forbidden() };
  if (!member) {
    if (!sessionHolds(session)) return expired();
    return registrationEnabled(env) ? { actor: { applicant: email } } : { denied: forbidden() };
  }
  if (!member.active) return { denied: forbidden() };
  if (!sessionHolds(session, member)) return expired();
  const account = { account: member.id, version: member.version, role: member.role };
  if (!manager && !viewer) return { actor: { manager: false, id: member.id, ...account,
    limitWindow: env.TEST_SKIP_AVAILABILITY_WINDOW !== "yes" } };
  if (trial) return { actor: { manager: !mine, email } };
  // The role tells the browser to open the other view instead.
  if (mine) return { denied: reply({ error: "Tahle stránka je jen pro brigádníky.", role: member.role }, 403) };
  return { actor: { manager, ...account } };
}

const routes = new Map([
  ["/", ["index.html", "text/html"]], ["/prihlaseni", ["login.html", "text/html"]],
  ["/style.css", ["style.css", "text/css"]], ["/app.js", ["app.js", "text/javascript"]],
  ["/account.js", ["account.js", "text/javascript"]], ["/login.js", ["login.js", "text/javascript"]],
  ["/manifest.webmanifest", ["manifest.webmanifest", "application/manifest+json"]],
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

// The logo and fonts never change under the same name, so browsers may keep them.
const file = (base64, type) => new Response(Uint8Array.from(atob(base64), (char) => char.charCodeAt(0)),
  { headers: { ...headers, "Content-Type": type, "Cache-Control": "public, max-age=2592000" } });

async function handleRequest(request, env) {
  const url = new URL(request.url);
  if (request.method === "GET") {
    const font = url.pathname.match(/^\/fonts\/([a-z0-9-]+\.woff2)$/)?.[1];
    if (url.pathname === "/gorila.webp") return file(assets.logo, "image/webp");
    if (Object.hasOwn(assets.icons, url.pathname)) return file(assets.icons[url.pathname], "image/png");
    if (Object.hasOwn(assets.fonts, font)) return file(assets.fonts[font], "font/woff2");
  }
  const asset = routes.get(url.pathname);
  if (asset && request.method === "GET") return page(...asset);
  const registration = request.method === "GET" && url.pathname.match(/^\/registrace(?:\/([^/]*))?\/?$/);
  if (!registration && !["/api/mine","/api/schedule", "/api/trial/code", "/api/trial/verify", "/api/account", "/api/logout"].includes(url.pathname)) {
    return reply({ error: "Stránka nebyla nalezena." }, 404);
  }
  if (!env.SESSION_SECRET || !env.sendMail || !env.DB) return failure();
  if (registration) {
    return validInvite(env, registration[1])
      ? page("register.html") : page("invite-invalid.html", "text/html", 404);
  }
  const trial=url.searchParams.get("test")==="1";
  const open=trial?rehearsal:schedule;
  const mine=url.pathname==="/api/mine";
  const roster=mine || url.pathname==="/api/schedule";
  if (url.pathname === "/api/account" && request.method === "GET") {
    return reply({account:accountOf(env,await currentSession(env,request))});
  }
  let actor;
  if (roster) {
    const session = await currentSession(env, request);
    const access = authorize(env, session, {mine, trial});
    if (access.denied) return access.denied;
    actor = access.actor;
    if (request.method === "GET") return stayIn(env,request,session,await open(env,actor));
  }
  const type = request.headers.get("Content-Type")?.split(";",1)[0].trim();
  if (request.method !== "POST" || request.headers.get("Origin") !== url.origin ||
      type?.toLowerCase() !== "application/json") {
    return reply({ error: "Nepovolený požadavek." }, 403);
  }
  const {data,status,error} = await readJson(request,roster ? 65536 : 2048);
  if (error) return reply({error},status);
  if (roster) return open(env,actor,data);
  if (url.pathname === "/api/trial/code") return requestCode(env, request, data, trial);
  if (url.pathname === "/api/trial/verify") return verify(env, data.challenge, data.code);
  if (url.pathname === "/api/logout") return logout(env, request);
  return reply({ error: "Nepovolený požadavek." }, 405);
}

export default {
  // Work which does not wait for a request. "quiet" is how long nothing new may be offered before workers get the message.
  async tick(env, quiet) {
    for (const work of [() => announceOffers(env,quiet), () => announceMonth(env), () => sendWaiting(env)]) {
      try {
        await work();
      } catch (error) {
        logError("rozesílání e-mailů se nepovedlo", error);
      }
    }
  },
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
