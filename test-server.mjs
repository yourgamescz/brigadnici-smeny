// Provozní server naživo: skutečné HTTP, SMTP se šifrováním, zálohy a nastavení. Ven nic neodchází.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import net from "node:net";
import tls from "node:tls";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { openDatabase } from "./db.mjs";
import { visitor } from "./http.mjs";
import { composeMessage, createMailer } from "./mail.mjs";
import { readConfig } from "./config.mjs";

const folder = mkdtempSync(join(tmpdir(), "rozpis-test-"));
const file = (name) => join(folder, name);
const here = fileURLToPath(new URL(".", import.meta.url));
const node = (...args) => execFileSync(process.execPath, ["--no-warnings", ...args], { encoding: "utf8", stdio: "pipe" });
const running = [];
process.on("exit", () => {
  for (const child of running) child.kill("SIGKILL");
  rmSync(folder, { recursive: true, force: true });
});

execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", "/CN=localhost",
  "-addext", "subjectAltName=DNS:localhost", "-keyout", file("key.pem"), "-out", file("cert.pem")], { stdio: "pipe" });
const certificate = { key: readFileSync(file("key.pem")), cert: readFileSync(file("cert.pem")) };

// Malý SMTP server. "refuse" říká, na který příkaz odpovědět chybou.
const inbox = [];
function smtpServer({ implicit = false, refuse = "", login = false, starttls = true, silent = false } = {}) {
  const talk = (socket, secure) => {
    let buffer = "", message = null, steps = 0;
    const user = [];
    const say = (line) => socket.write(line + "\r\n");
    socket.on("error", () => {});
    socket.on("data", (chunk) => {
      buffer += chunk;
      for (let end; (end = buffer.indexOf("\r\n")) >= 0;) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        if (message) {
          if (line !== ".") { message.lines.push(line); continue; }
          inbox.push(message);
          message = null;
          say("250 OK");
        } else if (steps) {
          user.push(Buffer.from(line, "base64").toString());
          say(--steps ? "334 UGFzc3dvcmQ6" : user.join() === "robot,tajné heslo" ? "235 OK" : "535 robot@example.test chyba");
        } else if (refuse && line.startsWith(refuse)) say("550 petr@example.test neexistuje");
        else if (line.startsWith("EHLO")) say(secure ? `250-localhost\r\n250 AUTH ${login ? "LOGIN" : "PLAIN LOGIN"}` : `250-localhost\r\n250 ${starttls ? "STARTTLS" : "SIZE"}`);
        else if (line === "STARTTLS") {
          socket.removeAllListeners("data");
          say("220 OK");
          return talk(new tls.TLSSocket(socket, { isServer: true, ...certificate }), true);
        } else if (line.startsWith("AUTH PLAIN ")) say(Buffer.from(line.slice(11), "base64").toString() === "\0robot\0tajné heslo" ? "235 OK" : "535 chyba");
        else if (line === "AUTH LOGIN") { steps = 2; say("334 VXNlcm5hbWU6"); }
        else if (line === "DATA") { message = { secure, lines: [] }; say("354 OK"); }
        else say("250 OK");
      }
    });
  };
  const greet = (socket) => { if (!silent) socket.write("220-localhost\r\n220 ESMTP\r\n"); talk(socket, implicit); };
  const server = implicit ? tls.createServer(certificate, greet) : net.createServer(greet);
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => { server.unref(); resolve(server.address().port); }));
}
const read = ({ lines }) => {
  const split = lines.indexOf(""), headers = lines.slice(0, split).join("\n"), content = lines.slice(split + 1);
  const decoded = (part) => Buffer.from(part.join(""), "base64").toString();
  const boundary = headers.match(/^Content-Type: multipart\/alternative;\n boundary="(.+)"$/m)?.[1];
  if (!boundary) return { headers, text: decoded(content) };
  assert.equal(content.at(-1), `--${boundary}--`);
  // Verze jdou od nejjednodušší, program si vybere poslední, kterou umí.
  const parts = content.slice(0, -1).join("\n").split(`--${boundary}\n`).slice(1).map((part) => part.split("\n"));
  assert.deepEqual(parts.map(([type]) => type), ["plain", "html"].map((type) => `Content-Type: text/${type}; charset=utf-8`));
  const [text, html] = parts.map((part) => decoded(part.slice(part.indexOf("") + 1)));
  return { headers, text, html };
};
const decode = (value) => value.replace(/\n /g, "").replace(/=\?utf-8\?B\?(.*?)\?=/g, (_, part) => Buffer.from(part, "base64").toString());
const smtp = (port, extra = {}) => createMailer({ smtp: { host: "localhost", port, user: "robot", password: "tajné heslo",
  from: "YourGames · Rozpis Směn <smeny@example.test>", tlsOptions: { ca: certificate.cert }, ...extra } });
const mail = { to: "petr@example.test", replyTo: "vedouci@example.test", key: "x",
  subject: "YourGames · Brigádník · Potvrzená směna · středa 13. ledna 2027 · 08:00–13:00", text: ".První řádek\n.\nŽluťoučký kůň\n" };

{
  for (const options of [{}, { login: true }]) {
    await smtp(await smtpServer(options))(mail);
    const { headers, text } = read(inbox.at(-1));
    assert.equal(inbox.at(-1).secure, true);
    assert.equal(text, mail.text.replaceAll("\n", "\r\n"));
    assert.ok(decode(headers).includes("Subject: " + mail.subject));
    assert.ok(decode(headers).includes("From: YourGames · Rozpis Směn <smeny@example.test>"));
    assert.match(headers, /^To: petr@example\.test$/m);
    assert.match(headers, /^Reply-To: vedouci@example\.test$/m);
    assert.match(headers, /^Date: \w{3}, \d{2} \w{3} \d{4} [\d:]{8} \+0000$/m);
    assert.ok(inbox.at(-1).lines.every((line) => line.length <= 78 && /^[\x20-\x7e]*$/.test(line)));
  }
  // Vzhled i text v jednom e-mailu, ani jeden se cestou nezmění.
  const styled = { ...mail, html: "<p>.Žluťoučký kůň\n.\n</p>" + "ř".repeat(5000) };
  await smtp(await smtpServer())(styled);
  const both = read(inbox.at(-1));
  assert.deepEqual([both.text, both.html], [styled.text, styled.html].map((body) => body.replaceAll("\n", "\r\n")));
  assert.ok(inbox.at(-1).lines.every((line) => line.length <= 78 && /^[\x20-\x7e]*$/.test(line)));
  // Chyba řekne proč, ale neprozradí adresu, heslo ani odpověď serveru.
  const failures = [
    [{ refuse: "RCPT" }, {}, /550 na příjemce/],
    [{}, { password: "jiné" }, /535 na přihlášení/],
    [{ login: true }, { password: "jiné" }, /535 na přihlášení/],
    [{ starttls: false }, {}, /nenabízí šifrování/],
    [{}, { tlsOptions: {} }, /spojení selhalo/],
  ];
  for (const [server, client, reason] of failures) {
    const before = inbox.length;
    await assert.rejects(smtp(await smtpServer(server), client)(mail), (error) => {
      assert.match(error.message, reason);
      assert.doesNotMatch(error.stack, /petr@|robot|tajné|jiné|neexistuje/);
      return true;
    });
    assert.equal(inbox.length, before);
  }
  // Cizí řádek se nesmí dostat do hlaviček.
  assert.ok(!composeMessage({ from: "a@example.test", ...mail, subject: "x\r\nBcc: b@example.test" }).includes("\r\nBcc:"));
  for (const to of ["a@b.cz>\r\nRCPT TO:<c@d.cz", "a b@c.cz", "", "a@b.cz, c@d.cz"]) assert.throws(() => composeMessage({ from: "a@example.test", ...mail, to }), /Neplatná/);
  console.log("E-maily přes SMTP: šifrování, přihlášení, čeština, chyby bez osobních údajů OK");
}

const settings = (extra) => ({
  APP_BASE_URL: "https://smeny.example.test", SESSION_SECRET: "x".repeat(40), MAIL_FROM: "smeny@example.test",
  DATABASE_PATH: file("rozpis.sqlite"), SMTP_HOST: "localhost", SMTP_USER: "robot", SMTP_PASSWORD: "tajné heslo",
  STAFF_LOGIN_ENABLED: "yes", SELF_REGISTRATION: "yes", ...extra,
});
{
  assert.equal(readConfig(settings()).mail.smtp.port, 587);
  assert.equal(readConfig(settings({ RESEND_API_KEY: "k", SMTP_HOST: "" })).mail.resend.apiKey, "k");
  assert.throws(() => readConfig({}), /APP_BASE_URL.*SESSION_SECRET.*DATABASE_PATH.*MAIL_FROM.*SMTP_HOST/);
  for (const wrong of [{ APP_BASE_URL: "http://smeny.example.test" }, { APP_BASE_URL: "https://smeny.example.test/x" }, { SESSION_SECRET: "krátké" }, { SMTP_PORT: "abc" }]) {
    assert.throws(() => readConfig(settings(wrong)), (error) => !error.message.includes("krátké"));
  }
  console.log("Kontrola nastavení serveru OK");
}

{
  const free = await new Promise((resolve) => { const probe = net.createServer().listen(0, "127.0.0.1", () => { const { port } = probe.address(); probe.close(() => resolve(port)); }); });
  const env = settings({ PORT: String(free), SMTP_PORT: String(await smtpServer()), NODE_EXTRA_CA_CERTS: file("cert.pem") });
  let log = "";
  const start = async () => {
    const child = spawn(process.execPath, ["--no-warnings", join(here, "server.mjs")], { cwd: folder, env: { PATH: process.env.PATH, ...env } });
    running.push(child);
    for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => { log += chunk; });
    for (let i = 0; !log.includes("běží na"); i++) { assert.ok(i < 100, log); await new Promise((resolve) => setTimeout(resolve, 50)); }
    return child;
  };
  const stop = async (child) => { log = ""; child.kill("SIGTERM"); return new Promise((resolve) => child.on("exit", resolve)); };
  // Tohle dělá Cloudflare: předá požadavek a doplní adresu návštěvníka.
  const ask = (path, body, headers = {}) => fetch(`http://127.0.0.1:${free}${path}`, { method: body ? "POST" : "GET",
    headers: { "Content-Type": "application/json", Origin: env.APP_BASE_URL, "CF-Connecting-IP": "192.0.2.7", ...headers }, body: body && JSON.stringify(body) });

  // Prvního vedoucího přidá příkaz na serveru, i když aplikace zrovna běží.
  const boss = "vedouci@example.test", manager = (...args) => node(join(here, "add-manager.mjs"), env.DATABASE_PATH, ...args);
  let server = await start();
  assert.match(log, /není žádný vedoucí/);
  assert.equal((await ask("/api/trial/code", { email: boss })).status, 404);
  for (const wrong of [["bez-zavinace", "Jana"], [boss, "123"], [boss]]) assert.throws(() => manager(...wrong));
  assert.match(manager(boss, "Jana Vedoucí"), /Hotovo/);
  const page = await ask("/prihlaseni");
  assert.equal(page.status, 200);
  // Rocket Loader v Cloudflare by jinak skripty odložil a formulář by šel odeslat bez nich.
  for (const tag of (await page.text()).match(/<script[^>]*>/g)) assert.match(tag, /^<script data-cfasync="false" /);
  assert.equal((await ask("/api/schedule")).status, 401);
  assert.equal((await ask("/api/trial/code", { email: boss }, { Origin: "https://jinde.example.test" })).status, 403);
  const { challenge } = await (await ask("/api/trial/code", { email: boss })).json();
  const sign = read(inbox.at(-1)), code = sign.text.match(/\d{6}/)[0];
  assert.ok(sign.html.includes(`>${code}<`) && sign.html.includes(`src="${env.APP_BASE_URL}/ikona-192.png"`));
  const signed = await ask("/api/trial/verify", { challenge, code });
  assert.match(signed.headers.get("set-cookie"), /^__Host-roster-trial=.*Secure; HttpOnly/);
  const cookie = signed.headers.get("set-cookie").split(";")[0];
  const roster = async () => (await ask("/api/schedule", undefined, { cookie })).json();
  const { revision, firstDay } = await roster();
  const shift = { action: "shift", day: firstDay, start: "08:00", end: "12:00" };
  assert.equal((await ask("/api/schedule", { revision, ...shift }, { cookie })).status, 400);
  const opened = await ask("/api/schedule", { revision, action: "setDayClosed", day: firstDay, closed: false }, { cookie });
  assert.equal(opened.status, 200);
  const saved = await ask("/api/schedule", { revision: (await opened.json()).revision, ...shift }, { cookie });
  assert.equal(saved.status, 200);
  assert.doesNotMatch(log, /CF-Connecting-IP/);
  // Omezení podle adresy návštěvníka platí i za proxy.
  const tries = await Promise.all(Array.from({ length: 61 }, (_, i) => ask("/api/trial/code", { email: `kdosi${i}@example.test` }, { "CF-Connecting-IP": "192.0.2.9" })));
  assert.deepEqual([404, 429].map((status) => tries.filter((answer) => answer.status === status).length), [60, 1]);
  // Zahlcení z jedné adresy ostatní nezastaví. Rozsah IPv6 jednoho zařízení se počítá dohromady.
  assert.equal(page.headers.get("x-frame-options"), "DENY");
  assert.match(page.headers.get("strict-transport-security"), /^max-age=\d{8}$/);
  assert.deepEqual(["192.0.2.1", "2001:db8:1:2:3:4:5:6", "2001:db8:1:2:9::1", undefined].map(visitor), ["192.0.2.1", "2001:db8:1:2", "2001:db8:1:2", undefined]);
  const flood = async () => (await Promise.all(Array.from({ length: 200 }, () => ask("/prihlaseni", undefined, { "CF-Connecting-IP": "2001:db8::5" }).then(async (answer) => { await answer.arrayBuffer(); return answer.status; }))));
  const answers = [];
  for (let i = 0; i < 13; i++) answers.push(...await flood());
  assert.ok(answers.filter((status) => status === 200).length >= 1200 && answers.includes(429));
  assert.equal((await ask("/prihlaseni")).status, 200);

  // Záloha za běhu, úklid starých a obnova.
  const backups = file("zalohy");
  const makeBackup = () => node(join(here, "backup.mjs"), env.DATABASE_PATH, backups, "2");
  assert.match(makeBackup(), /v pořádku, směn 1/);
  const [backupName] = readdirSync(backups);
  assert.equal(readdirSync(backups).length, 1);
  await ask("/api/schedule", { revision: (await saved.json()).revision, ...shift, start: "13:00", end: "15:00" }, { cookie });
  assert.equal((await roster()).shifts.length, 2);
  assert.equal(await stop(server), 0);
  for (const suffix of ["", "-wal", "-shm"]) rmSync(env.DATABASE_PATH + suffix, { force: true });
  execFileSync("cp", [join(backups, backupName), env.DATABASE_PATH]);
  server = await start();
  assert.equal((await roster()).shifts.length, 1);
  assert.equal(await stop(server), 0);
  for (const day of ["2020-01-01", "2020-01-02"]) execFileSync("cp", [join(backups, backupName), join(backups, `rozpis-${day}_000000.sqlite`)]);
  assert.match(makeBackup(), /smazaných starých záloh [12]/);
  assert.equal(readdirSync(backups).length, 2);
  assert.throws(() => node(join(here, "backup.mjs"), file("neni.sqlite"), backups));
  assert.throws(() => execFileSync(process.execPath, [join(here, "server.mjs")], { env: { PATH: process.env.PATH }, stdio: "pipe" }), (error) => /chybí APP_BASE_URL/.test(error.stderr));
  openDatabase(env.DATABASE_PATH).close();
  console.log("Provozní server: přihlášení, proxy, limity, restart, záloha a obnova OK");
}
process.exit(0);
