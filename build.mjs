import { mkdir, readFile, writeFile } from "node:fs/promises";

const sourceFile = (name) => readFile(new URL(name, import.meta.url), "utf8");

async function concatenate(paths) {
  return (await Promise.all(paths.map(sourceFile))).join("\n");
}

export const assets = Object.fromEntries(await Promise.all(
  ["index.html", "style.css", "login.html", "register.html", "invite-invalid.html", "login.js"].map(async (name) => [name, await sourceFile("web/" + name)]),
));
assets["app.js"] = await concatenate(["shared", "manager", "worker", "app"].map(name => "web/" + name + ".js"));
const brand = await sourceFile("web/brand.html");
for (const page of ["index.html", "login.html", "register.html", "invite-invalid.html"]) assets[page] = assets[page].replace("<!--brand-->", brand);
assets.logo = await readFile(new URL("web/yourgames.webp", import.meta.url), "base64");

const source = await concatenate(["storage", "months", "excel", "planning", "notifications", "schedule", "rehearsal", "index"].map(name => "worker/" + name + ".js"));
await mkdir(new URL("dist/server/", import.meta.url), { recursive: true });
await writeFile(new URL("dist/server/index.js", import.meta.url), "const assets = " + JSON.stringify(assets) + ";\n" + source);
try {
  const hosting = await sourceFile(".openai/hosting.json");
  JSON.parse(hosting);
  await mkdir(new URL("dist/.openai/", import.meta.url), { recursive: true });
  await writeFile(new URL("dist/.openai/hosting.json", import.meta.url), hosting);
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}
