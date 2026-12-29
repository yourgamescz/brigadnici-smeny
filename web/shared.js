"use strict";

const view = document.querySelector("#view");
const feedback = document.querySelector("#feedback");
const syncLabel = document.querySelector("#sync");
const query = new URLSearchParams(location.search);
const workerView = query.get("pohled") === "brigadnik";

// Each role has its own tabs. "cas" is the second step of adding shifts and "profil" opens from the account menu, so they have no button.
const tabs = workerView
  ? {smeny:["Moje směny","home"], pridat:["Přidat směny","add"], hodiny:["Hodiny","clock"]}
  : {prehled:["Přehled","tasks"], kalendar:["Kalendář","calendar"], hodiny:["Hodiny","clock"], lide:["Lidé","people"]};
function tabFrom(search) {
  const params = new URLSearchParams(search), part = params.get("cast");
  if (Object.hasOwn(tabs,part) || part === "profil" || workerView && part === "cas") return part;
  // The e-mail about a cancellation leads to one shift, which is in the calendar.
  return !workerView && params.has("vypadek") ? "kalendar" : Object.keys(tabs)[0];
}
let tab = tabFrom(location.search);
// Somebody who only looks has the calendar of the managers without anything to change.
const onlyLooks = () => state?.role === "viewer";
const groupNames = {girls:"Holka", boys:"Kluk"};
const roleNames = {worker:"Brigádník", viewer:"Manažer", manager:"Vedoucí"};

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
const isDay = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString().startsWith(value);
let selectedDay = isDay(query.get("den")) ? query.get("den") : pragueTime().day;
let month = selectedDay.slice(0,7);
const shownYear = () => month.slice(0,4);
const monthTitle = (value = month) => monthLabels[Number(value.slice(5,7))-1]+" "+value.slice(0,4);
// The server says which days can be planned.
function keepDayInPlan() {
  const {firstDay,lastDay} = state;
  if (selectedDay < firstDay) selectedDay = firstDay;
  else if (selectedDay > lastDay) selectedDay = lastDay;
  else return;
  month = selectedDay.slice(0,7);
}
let busy = false, dirty = false, saving = false, asking = false, remoteChange = false;
let state;

const escapeText = (value) => String(value ?? "").replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const clock = (minutes) => `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
const hours = (minutes) => new Intl.NumberFormat("cs-CZ", { maximumFractionDigits: 2 }).format(minutes / 60) + " h";
const dateLabel = (day) => new Date(day + "T12:00:00").toLocaleDateString("cs-CZ", {
  weekday: "long", day: "numeric", month: "long",
});
const shortDate = day => Number(day.slice(8))+". "+Number(day.slice(5,7))+".";
const weekday = day => ["ne","po","út","st","čt","pá","so"][new Date(day+"T12:00:00").getDay()];
function addDays(day,count) {
  const date = new Date(day+"T12:00:00Z");
  date.setUTCDate(date.getUTCDate()+count);
  return date.toISOString().slice(0,10);
}
const range = (item) => `${clock(item.start)}–${clock(item.end)}`;
const lasts = item => hours(item.end-item.start);
const stamp = item => `${range(item)} · ${lasts(item)}`;
const plural = (n,one,few,many) => n+" "+(n===1?one:n>=2&&n<=4?few:many);
const shortageText = (girls,boys) => [
  girls>0?plural(girls,"holka","holky","holek"):"",
  boys>0?plural(boys,"kluk","kluci","kluků"):""
].filter(Boolean).join(", ");
const minutesOf = (list) => list.reduce((sum, item) => sum + item.end - item.start, 0);
const total = (list) => hours(minutesOf(list));
// Hours written by the manager outside of shifts, always approved. For a month or a year.
const extrasIn = (period,worker) => (state.extras||[]).filter(e=>e.day.startsWith(period+"-") && (!worker||e.worker===worker))
  .sort((a,b)=>a.day.localeCompare(b.day));
const extraMinutes = (period,worker) => extrasIn(period,worker).reduce((sum,e)=>sum+e.minutes,0);
const onDay = day => item => item.day === day;
const compare = (a,b) => a.day.localeCompare(b.day) || a.start-b.start;
const locked = (value=month) => Boolean(state?.closed?.[value.slice(0,7)]);
function shiftOver(shift,now=pragueTime()) {
  return shift.day<now.day || (shift.day===now.day && clock(shift.end)<=now.time);
}
function shiftStarted(shift,now=pragueTime()) {
  return shift.day<now.day || (shift.day===now.day && clock(shift.start)<=now.time);
}
function monthsBetween(first,last) {
  const months = [];
  for(let [year,number]=first.split("-").map(Number); year+"-"+pad(number)<=last.slice(0,7); number===12?(year++,number=1):number++) months.push(year+"-"+pad(number));
  return months;
}

// Days of one month and how many empty places come before the first one.
function monthDays(value) {
  const [year,number] = value.split("-").map(Number);
  return {offset:(new Date(year,number-1,1).getDay()+6)%7,
    days:Array.from({length:new Date(year,number,0).getDate()},(_,index)=>value+"-"+pad(index+1))};
}
const dayNames = ["Po","Út","St","Čt","Pá","So","Ne"].map(name=>`<span>${name}</span>`).join("");

// Czech public holidays under Act No. 245/2000 Coll.
const fixedHolidays = new Set(["01-01","05-01","05-08","07-05","07-06","09-28","10-28","11-17","12-24","12-25","12-26"]);
function easterSunday(year) {
  // Gregorian computus (Meeus/Jones/Butcher).
  const moonCycle = year % 19;
  const century = Math.floor(year / 100), yearInCentury = year % 100;
  const leapCenturies = Math.floor(century / 4);
  const moonCorrection = Math.floor((century - Math.floor((century + 8) / 25) + 1) / 3);
  const moon = (19 * moonCycle + century - leapCenturies - moonCorrection + 15) % 30;
  const weekday = (32 + 2 * (century % 4) + 2 * Math.floor(yearInCentury / 4) - moon - yearInCentury % 4) % 7;
  const correction = Math.floor((moonCycle + 11 * moon + 22 * weekday) / 451);
  const date = moon + weekday - 7 * correction + 114;
  return Date.UTC(year, Math.floor(date / 31) - 1, date % 31 + 1);
}
function dayOffLabel(day) {
  if(fixedHolidays.has(day.slice(5))) return "Svátek";
  const date = new Date(day);
  const weekday = date.getUTCDay();
  if(weekday===0 || weekday===6) return "Víkend";
  if(day.slice(5,7)==="03" || day.slice(5,7)==="04") {
    const fromEaster = (date.getTime()-easterSunday(date.getUTCFullYear()))/86400000;
    if(fromEaster===-2) return "Velký pátek";
    if(fromEaster===1) return "Velikonoční pondělí";
  }
  return "";
}
const dayOffLegend = '<span><b class="day-off" aria-hidden="true">7</b>Víkend nebo svátek</span>';
function dayOffNote(day) {
  const label = dayOffLabel(day);
  return label?`<p class="day-off">${label}</p>`:"";
}

const weekdays=["Pondělí","Úterý","Středa","Čtvrtek","Pátek","Sobota","Neděle"];
const duties={packing:"Balení",labels:"Štítky",returns:"Vratky"};
const dutyOf=item=>duties[item.duty]?item.duty:"packing";
// Line icons on a 24 by 24 grid. Duties have theirs under their own key.
const iconPaths={
  packing:"M4 8.5 12 4l8 4.5v7.5L12 20.5 4 16zM4 8.5l8 4.5 8-4.5M12 13v7.5",
  returns:"M8.5 5.5 4 10l4.5 4.5M4.5 10H15a4.5 4.5 0 0 1 0 9h-4",
  labels:"M4 4.5h7.5L20 13l-7 7-8.5-8.5zM8.2 8.7v.01",
  home:"M4 11.5 12 4l8 7.5V20h-5.5v-5h-5v5H4z",
  tasks:"m3.5 6.5 1.8 1.8 3.2-3.3M3.5 14l1.8 1.8 3.2-3.3M12.5 7h8M12.5 14.5h8M3.5 20.5h17",
  calendar:"M4 6.5h16V20H4zM4 10.5h16M8 3.5v3M16 3.5v3",
  add:"M4 6.5h16V20H4zM4 10.5h16M8 3.5v3M16 3.5v3M12 12.7v5M9.5 15.2h5",
  clock:"M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17M12 7.5V12l3 2",
  check:"m5 12.5 4.5 4.5L19 7.5",
  cross:"m6.5 6.5 11 11M17.5 6.5l-11 11",
  waiting:"M7 4h10M7 20h10M8 4c0 4 3 5.5 4 8-1 2.5-4 4-4 8M16 4c0 4-3 5.5-4 8 1 2.5 4 4 4 8",
  alert:"M12 4.5 3 19.5h18zM12 10.5v4M12 17v.01",
  pencil:"m4.5 19.5 1-4.5L16 4.5 19.5 8 9 18.5zM13.5 7l3.5 3.5",
  people:"M9 11.5A3.5 3.5 0 1 0 9 4.5a3.5 3.5 0 0 0 0 7M3 19.5c0-3.3 2.7-5.5 6-5.5s6 2.2 6 5.5M16 4.8a3.5 3.5 0 0 1 0 6.5M17.5 14.3c2.1.7 3.5 2.6 3.5 5.2",
  person:"M12 11.5a3.7 3.7 0 1 0 0-7.4 3.7 3.7 0 0 0 0 7.4M5 20c0-3.5 3-5.8 7-5.8s7 2.3 7 5.8",
  plus:"M12 5v14M5 12h14",
  remove:"M5 7h14M9.5 7V4.5h5V7M7 7l1 12.5h8L17 7",
  send:"M20.5 3.5 3.5 10l7 3.5 3.5 7zM10.5 13.5l10-10",
  lock:"M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3",
  link:"M10 14a4 4 0 0 0 5.7 0l3-3A4 4 0 0 0 13 5.3l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3A4 4 0 0 0 11 18.7l1-1",
  history:"M4 5v4.5h4.5M4.6 9.5A8 8 0 1 1 4 13M12 8.5V13l3 1.7",
  mail:"M3.5 6h17v12.5h-17zM4 6.5l8 6.5 8-6.5",
  download:"M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19.5h14",
  left:"m15 5-7 7 7 7", right:"m9 5 7 7-7 7"
};
// Icons of duties have the colour of their duty.
const icon=name=>`<svg class="icon${duties[name]?" "+name:""}" viewBox="0 0 24 24" aria-hidden="true"><path d="${iconPaths[name]}"/></svg>`;
// Words which stay together on one line.
const unbroken=text=>`<span class="unbroken">${text}</span>`;
const dutyTag=duty=>unbroken(icon(dutyOf({duty}))+duties[dutyOf({duty})]);
// People with the same duty stay together, in the same order everywhere.
const dutyRank=duty=>Object.keys(duties).indexOf(duty);
// Only the icon, it stands before a name. A reader and a mouse get the word.
const dutyIcon=duty=>`<span class="duty" role="img" aria-label="${duties[duty]}" title="${duties[duty]}">${icon(duty)}</span>`;
// How many people do what, from a list of duties of each of them. It explains the icons at their names as well.
const dutyCounts=lists=>Object.keys(duties).map(duty=>[duty,lists.filter(done=>done.includes(duty)).length])
  .filter(([,size])=>size).map(([duty,size])=>`<span>${dutyTag(duty)} ${size}</span>`).join("");

/* Building blocks shared by both views */

const button = (action,id,text,style="") => `<button type="button" ${style?`class="${style}"`:""} data-action="${action}" data-id="${id}">${text}</button>`;
const count = value => `<span class="count">${value}</span>`;
const todo = value => `<span class="todo">${value}</span>`;
const dateTile = day => `<span class="date">${weekday(day)}<b>${shortDate(day)}</b></span>`;
const status = (tone,sign,label) => `<span class="status ${tone}">${icon(sign)}${label}</span>`;

// Slanted cells, the common sign of the app. Each group has its size and colour.
const cells = groups => `<span class="meter" aria-hidden="true">${groups.map(([size,tone])=>`<i class="${tone}"></i>`.repeat(Math.max(0,size))).join("")}</span>`;
// One cell for each place in the plan, extra people have their own colour.
const places = (taken,plan) => cells([[Math.min(taken,plan),"on"],[plan-taken,"free"],[taken-plan,"over"]]);
// Parts of any other whole. A started cell counts, but only the whole fills the last one.
function share(whole,parts) {
  const size=24;
  let sum=0, used=0;
  return cells([...parts.map(([amount,tone])=>{
    sum+=amount;
    const end=sum<=0?0:sum<whole?Math.min(size-1,Math.ceil(size*sum/whole)):size;
    const added=end-used;
    used=end;
    return [added,tone];
  }),[size-used,"free"]]);
}
// Approved hours are a part of the worked ones and those are a part of the plan. The bar shows them in this order.
function hoursSummary({planned,worked,waiting,approved}) {
  const cell=(label,minutes,tone)=>`<div><i class="key ${tone}"></i>${label}<strong>${hours(minutes)}</strong></div>`;
  return `<div class="hours">${cell("Plánováno",planned,"free")}${cell("Odpracováno",worked,workerView?"wait":"both")}
    ${workerView?"":cell("Ke schválení",waiting,"wait")}${cell("Schváleno",approved,"on")}</div>
    ${share(Math.max(planned,waiting+approved),[[approved,"on"],[waiting,"wait"]])}`;
}

// What is open stays open when the page is drawn again.
const opened = new Map();
const keep = (key,open=false) => `data-keep="${escapeText(key)}" ${opened.get(key)??open?"open":""}`;
const fold = (key,sign,label,body,open=false) => `<details class="fold" ${keep(key,open)}><summary>${icon(sign)}${label}</summary><div class="fold-body">${body}</div></details>`;

// One record on one line. Its details and actions open below it.
function line({id,day,title,text="",side="",body="",open=false,style=""}) {
  const main = `${day?dateTile(day):""}<span class="line-text"><strong>${title}</strong>${text?`<small>${text}</small>`:""}</span>${side}`;
  return body ? `<details class="line ${style}" ${keep(id,open)}><summary>${main}</summary><div class="line-body">${body}</div></details>`
    : `<div class="line ${style}"><div class="line-main">${main}</div></div>`;
}
// A long list shows its beginning, the rest opens below.
const shorter = (key,lines,limit=5) => lines.length<=limit+1 ? lines.join("")
  : lines.slice(0,limit).join("")+`<details class="more" ${keep(key)}><summary>Zobrazit další (${lines.length-limit})</summary>${lines.slice(limit).join("")}</details>`;
// "waiting" says that the lines wait for the person who looks at them.
const section = (title,lines,{key="",style="",id="",waiting=false}={}) => lines.length
  ? `<section class="panel ${style}" ${id?`id="${id}"`:""}><h2>${title}${(waiting?todo:count)(lines.length)}</h2>${key?shorter(key,lines):lines.join("")}</section>` : "";
// Two columns on a wide screen, only one when the other has nothing to show.
function duo(left,right,style="") {
  const columns = [left,right].map(parts=>parts.join("")).filter(Boolean);
  return `<div class="duo ${columns.length>1?style:"single"}">${columns.map(part=>`<div>${part}</div>`).join("")}</div>`;
}

/* Můj profil */

// E-mails which can be turned off, the server has the same list in optionalNotices.
const noticeTexts = workerView ? {
  confirmation:["Potvrzené směny","Vedoucí ti potvrdí směnu nebo náhradu."],
  decision:["Rozhodnutí o zrušení směny","Vedoucí schválí, nebo zamítne tvoji žádost o zrušení."],
  offers:["Volné směny","Někdo zrušil směnu nebo vedoucí přidal novou a hledá se na ni člověk."],
  month:["Nový měsíc k zadání","Prvního v měsíci ti připomeneme, že si můžeš zadat směny na další měsíc."]
} : {
  availability:["Žádosti o směny","Brigádník napíše, kdy může přijít."],
  offer:["Zájem o volnou směnu","Brigádník se přihlásí na směnu, která je volná."],
  absence:["Žádosti o zrušení směny","Brigádník nemůže přijít, třeba i na poslední chvíli."],
  registration:["Nové registrace","Někdo se zaregistruje a čeká na schválení."]
};
function profilePage() {
  // The name and the address come with the account in the top bar.
  const {name,email} = window.account||{};
  const notice = ([key,[title,text]]) => `<label class="switch"><span class="line-text"><strong>${title}</strong><small>${text}</small></span>
    <input type="checkbox" role="switch" data-notice="${key}" ${state.muted?.includes(key)?"":"checked"}></label>`;
  return `<h1>Můj profil</h1>
    <section class="panel"><h2>${escapeText(name||email)}</h2><p>${name?escapeText(email)+" · ":""}${roleNames[state.role]}</p></section>
    <section class="panel"><h2>Které e-maily mi mají chodit</h2>${Object.entries(noticeTexts).map(notice).join("")}
      <p class="hint">Co vypneš, uvidíš dál v záložce ${workerView?"Moje směny":"Přehled"}. Vždycky ti přijde přihlašovací kód${workerView?" a zpráva, že ti vedoucí směnu zapsal, změnil nebo zrušil":""}.</p></section>`;
}

// The same choice is written in register.html.
const groupChoice = () => `<fieldset class="choice"><legend>Jsem</legend>${Object.entries(groupNames)
  .map(([group,label])=>`<label><input type="radio" name="group" value="${group}" required>${label}</label>`).join("")}</fieldset>`;
const emptyState = (title,text,action="") => `<section class="panel empty-state"><img src="/gorila.webp" alt="" width="96" height="96"><h2>${title}</h2><p>${text}</p>${action}</section>`;

// The first tab shows what waits for the person, "offered" are the free shifts a worker can ask for.
function tabBar(active,badge,explained,offered=0) {
  return `<nav class="tabs" aria-label="Části aplikace">${Object.entries(tabs).map(([key,[label,sign]],index)=>
    `<button type="button" data-tab="${key}" ${key===active?'aria-current="page"':""}>${icon(sign)}${label}${!index&&badge?`<b class="todo" title="${explained}">${badge}</b>`:""}${key==="pridat"&&offered?`<b class="todo offered" title="Volné směny">${offered}</b>`:""}</button>`).join("")}</nav>`;
}
// Arrows for the neighbours, the name itself for any other month. The name says which month it changes.
function monthSwitch(months,shown,name) {
  const all = [...new Set([...months,shown])].sort();
  const arrow = (target,label,sign) => `<button type="button" data-${name}="${target||""}" aria-label="${label}" ${target?"":"disabled"}>${icon(sign)}</button>`;
  return `<div class="month-switch">${arrow(all.filter(value=>value<shown).at(-1),"Předchozí měsíc","left")}
    <label>${locked(shown)?icon("lock"):""}<select data-${name} aria-label="Měsíc">${all.map(value=>`<option value="${value}" ${value===shown?"selected":""}>${monthTitle(value)}</option>`).join("")}</select></label>
    ${arrow(all.find(value=>value>shown),"Další měsíc","right")}</div>`;
}
function dutyField(duty="packing",label="Činnost") {
  return `<label>${label}<select name="duty">${dutyOptions(duty)}</select></label>`;
}
const dutyOptions = duty => Object.entries(duties).map(([key,label])=>`<option value="${key}" ${key===duty?"selected":""}>${label}</option>`).join("");
function timeForm(action,label,item) {
  const v = item?.actual || item || {start:480,end:780};
  const withDuty = action==="shift"&&!workerView;
  return `<form class="fields ${withDuty?"three":""}" data-action="${action}" data-id="${item?.id||""}" data-date="${item?.day||""}">
    <label>${action==="actual"?"Příchod":"Od"}<input type="time" name="start" value="${clock(v.start)}" required></label>
    <label>${action==="actual"?"Odchod":"Do"}<input type="time" name="end" value="${clock(v.end)}" required></label>
    ${withDuty?dutyField():""}
    ${action==="actual"&&!workerView&&item?.reported?'<label class="whole">Důvod opravy<input name="reason" maxlength="250"></label>':""}
    <button class="primary">${label}</button></form>`;
}

let messageTimer;
function message(text, error = false) {
  clearTimeout(messageTimer);
  feedback.textContent = text;
  feedback.hidden = !text;
  feedback.classList.toggle("error", error);
  // An error waits until something else happens, everything else can also be seen on the page.
  if (text && !error) messageTimer = setTimeout(message, 8000, "");
}

// Unlike confirm(), the buttons say what they do. The page is not refreshed while it waits.
async function ask(title,text,yes,danger=false) {
  const dialog = document.querySelector("#ask");
  if(!dialog.showModal) return confirm(title+"\n"+text);
  const [back,go] = dialog.querySelectorAll("button");
  dialog.querySelector("h2").textContent = title;
  dialog.querySelector("p").textContent = text;
  go.textContent = yes;
  go.className = danger ? "danger" : "primary";
  back.autofocus = danger;
  go.autofocus = !danger;
  asking = true;
  dialog.showModal();
  const agreed = await new Promise(resolve => {
    dialog.querySelector("form").onsubmit = event => {
      event.preventDefault();
      dialog.close();
      resolve(event.submitter?.value === "yes");
    };
    // Escape only closes it. The browser reports that later, when another question may already be open.
    dialog.onclose = () => dialog.open || resolve(false);
  });
  asking = false;
  return agreed;
}
