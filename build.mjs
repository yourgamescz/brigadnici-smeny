import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";

const sourceFile = (name) => readFile(new URL(name, import.meta.url), "utf8");

async function concatenate(paths) {
  return (await Promise.all(paths.map(sourceFile))).join("\n");
}

export const assets = Object.fromEntries(await Promise.all(
  ["index.html", "style.css", "login.html", "register.html", "invite-invalid.html", "account.js", "login.js", "manifest.webmanifest"].map(async (name) => [name, await sourceFile("web/" + name)]),
));
assets["app.js"] = await concatenate(["web/shared.js", "common/calendar.js", "web/manager.js", "web/worker.js", "web/app.js"]);
const header = await sourceFile("web/header.html");
for (const page of ["index.html", "login.html", "register.html", "invite-invalid.html"]) assets[page] = assets[page].replace("<!--header-->", header.trim());
// Changes only when something the open page is made of changes. The page compares it with what the server says, see takeNewVersion().
assets.version = createHash("sha256").update(["index.html", "style.css", "account.js", "app.js"].map((name) => assets[name]).join("\0")).digest("hex").slice(0, 12);
assets["app.js"] = assets["app.js"].replace('"use strict";', `"use strict";\nconst appVersion = "${assets.version}";`);
const binary = (name) => readFile(new URL("web/" + name, import.meta.url), "base64");
assets.logo = await binary("gorila.webp");
assets.icons = Object.fromEntries(await Promise.all(["ikona-180.png", "ikona-192.png", "ikona-512.png"].map(async (name) => ["/" + name, await binary(name)])));
assets.fonts = Object.fromEntries(await Promise.all(
  (await readdir(new URL("web/fonts/", import.meta.url))).filter(name => name.endsWith(".woff2")).map(async name => [name, await binary("fonts/" + name)]),
));

const source = await concatenate(["common/calendar.js", ...["storage", "months", "excel", "planning", "message", "outbox", "notifications", "schedule", "rehearsal", "index"].map(name => "worker/" + name + ".js")]);
await mkdir(new URL("dist/server/", import.meta.url), { recursive: true });
await writeFile(new URL("dist/server/index.js", import.meta.url), "const assets = " + JSON.stringify(assets) + ";\n" + source);
