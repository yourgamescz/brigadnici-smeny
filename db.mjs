// Otevře databázi SQLite a doplní chybějící migrace.
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

const folder = new URL("drizzle/", import.meta.url);

// user_version říká, kolik migrací už databáze má.
export function migrate(db, limit = Infinity) {
  const files = readdirSync(folder).filter((name) => name.endsWith(".sql")).sort().slice(0, limit);
  for (let i = db.prepare("PRAGMA user_version").get().user_version; i < files.length; i++) {
    db.exec("BEGIN IMMEDIATE");
    try {
      db.exec(readFileSync(new URL(files[i], folder), "utf8"));
      db.exec(`PRAGMA user_version=${i + 1}`);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw new Error("Migrace " + files[i] + " se nepovedla", { cause: error });
    }
  }
}

export function openDatabase(path) {
  const db = new DatabaseSync(path);
  db.exec("PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;");
  migrate(db);
  return db;
}

export const countManagers = (db) =>
  db.prepare("SELECT COUNT(*) AS count FROM members WHERE role='manager' AND active=1").get().count;

// První vedoucí se přidává ze serveru, další už v aplikaci. Člověku, který v databázi je, změní roli a obnoví přístup.
export function addManager(db, { email, name }) {
  const address = email?.trim().toLowerCase() ?? "", label = name?.trim() ?? "";
  if (address.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) throw new Error("Zadej platný e-mail.");
  if (label.length > 80 || !/\p{L}/u.test(label) || label.includes("@")) throw new Error("Zadej jméno bez e-mailové adresy (nejvýše 80 znaků).");
  db.exec("BEGIN IMMEDIATE");
  try {
    db.exec("UPDATE settings SET value=CAST(value+1 AS TEXT) WHERE key='revision'");
    db.prepare("DELETE FROM registrations WHERE email=?").run(address);
    db.prepare(`INSERT INTO members(id,name,email,role,active,version,revision)
      VALUES(?,?,?,'manager',1,1,(SELECT CAST(value AS INTEGER) FROM settings WHERE key='revision'))
      ON CONFLICT(email) DO UPDATE SET name=excluded.name,role='manager',active=1,version=version+1,revision=excluded.revision`)
      .run(crypto.randomUUID(), label, address);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
