"use strict";

const requestForm = document.querySelector("#request-code");
const verifyForm = document.querySelector("#verify-code");
const feedback = document.querySelector("#feedback");
const query = new URLSearchParams(location.search);
const trial = query.get("test") === "1";
// The registration page carries the invite in its path: /registrace/<invite>
const invite = location.pathname.match(/^\/registrace\/([^/]+)/)?.[1];
if(trial) {
  document.querySelector("h1").textContent="Zkouška registrace";
  requestForm.querySelector("p").textContent="Zadej svůj e-mail vedoucího. Po ověření si vyzkoušíš obě role bez přidání brigádníka.";
  requestForm.querySelector(".hint").hidden=true;
}
const verifyButton = verifyForm.querySelector(".primary");
const verifyLabel = verifyButton.textContent;
let challenge = "", codeEmail = "";

function message(text, kind = "") {
  feedback.textContent = text;
  feedback.hidden = !text;
  feedback.className = kind;
}

async function submit(path, data) {
  const response = await fetch(path, {
    method: "POST",
    signal: AbortSignal.timeout(12000),
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  const payload = await response.json();
  if (!response.ok) throw Object.assign(new Error(payload.error), { status: response.status, unknown: payload.unknown });
  return payload;
}

function showStep(verifying) {
  requestForm.hidden = verifying;
  verifyForm.hidden = !verifying;
  if (verifying) verifyForm.reset();
  document.querySelectorAll(".stages li").forEach((stage, index) => index === Number(verifying) ? stage.setAttribute("aria-current", "step") : stage.removeAttribute("aria-current"));
  (verifying ? verifyForm.elements.code : requestForm.elements.email).focus();
}

function report(error) {
  message(error.name==="TimeoutError"?"Server včas neodpověděl. Zkus to znovu.":error.message, error.unknown?"notice":"error");
  // The answer already says what the hint does.
  if(error.unknown) requestForm.querySelector(".hint").hidden=true;
}

requestForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  event.submitter.disabled = true;
  message("");
  const email = requestForm.elements.email.value.trim();
  try {
    const details = invite ? { email, invite, name: requestForm.elements.name.value } : { email };
    const sent = await submit("/api/trial/code" + (trial ? "?test=1" : ""), details);
    challenge = sent.challenge;
    codeEmail = email;
    const signIn = invite && sent.registered;
    document.querySelector("#code-sent").textContent = (signIn ? "Registraci už máš, stačí se přihlásit. " : "") +
      `Kód jsme poslali na ${email}. Platí 10 minut.`;
    verifyButton.textContent = signIn ? "Přihlásit se" : verifyLabel;
    if (signIn) document.querySelector(".stages").hidden = true;
    showStep(true);
  } catch (error) {
    // Going back and forth within a minute must not cost the visitor the code they already have.
    if (error.status === 429 && challenge && email === codeEmail) {
      showStep(true);
      message("Kód už jsme ti poslali, zkus ho najít v e-mailu. Nový jde poslat za minutu.", "notice");
    } else report(error);
  } finally {
    event.submitter.disabled = false;
  }
});

document.querySelector("#change-email").addEventListener("click", () => {
  message("");
  showStep(false);
});

// The details were filled in before the code. If this fails, the roster page asks for them again.
async function finishRegistration({ name, group }) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const mine = await (await fetch("/api/mine", { signal: AbortSignal.timeout(12000) })).json();
      const action = mine.needsName ? "completeProfile" : mine.registration === "new" ? "register" : null;
      if (action) await submit("/api/mine", { action, name: name.value, group: group.value, revision: mine.revision });
      return;
    } catch (error) {
      if (error.status !== 409) return;
    }
  }
}

verifyForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  event.submitter.disabled = true;
  message("");
  try {
    await submit("/api/trial/verify", { challenge, code: verifyForm.elements.code.value });
    if (invite) await finishRegistration(requestForm.elements);
    const next=new URLSearchParams({pohled:invite||query.get("pohled")==="brigadnik"?"brigadnik":"vedouci"});
    for(const key of ["den","vypadek","test"]) if(query.has(key)) next.set(key,query.get(key));
    location.assign("/?"+next);
  } catch (error) {
    report(error);
  } finally {
    event.submitter.disabled = false;
  }
});
