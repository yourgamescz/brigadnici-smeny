// Nasazení na ostrý provoz: npm run nasadit
// Jediná cesta, jak poslat main na GitHub. Server si ji odtud do dvou minut sám stáhne a nasadí.
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
const git = (...args) => execFileSync("git", args, { cwd: here, encoding: "utf8" }).trim();
const stop = (reason) => { console.error("Nenasazeno: " + reason); process.exit(1); };

if (git("branch", "--show-current") !== "main") stop("přepni se do větve main a slouč do ní hotovou větev.");
if (git("status", "--porcelain")) stop("ve složce jsou neuložené změny. Commitni je, nebo je odlož.");
git("fetch", "-q", "origin", "main");
const [newer, waiting] = git("rev-list", "--left-right", "--count", "origin/main...main").split(/\s+/).map(Number);
if (newer) stop("na GitHubu je novější verze. Slouč ji příkazem git merge origin/main, vyzkoušej to a spusť nasazení znovu.");
if (!waiting) stop("není co nasadit, na GitHubu už je to samé.");

const migrations = (filter) => git("diff", "--name-only", "--diff-filter=" + filter, "origin/main", "main", "--", "drizzle");
if (migrations("a")) stop("změnila se hotová migrace. Databáze na serveru ji už má za sebou, přidej místo toho novou:\n" + migrations("a"));
// Migrace se spouští podle pořadí. Nová s nižším číslem, než už server má, by se přeskočila.
const latest = git("ls-tree", "--name-only", "origin/main", "drizzle/").split("\n").at(-1);
const early = migrations("A").split("\n").filter((name) => name && name < latest);
if (early.length) stop(`nová migrace musí mít vyšší číslo než ${latest}. Přejmenuj ji:\n${early.join("\n")}`);

console.log("Na ostrý provoz půjde:\n" + git("log", "--format=%h %s", "origin/main..main").replace(/^/gm, "  "));
if (migrations("A")) console.log("Mění se i databáze, návrat ke starší verzi by se musel udělat ručně podle docs/PROVOZ.md.");
console.log("Spouštím testy…");
for (const file of ["test.mjs", "test-server.mjs"]) {
  const { status, stdout, stderr } = spawnSync(process.execPath, [file], { cwd: here, encoding: "utf8" });
  if (status) stop("neprošly testy v " + file + ".\n" + (stdout + stderr).trim().split("\n").slice(-30).join("\n"));
}
const { status } = spawnSync("git", ["push", "origin", "main"], { cwd: here, stdio: "inherit", env: { ...process.env, NASADIT: "ano" } });
if (status) stop("GitHub změny nepřijal, důvod je výš.");
console.log("Odesláno. Server si novou verzi do dvou minut vezme, sám ji otestuje a spustí. Pak zkontroluj https://brigadnici-smeny.yourgames.cz");
