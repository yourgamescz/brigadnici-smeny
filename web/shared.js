"use strict";

const view = document.querySelector("#view");
const feedback = document.querySelector("#feedback");
const workerView = new URLSearchParams(location.search).get("pohled") === "brigadnik";
const pad = (value) => String(value).padStart(2, "0");
const monthLabels = ["Leden", "Únor", "Březen", "Duben", "Květen", "Červen", "Červenec", "Srpen", "Září", "Říjen", "Listopad", "Prosinec"];
const pragueDateTime = new Intl.DateTimeFormat("sv-SE",{
  timeZone:"Europe/Prague",year:"numeric",month:"2-digit",day:"2-digit",
  hour:"2-digit",minute:"2-digit",hourCycle:"h23"
});
function pragueTime() {
  const [day,time] = pragueDateTime.format(new Date()).split(" ");
  return {day,time};
}
const query = new URLSearchParams(location.search);
const isDay = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString().startsWith(value);
let selectedDay = isDay(query.get("den")) ? query.get("den") : pragueTime().day;
let month = selectedDay.slice(0,7);
const shownYear = () => month.slice(0,4);
const monthTitle = () => monthLabels[Number(month.slice(-2))-1]+" "+shownYear();
// The server says which days can be planned.
function keepDayInPlan() {
  const {firstDay,lastDay} = state;
  if (selectedDay < firstDay) selectedDay = firstDay;
  else if (selectedDay > lastDay) selectedDay = lastDay;
  else return;
  month = selectedDay.slice(0,7);
}
let busy = false, dirty = false, saving = false, remoteChange = false;
const syncLabel = document.querySelector("#sync");
let state;

const escapeText = (value) => String(value ?? "").replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const clock = (minutes) => `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
const hours = (minutes) => new Intl.NumberFormat("cs-CZ", { maximumFractionDigits: 2 }).format(minutes / 60) + " h";
const dateLabel = (day) => new Date(day + "T12:00:00").toLocaleDateString("cs-CZ", {
  weekday: "long", day: "numeric", month: "long",
});
const range = (item) => `${clock(item.start)}–${clock(item.end)}`;
const plural = (n,one,few,many) => n+" "+(n===1?one:n>=2&&n<=4?few:many);
const total = (list) => hours(list.reduce((sum, item) => sum + item.end - item.start, 0));
const monthLabel = (value) => new Date(value + "-01T12:00:00").toLocaleDateString("cs-CZ", {
  month: "long", year: "numeric",
});

let reportOpen=false;
const locked=(value=month)=>Boolean(state?.closed?.[value.slice(0,7)]);
function monthNavigation() {
  const buttons = monthLabels.map((label, index) => {
    const value = `${shownYear()}-${pad(index + 1)}`;
    const active = value === month;
    return `<button type="button" data-month="${value}" aria-label="${escapeText(monthLabel(value))}" aria-pressed="${active}"${active ? ' aria-current="date"' : ""}>${locked(value)?"🔒 ":""}${label}</button>`;
  }).join("");
  const first = parseInt(state.firstDay), count = parseInt(state.lastDay) - first + 1;
  const years = count > 1 ? Array.from({length:count}, (_, index) => {
    const value = String(first + index);
    // Going forward opens January, going back opens December.
    return `<button type="button" data-month="${value}-${value < shownYear() ? "12" : "01"}" aria-pressed="${value === shownYear()}">${value}</button>`;
  }).join("") : "";
  return `${years ? `<nav class="month-nav year-nav" aria-label="Rok">${years}</nav>` : ""}
    <nav class="month-nav" aria-label="Měsíce roku ${shownYear()}">${buttons}</nav>`;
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
function shiftOver(shift,now=pragueTime()) {
  return shift.day<now.day || (shift.day===now.day && clock(shift.end)<=now.time);
}
function shiftStarted(shift,now=pragueTime()) {
  return shift.day<now.day || (shift.day===now.day && clock(shift.start)<=now.time);
}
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
    ${action==="shift"&&!workerView?dutyField():""}
    ${action==="actual"&&!workerView&&item?.reported?'<label>Důvod opravy<input name="reason" maxlength="250"></label>':""}
    <button class="primary">${label}</button></form>`;
}
