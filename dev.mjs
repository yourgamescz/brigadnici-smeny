// Lokální vývojový server. Nepoužívat v produkci.
//   node dev.mjs             http://localhost:8787, vedoucí se přihlašuje jako vedouci@example.test
//   PORT=8788 node dev.mjs   druhé okno nad stejnou databází s vlastním přihlášením, třeba pro brigádníka
import { createServer } from "node:http";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import "./build.mjs";

const { default: worker } = await import("./dist/server/index.js");
const port = Number(process.env.PORT || 8787);
const manager = "vedouci@example.test";
const local = (name) => new URL(name, import.meta.url);

const db = new DatabaseSync(local("dev.sqlite"));
db.exec("PRAGMA busy_timeout=5000");
// user_version říká, kolik migrací už databáze má.
const migrations = readdirSync(local("drizzle/")).filter((name) => name.endsWith(".sql")).sort();
for (let i = db.prepare("PRAGMA user_version").get().user_version; i < migrations.length; i++) {
  db.exec("BEGIN IMMEDIATE;" + readFileSync(local("drizzle/" + migrations[i]), "utf8") + `;PRAGMA user_version=${i + 1};COMMIT;`);
}

// Část rozhraní Cloudflare D1, kterou worker používá.
const DB = {
  prepare: (sql) => ({
    bind(...values) {
      const query = db.prepare(sql);
      return { first: () => query.get(...values) ?? null, run: () => query.run(...values) };
    },
  }),
  batch(statements) {
    db.exec("BEGIN IMMEDIATE");
    try {
      const results = statements.map((statement) => statement.run());
      db.exec("COMMIT");
      return results;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  },
};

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
