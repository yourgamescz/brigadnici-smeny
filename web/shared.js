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
    return `<button type="button" data-month="${value}" aria-label="${escapeText(monthLabel(value))}" aria-pressed="${active}"${active ? ' aria-current="date"' : ""}>${locked(value)?icon("lock"):""}${label}</button>`;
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
// Line icons on a 24 by 24 grid. Duties have theirs under their own key.
const iconPaths={
  packing:"M4 8.5 12 4l8 4.5v7.5L12 20.5 4 16zM4 8.5l8 4.5 8-4.5M12 13v7.5",
  returns:"M8.5 5.5 4 10l4.5 4.5M4.5 10H15a4.5 4.5 0 0 1 0 9h-4",
  labels:"M4 4.5h7.5L20 13l-7 7-8.5-8.5zM8.2 8.7v.01",
  home:"M4 11.5 12 4l8 7.5V20h-5.5v-5h-5v5H4z",
  add:"M4 6.5h16V20H4zM4 10.5h16M8 3.5v3M16 3.5v3M12 12.7v5M9.5 15.2h5",
  clock:"M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17M12 7.5V12l3 2",
  check:"m5 12.5 4.5 4.5L19 7.5",
  cross:"m6.5 6.5 11 11M17.5 6.5l-11 11",
  waiting:"M7 4h10M7 20h10M8 4c0 4 3 5.5 4 8-1 2.5-4 4-4 8M16 4c0 4-3 5.5-4 8 1 2.5 4 4 4 8",
  alert:"M12 4.5 3 19.5h18zM12 10.5v4M12 17v.01",
  pencil:"m4.5 19.5 1-4.5L16 4.5 19.5 8 9 18.5zM13.5 7l3.5 3.5",
  people:"M9 11.5A3.5 3.5 0 1 0 9 4.5a3.5 3.5 0 0 0 0 7M3 19.5c0-3.300 2.7-5.5 6-5.5s6 2.2 6 5.5M16 4.800a3.5 3.5 0 0 1 0 6.5M17.5 14.300c2.100.7 3.5 2.600 3.5 5.2",
  plus:"M12 5v14M5 12h14",
  remove:"M5 7h14M9.5 7V4.5h5V7M7 7l1 12.5h8L17 7",
  send:"M20.5 3.5 3.5 10l7 3.5 3.5 7zM10.5 13.5l10-10",
  lock:"M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3",
  download:"M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19.5h14",
  left:"m15 5-7 7 7 7", right:"m9 5 7 7-7 7"
};
const icon=name=>`<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="${iconPaths[name]}"/></svg>`;
const dutyTag=duty=>icon(duties[duty]?duty:"packing")+(duties[duty]||duties.packing);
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
