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
