// Přidá vedoucího:  node add-manager.mjs <databáze> <e-mail> "<Jméno Příjmení>"
// Lokálně:          npm run vedouci -- <e-mail> "<Jméno Příjmení>"
import { addManager, openDatabase } from "./db.mjs";

const [path, email, name] = process.argv.slice(2);
if (!path || !email || !name) {
  console.error('Použití: node add-manager.mjs <databáze> <e-mail> "<Jméno Příjmení>"');
  process.exit(1);
}
const db = openDatabase(path);
try {
  addManager(db, { email, name });
  console.log(`Hotovo. ${name} se přihlásí e-mailem ${email} jako vedoucí.`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  db.close();
}
