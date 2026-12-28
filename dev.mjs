// Lokální vývojový server. Nepoužívat v produkci, na té běží server.mjs.
//   npm run dev             http://localhost:8787, vedoucí se přihlašuje jako vedouci@example.test
//                           nebo e-mailem přidaným přes npm run vedouci -- <e-mail> "<Jméno>"
//   PORT=8788 npm run dev   druhé okno nad stejnou databází s vlastním přihlášením, třeba pro brigádníka
import { spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import "./build.mjs";
import { readMail } from "./config.mjs";
import { addManager, countManagers, openDatabase } from "./db.mjs";
import { respond } from "./http.mjs";
import { createMailer } from "./mail.mjs";

const { default: worker } = await import("./dist/server/index.js");
const port = Number(process.env.PORT || 8787);
const origin = "http://localhost:" + port;
const local = (name) => fileURLToPath(new URL(name, import.meta.url));

// Zapne pojistku proti nechtěnému nasazení, viz .githooks/pre-push. V kopii bez Gitu se nic nestane.
spawnSync("git", ["config", "core.hooksPath", ".githooks"], { cwd: local(".") });

const DB = openDatabase(local("dev.sqlite"));
if (!countManagers(DB)) addManager(DB, { email: "vedouci@example.test", name: "Vedoucí" });

// S heslem v .env se e-maily opravdu posílají, jinak se vypíšou do terminálu.
try {
  process.loadEnvFile(local(".env"));
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}
const deliver = process.env.SMTP_PASSWORD ? createMailer(readMail(process.env)) : null;
const reserved = /(?:\.(?:test|example|invalid|localhost)|@example\.(?:com|net|org))$/i;

const env = {
  DB,
  SESSION_SECRET: "local-dev-only",
  STAFF_LOGIN_ENABLED: "yes",
  SELF_REGISTRATION: "yes",
  APP_BASE_URL: "https://localhost:" + port,
  async sendMail(mail) {
    const [text, html] = [mail.text, mail.html].map((body) => body.replaceAll("https://localhost", "http://localhost"));
    if (deliver && !reserved.test(mail.to)) return deliver({ ...mail, text, html });
    console.log(`\n--- E-mail pro ${mail.to}\n${mail.subject}\n\n${text}\n---`);
  },
};

setInterval(() => worker.tick(env), 60_000);

// Cookie s předponou __Host- vyžaduje HTTPS, na localhostu proto používá jiný název.
// Port je v názvu, protože cookies se mezi porty sdílejí.
const localCookie = `dev-${port}-roster-trial=`;
async function handle(request) {
  const cookie = request.headers.get("cookie");
  if (cookie) request.headers.set("cookie", cookie.replace(localCookie, "__Host-roster-trial="));
  const response = await worker.fetch(request, env);
  const issued = response.headers.get("set-cookie");
  if (issued) response.headers.set("set-cookie", issued.replace("__Host-roster-trial=", localCookie).replace(" Secure;", ""));
  return response;
}

createServer((req, res) => {
  if (req.headers.host !== "localhost:" + port) return res.writeHead(302, { Location: origin }).end();
  return respond(req, res, { origin, handle });
}).listen(port, "localhost", () => console.log(`Rozpis směn: ${origin}, e-maily se ${deliver ? "opravdu posílají" : "jen vypisují sem"}`));
