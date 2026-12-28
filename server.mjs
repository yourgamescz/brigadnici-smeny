// Provozní server. Poslouchá jen na 127.0.0.1, zvenku se na něj jde jen přes Cloudflare Tunnel.
// Aplikaci předem sestaví "npm run build".
import { createServer } from "node:http";
import { readConfig } from "./config.mjs";
import { countManagers, openDatabase } from "./db.mjs";
import { createLimiter, respond, visitor } from "./http.mjs";
import { createMailer } from "./mail.mjs";
import worker from "./dist/server/index.js";

let config;
try {
  config = readConfig(process.env);
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
const db = openDatabase(config.database);
const env = { ...config.app, DB: db, sendMail: createMailer(config.mail) };

if (!countManagers(db)) console.error("Rozpis · zatím tu není žádný vedoucí, přidej ho podle docs/PROVOZ.md");

// Prohlížeč smí stránku otevřít jen přes HTTPS a nikdo ji nesmí vložit do své.
const extra = { "Strict-Transport-Security": "max-age=31536000", "X-Frame-Options": "DENY" };
// Otevřený rozpis se ptá 12× za minutu a přes firemní wifi mají všichni stejnou adresu. Tohle stačí pro sto lidí.
const flooding = createLimiter(1200);

let warned = false;
const server = createServer((req, res) => {
  const client = visitor(req.headers["cf-connecting-ip"]);
  if (!client && !warned) {
    warned = true;
    console.error("Rozpis · požadavek nemá hlavičku CF-Connecting-IP od Cloudflare, omezení pokusů o přihlášení podle adresy nefunguje");
  }
  if (client) {
    if (flooding(client)) {
      return res.writeHead(429, { "Content-Type": "application/json", "Retry-After": "60", ...extra })
        .end(JSON.stringify({ error: "Moc požadavků najednou. Zkus to prosím za minutu." }));
    }
    req.headers["cf-connecting-ip"] = client;
  }
  return respond(req, res, { origin: config.origin, extra, handle: (request) => worker.fetch(request, env) });
});
server.listen(config.port, "127.0.0.1", () => console.log(`Rozpis směn běží na 127.0.0.1:${config.port} pro ${config.origin}`));

const ticking = setInterval(() => worker.tick(env), 60_000);

function stop() {
  clearInterval(ticking);
  server.close(() => {
    db.close();
    process.exit(0);
  });
  server.closeIdleConnections();
}
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
