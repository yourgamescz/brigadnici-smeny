"use strict";

const view = document.querySelector("#view");
const feedback = document.querySelector("#feedback");
const workerPreview = new URLSearchParams(location.search).get("pohled") === "brigadnik";
const pad = (value) => String(value).padStart(2, "0");
const year = 2027;
const monthLabels = ["Leden", "Únor", "Březen", "Duben", "Květen", "Červen", "Červenec", "Srpen", "Září", "Říjen", "Listopad", "Prosinec"];
const pragueDateTime = new Intl.DateTimeFormat("sv-SE",{
  timeZone:"Europe/Prague",year:"numeric",month:"2-digit",day:"2-digit",
  hour:"2-digit",minute:"2-digit",hourCycle:"h23"
});
function pragueTime() {
  const [day,time] = pragueDateTime.format(new Date()).split(" ");
  return {day,time};
}
const today=pragueTime().day;
let selectedDay=today.startsWith(year+"-")?today:`${year}-01-01`;
let month=selectedDay.slice(0,7);
const query = new URLSearchParams(location.search);
if (/^2027-(0[1-9]|1[0-2])-\d{2}$/.test(query.get("den")) && Number.isFinite(Date.parse(query.get("den"))) && new Date(query.get("den")).toISOString().startsWith(query.get("den"))) {
  selectedDay = query.get("den");
  month = selectedDay.slice(0,7);
}
let busy = false, dirty = false, saving = false, remoteChange = false;
const syncLabel = document.querySelector("#sync");
let state;
let availabilityReceipt;

const escapeText = (value) => String(value ?? "").replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const clock = (minutes) => `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
const hours = (minutes) => new Intl.NumberFormat("cs-CZ", { maximumFractionDigits: 2 }).format(minutes / 60) + " h";
const dateLabel = (day) => new Date(day + "T12:00:00").toLocaleDateString("cs-CZ", {
  weekday: "long", day: "numeric", month: "long",
});
const range = (item) => `${clock(item.start)}–${clock(item.end)}`;
const total = (list) => hours(list.reduce((sum, item) => sum + item.end - item.start, 0));
const monthLabel = (value) => new Date(value + "-01T12:00:00").toLocaleDateString("cs-CZ", {
  month: "long", year: "numeric",
});

let reportOpen=false;
const locked=(value=month)=>Boolean(state?.closed?.[value.slice(0,7)]);
function monthNavigation() {
  const buttons = monthLabels.map((label, index) => {
    const value = `${year}-${pad(index + 1)}`;
    const active = value === month;
    return `<button type="button" data-month="${value}" aria-label="${escapeText(monthLabel(value))}" aria-pressed="${active}"${active ? ' aria-current="date"' : ""}>${locked(value)?"🔒 ":""}${label}</button>`;
  }).join("");
  return `<nav class="month-nav" aria-label="Měsíce roku ${year}">${buttons}</nav>`;
}

function message(text, error = false) {
  feedback.textContent = text;
  feedback.hidden = !text;
  feedback.classList.toggle("error", error);
}

const button = (action,id,text) => `<button type="button" data-action="${action}" data-id="${id}">${text}</button>`;
const stamp = item => `${range(item)} · ${hours(item.end-item.start)}`;
const onDay = day => item => item.day === day;
const compare = (a,b) => a.day.localeCompare(b.day) || a.start-b.start;
const weekdays=["Pondělí","Úterý","Středa","Čtvrtek","Pátek","Sobota","Neděle"];
const duties={packing:"Balení",returns:"Vratky",labels:"Štítky"};
const dutyLabel=s=>duties[s.duty]||duties.packing;
function dutyField(duty="packing") {
  return `<label>Činnost<select name="duty">${Object.entries(duties).map(([key,label])=>`<option value="${key}" ${key===duty?"selected":""}>${label}</option>`).join("")}</select></label>`;
}
function timeForm(action,label,item) {
  const v = item?.actual || item || {start:480,end:780};
  return `<form class="inline" data-action="${action}" data-id="${item?.id||""}" data-date="${item?.day||""}">
    <label>${action==="actual"?"Příchod":"Od"}<input type="time" name="start" value="${clock(v.start)}" required></label>
    <label>${action==="actual"?"Odchod":"Do"}<input type="time" name="end" value="${clock(v.end)}" required></label>
    ${action==="shift"&&!workerPreview?dutyField():""}
    ${action==="actual"&&!workerPreview&&item?.reported?'<label>Důvod opravy<input name="reason" maxlength="250"></label>':""}
    <button class="primary">${label}</button></form>`;
}
