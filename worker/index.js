const headers = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "default-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'",
};
const reply = (data, status = 200, extra = {}) => Response.json(data, { status, headers: { ...headers, ...extra } });
const encoder = new TextEncoder();
const nowSeconds = () => Math.floor(Date.now() / 1000);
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

async function issue(env, owner, email) {
  const challenge = crypto.randomUUID();
  const code = randomCode();
  const now = nowSeconds();
  const codeKey = await digest(env.RESEND_API_KEY, "code:" + challenge + ":" + code);
  const slot = await env.DB.prepare(
    `INSERT INTO trial_codes(owner_key,challenge,code_key,issued) VALUES(?,?,?,?)
     ON CONFLICT(owner_key) DO UPDATE SET challenge=excluded.challenge,code_key=excluded.code_key,
       issued=excluded.issued,attempts=0,used=0 WHERE trial_codes.issued<=?
     RETURNING challenge`,
  ).bind(owner, challenge, codeKey, now, now - 60).first();
  if (!slot) return reply({ error: "Před vyžádáním dalšího kódu počkej jednu minutu." }, 429);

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
        text: `Tvůj kód pro zkušební přihlášení je ${code}. Platí 10 minut.`,
      }),
    });
  } catch {
    sent = null;
  }
  if (!sent?.ok) {
    await env.DB.prepare("UPDATE trial_codes SET used=1 WHERE owner_key=? AND challenge=?").bind(owner, challenge).run();
    return reply({ error: "Kód se nepodařilo předat k odeslání. Zkus to za minutu." }, 502);
  }
  return reply({ challenge });
}

async function verify(env, owner, challenge, code) {
  if (typeof challenge !== "string" || !/^[0-9a-f-]{36}$/.test(challenge) || typeof code !== "string" || !/^\d{6}$/.test(code)) {
    return reply({ error: "Zadej šestimístný kód." }, 400);
  }
  const now = nowSeconds();
  const codeKey = await digest(env.RESEND_API_KEY, "code:" + challenge + ":" + code);
  const claim = await env.DB.prepare(
    `UPDATE trial_codes SET attempts=attempts+1,used=CASE WHEN code_key=? THEN 1 ELSE 0 END
     WHERE owner_key=? AND challenge=? AND issued>=? AND used=0 AND attempts<5 RETURNING used`,
  ).bind(codeKey, owner, challenge, now - 600).first();
  if (!claim?.used) return reply({ error: "Kód není správný nebo už vypršel." }, 400);
  const token = crypto.randomUUID() + crypto.randomUUID();
  const sessionKey = await digest(env.RESEND_API_KEY, "session:" + token);
  await env.DB.batch([
    env.DB.prepare("DELETE FROM device_sessions WHERE expires<=?").bind(now),
    env.DB.prepare("INSERT INTO device_sessions VALUES(?,?,?)").bind(owner, sessionKey, now + 604800)
  ]);
  return reply({ ok: true }, 200, {
    "Set-Cookie": `__Host-roster-trial=${token}; Path=/; Max-Age=604800; Secure; HttpOnly; SameSite=Strict`,
  });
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

async function handleRequest(request, env) {
  const url = new URL(request.url);
  const identity = request.headers.get("oai-authenticated-user-id");
  const accountEmail = request.headers.get("oai-authenticated-user-email")?.trim().toLowerCase();
  if (!identity || !accountEmail) return reply({ error: "Otevři stránku pod svým účtem ChatGPT." }, 401);
  if (url.pathname === "/yourgames.webp" && request.method === "GET") {
    const bytes=Uint8Array.from(atob(assets.logo),c=>c.charCodeAt(0));
    return new Response(bytes,{headers:{...headers,"Content-Type":"image/webp"}});
  }
  const asset = routes.get(url.pathname);
  if (asset && request.method === "GET") {
    const [name, type] = asset;
    return new Response(assets[name], { headers: { ...headers, "Content-Type": type + "; charset=utf-8" } });
  }
  if (!["/api/mine","/api/schedule", "/api/trial/code", "/api/trial/verify", "/api/trial/session"].includes(url.pathname)) {
    return reply({ error: "Stránka nebyla nalezena." }, 404);
  }
  if (!env.RESEND_API_KEY || !env.DB) return failure();
  // Site access and the primary mailbox OTP are both required. Sessions stay per identity.
  const primary = env.TEST_LOGIN_EMAIL?.trim().toLowerCase();
  if (!primary) return failure();
  const trial=url.searchParams.get("test")==="1";
  const planKey=trial?"registration-rehearsal-v1":"private-roster-2027";
  const manager = accountEmail===primary || accountEmail===env.ROSTER_SECONDARY_EMAIL?.trim().toLowerCase();
  const mine=url.pathname==="/api/mine";
  const roster=mine || url.pathname==="/api/schedule";
  let actor={manager:!mine,preview:mine,id:"preview"};
  if(trial) {
    if(!manager) return forbidden();
    actor=mine ? {trial:true,applicant:primary} : {trial:true,manager:true};
  }
  let subject=identity;
  if(!manager) {
    // The member directory only grants staff access when the login gate is enabled.
    if(env.STAFF_LOGIN_ENABLED!=="yes" || (roster && !mine)) return forbidden();
    const row=await env.DB.prepare("SELECT payload FROM schedules WHERE account=?").bind(planKey).first();
    const member=row && JSON.parse(row.payload).members?.find(p=>p.email===accountEmail);
    if(member?.active) {
      actor={manager:false,preview:false,id:member.id,version:member.version,limitWindow:env.TEST_SKIP_AVAILABILITY_WINDOW!=="yes"};
      subject=JSON.stringify(["worker",identity,member.id,member.version]);
    } else {
      if(member || env.SELF_REGISTRATION!=="yes" || accountEmail.length>254 ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(accountEmail)) return forbidden();
      actor={applicant:accountEmail};
      subject=JSON.stringify(["applicant",identity,accountEmail]);
    }
  }
  const owner=await digest(env.RESEND_API_KEY,"owner:"+subject);
  if (roster || url.pathname === "/api/trial/session") {
    const denied = () => roster ? reply({error:"Přihlas se znovu."},401) : reply({ok:false});
    const token = request.headers.get("Cookie")?.match(/(?:^|;\s*)__Host-roster-trial=([a-f0-9-]{72})(?:;|$)/)?.[1];
    if (!token) return denied();
    const key = await digest(env.RESEND_API_KEY, "session:" + token);
    const session = await env.DB.prepare("SELECT 1 FROM device_sessions WHERE owner_key=? AND session_key=? AND expires>? UNION ALL SELECT 1 FROM trial_sessions WHERE owner_key=? AND session_key=? AND expires>?")
      .bind(owner, key, nowSeconds(), owner, key, nowSeconds()).first();
    if (!session) return denied();
    if (!roster) return reply({ok:true});
    if (request.method === "GET") return schedule(env,planKey,actor);
  }
  const type = request.headers.get("Content-Type")?.split(";",1)[0].trim();
  if (request.method !== "POST" || request.headers.get("Origin") !== url.origin ||
      type?.toLowerCase() !== "application/json") {
    return reply({ error: "Nepovolený požadavek." }, 403);
  }
  const {data,status,error} = await readJson(request,roster ? 65536 : 1024);
  if (error) return reply({error},status);
  if (roster) return schedule(env,planKey,actor,data);
  if (url.pathname === "/api/trial/code") {
    const recipient = manager ? primary : accountEmail;
    if (!recipient) return failure();
    if (typeof data.email !== "string" || data.email.trim().toLowerCase() !== recipient) {
      return reply({ error: "Použij e-mail nastavený pro soukromou zkoušku." }, 403);
    }
    return issue(env, owner, recipient);
  }
  if (url.pathname === "/api/trial/verify") return verify(env, owner, data.challenge, data.code);
  return reply({ error: "Nepodporovaná metoda." }, 405);
}

export default {
  async fetch(request, env) {
    try {
      return await handleRequest(request,env);
    } catch (error) {
      console.error("Rozpis · chyba serveru",error instanceof Error ? error.name : "UnknownError");
      return reply({error:"Rozpis se nepodařilo načíst nebo uložit. Zkus to znovu."},500);
    }
  },
};
