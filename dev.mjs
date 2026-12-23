// Lokální vývojový server. Nepoužívat v produkci.
//   node dev.mjs             http://localhost:8787, vedoucí se přihlašuje jako vedouci@example.test
//   PORT=8788 node dev.mjs   druhé okno nad stejnou databází s vlastním přihlášením, třeba pro brigádníka
import { createServer } from "node:http";
import "./build.mjs";
import { openDatabase } from "./db.mjs";

const { default: worker } = await import("./dist/server/index.js");
const port = Number(process.env.PORT || 8787);
const manager = "vedouci@example.test";
const local = (name) => new URL(name, import.meta.url);

const DB = openDatabase(local("dev.sqlite"));

const env = {
  DB,
  RESEND_API_KEY: "local-dev-only",
  TEST_LOGIN_EMAIL: manager,
  STAFF_LOGIN_ENABLED: "yes",
  SELF_REGISTRATION: "yes",
  APP_BASE_URL: "https://localhost:" + port,
};

// Worker volá fetch jen kvůli e-mailům. Nic neodchází ven, zprávy se vypíšou do terminálu.
globalThis.fetch = async (url, options) => {
  if (String(url) !== "https://api.resend.com/emails") throw new Error("Lokální server blokuje požadavek na " + url);
  const mail = JSON.parse(options.body);
  console.log(`\n--- E-mail pro ${mail.to.join(", ")}\n${mail.subject}\n\n${mail.text.replaceAll("https://localhost", "http://localhost")}\n---`);
  return Response.json({ id: "local" });
};

createServer(async (req, res) => {
  try {
    const origin = "http://localhost:" + port;
    if (req.headers.host !== "localhost:" + port) {
      res.writeHead(302, { Location: origin }).end();
      return;
    }
    const headers = new Headers();
    for (const [name, value] of Object.entries(req.headers)) headers.set(name, String(value));
    // Cookie s předponou __Host- vyžaduje HTTPS, na localhostu proto používá jiný název.
    // Port je v názvu, protože cookies se mezi porty sdílejí.
    const cookie = headers.get("cookie");
    if (cookie) headers.set("cookie", cookie.replace(`dev-${port}-roster-trial=`, "__Host-roster-trial="));

    const hasBody = !["GET", "HEAD"].includes(req.method);
    const response = await worker.fetch(new Request(origin + req.url, {
      method: req.method, headers, ...(hasBody ? { body: req, duplex: "half" } : {}),
    }), env);

    const out = Object.fromEntries(response.headers);
    if (out["set-cookie"]) {
      out["set-cookie"] = out["set-cookie"].replace("__Host-roster-trial=", `dev-${port}-roster-trial=`).replace(" Secure;", "");
    }
    res.writeHead(response.status, out).end(Buffer.from(await response.arrayBuffer()));
  } catch (error) {
    console.error(error);
    if (!res.headersSent) res.writeHead(500);
    res.end();
  }
}).listen(port, "localhost", () => console.log(`Rozpis směn: http://localhost:${port} (vedoucí ${manager})`));
