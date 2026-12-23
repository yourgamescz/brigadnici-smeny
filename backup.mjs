// Denní záloha databáze za provozu:  node backup.mjs <databáze> <složka> [kolik záloh nechat]
import { chmodSync, mkdirSync, readdirSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { backup, DatabaseSync } from "node:sqlite";

const [source, folder, keep = "30"] = process.argv.slice(2);
if (!source || !folder || !(Number(keep) >= 1)) {
  console.error("Použití: node backup.mjs <databáze> <složka> [kolik záloh nechat]");
  process.exit(1);
}
mkdirSync(folder, { recursive: true, mode: 0o700 });
const stamp = new Date().toISOString().slice(0, 19).replace("T", "_").replaceAll(":", "");
const target = join(folder, `rozpis-${stamp}.sqlite`), unfinished = target + ".tmp";

const db = new DatabaseSync(source, { readOnly: true });
await backup(db, unfinished);
db.close();
chmodSync(unfinished, 0o600);

// Zálohu, která nejde otevřít a přečíst, neuznáme a starší nemažeme.
const copy = new DatabaseSync(unfinished);
copy.exec("PRAGMA journal_mode=DELETE");
const { integrity_check: result } = copy.prepare("PRAGMA integrity_check").get();
const shifts = copy.prepare("SELECT COUNT(*) AS count FROM shifts").get().count;
copy.close();
if (result !== "ok") throw new Error("Záloha je poškozená: " + result);
renameSync(unfinished, target);

const old = readdirSync(folder).filter((name) => /^rozpis-.*\.sqlite$/.test(name)).sort().slice(0, -Number(keep));
for (const name of old) rmSync(join(folder, name));
console.log(`Záloha ${target} je v pořádku, směn ${shifts}, smazaných starých záloh ${old.length}`);
