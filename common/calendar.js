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
const publicHoliday = {kind:"holiday", label:"Svátek"};
const weekendDay = {kind:"weekend", label:"Víkend"};
const goodFriday = {kind:"holiday", label:"Velký pátek"};
const easterMonday = {kind:"holiday", label:"Velikonoční pondělí"};

function calendarDay(day) {
  if(fixedHolidays.has(day.slice(5))) return publicHoliday;
  const date = new Date(day);
  const weekday = date.getUTCDay();
  if(weekday===0 || weekday===6) return weekendDay;
  if(day.slice(5,7)==="03" || day.slice(5,7)==="04") {
    const fromEaster = (date.getTime()-easterSunday(date.getUTCFullYear()))/86400000;
    if(fromEaster===-2) return goodFriday;
    if(fromEaster===1) return easterMonday;
  }
  return null;
}
// Closures on working days and openings on days off are explicit exceptions.
function dayIsClosed(capacity, day) {
  return Boolean(capacity?.closedDays?.[day] || (!capacity?.openedDays?.[day] && calendarDay(day)));
}
