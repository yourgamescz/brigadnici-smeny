"use strict";

const requestForm = document.querySelector("#request-code");
const verifyForm = document.querySelector("#verify-code");
const feedback = document.querySelector("#feedback");
if(new URLSearchParams(location.search).get("test")==="1") {
  document.querySelector("h1").textContent="Zkouška registrace";
  document.querySelector(".panel p").textContent="Zadej svůj e-mail vedoucího. Po ověření si vyzkoušíš obě role bez přidání brigádníka.";
}
let challenge = "";

function message(text, error = false) {
  feedback.textContent = text;
  feedback.hidden = false;
  feedback.classList.toggle("error", error);
}

async function submit(path, data) {
  const response = await fetch(path, {
    method: "POST",
    signal: AbortSignal.timeout(12000),
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error);
  return payload;
}

requestForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  event.submitter.disabled = true;
  try {
    const email = requestForm.elements.email.value;
    ({ challenge } = await submit("/api/trial/code", { email }));
    verifyForm.hidden = false;
    verifyForm.elements.code.focus();
    message("Kód byl odeslán. Platí 10 minut.");
  } catch (error) {
    message(error.name==="TimeoutError"?"Server včas neodpověděl. Zkus to znovu.":error.message, true);
  } finally {
    event.submitter.disabled = false;
  }
});

verifyForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  event.submitter.disabled = true;
  try {
    await submit("/api/trial/verify", { challenge, code: verifyForm.elements.code.value });
    const params=new URLSearchParams(location.search);
    const next=new URLSearchParams({pohled:params.get("pohled")==="brigadnik"?"brigadnik":"vedouci"});
    for(const key of ["den","vypadek","test"]) if(params.has(key)) next.set(key,params.get(key));
    location.assign("/?"+next);
  } catch (error) {
    message(error.name==="TimeoutError"?"Server včas neodpověděl. Zkus to znovu.":error.message, true);
  } finally {
    event.submitter.disabled = false;
  }
});
