// Lokální vývojový server. Nepoužívat v produkci, na té běží server.mjs.
//   npm run dev             http://localhost:8787, vedoucí se přihlašuje jako vedouci@example.test
//   PORT=8788 npm run dev   druhé okno nad stejnou databází s vlastním přihlášením, třeba pro brigádníka
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import "./build.mjs";
import { openDatabase } from "./db.mjs";
import { respond } from "./http.mjs";

const { default: worker } = await import("./dist/server/index.js");
const port = Number(process.env.PORT || 8787);
const origin = "http://localhost:" + port;
const manager = "vedouci@example.test";

const env = {
  DB: openDatabase(fileURLToPath(new URL("dev.sqlite", import.meta.url))),
  SESSION_SECRET: "local-dev-only",
  MANAGER_EMAIL: manager,
  STAFF_LOGIN_ENABLED: "yes",
  SELF_REGISTRATION: "yes",
  APP_BASE_URL: "https://localhost:" + port,
  // Nic neodchází ven, zprávy se vypíšou do terminálu.
  sendMail: async ({ to, subject, text }) =>
    console.log(`\n--- E-mail pro ${to}\n${subject}\n\n${text.replaceAll("https://localhost", "http://localhost")}\n---`),
};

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
}).listen(port, "localhost", () => console.log(`Rozpis směn: ${origin} (vedoucí ${manager})`));
