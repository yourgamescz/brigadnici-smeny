"use strict";

// The top bar on every page: who is signed in, their menu and signing out.
// Runs next to app.js or login.js, so it keeps its names to itself.
(() => {
  const area = document.querySelector("#account");
  const menuButton = area.querySelector("#account-button");
  const menu = area.querySelector("#account-menu");
  const signOut = area.querySelector("#sign-out");
  const roles = { manager: "Vedoucí", viewer: "Manažer", worker: "Brigádník", applicant: "Registrace" };

  function initials(name) {
    const words = name.split(/\s+/).filter(Boolean);
    return [words[0], ...words.slice(1).slice(-1)].map((word) => [...word][0]).join("").toLocaleUpperCase("cs");
  }

  function show(account) {
    area.querySelector("#signed-out").hidden = Boolean(account);
    menuButton.hidden = !account;
    if (!account) return toggle(false);
    const label = account.name || account.email;
    // The first name is enough on a phone.
    const [first, ...rest] = label.split(" ");
    const family = document.createElement("span");
    family.className = "wide";
    family.textContent = rest.length ? " " + rest.join(" ") : "";
    menuButton.querySelector("[data-name]").replaceChildren(first, family);
    menu.querySelector("[data-name]").textContent = account.name;
    for (const role of area.querySelectorAll("[data-role]")) role.textContent = roles[account.role];
    menu.querySelector("[data-email]").textContent = account.email;
    menuButton.querySelector(".avatar").textContent = initials(label);
    menuButton.setAttribute("aria-label", "Přihlášený účet: " + label);
    const signedIn = document.querySelector("#signed-in");
    if (!signedIn) return;
    signedIn.querySelector("strong").textContent = label;
    signedIn.querySelector("a").href = "/?pohled=" + (["manager", "viewer"].includes(account.role) ? "vedouci" : "brigadnik");
    signedIn.hidden = false;
  }

  async function load() {
    try {
      const response = await fetch("/api/account", { signal: AbortSignal.timeout(12000) });
      if (!response.ok) throw new Error("account");
      show((await response.json()).account);
    } catch {
      setTimeout(load, 5000);
    }
  }

  function toggle(open) {
    menu.hidden = !open;
    menuButton.setAttribute("aria-expanded", open);
  }

  menuButton.addEventListener("click", () => toggle(menu.hidden));
  document.addEventListener("click", (event) => {
    if (!area.contains(event.target)) toggle(false);
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || menu.hidden) return;
    toggle(false);
    menuButton.focus();
  });

  signOut.addEventListener("click", async () => {
    signOut.disabled = true;
    try {
      const response = await fetch("/api/logout", {
        method: "POST", signal: AbortSignal.timeout(12000), headers: { "Content-Type": "application/json" }, body: "{}",
      });
      if (!response.ok) throw new Error("logout");
      location.assign("/prihlaseni");
    } catch {
      signOut.disabled = false;
      signOut.textContent = "Nepovedlo se, zkus to znovu";
    }
  });

  // app.js calls this when a new person fills in their name or gets approved.
  window.refreshAccount = load;
  load();
})();
