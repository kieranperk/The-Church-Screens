/* Reads what staff type into the Google Sheet: set times, messages and promos.
   No page code in here, so it can be tested on its own. Times are minutes since midnight. */
(() => {
  const TABS = {
    Tonight:  ['Date', 'Doors', 'Support', 'Headline', 'Curfew'],
    Messages: ['Message', 'Show from', 'Show until'],
    Promos:   ['Title', 'Details', 'Start date', 'End date']
  };

  function parseCsv(text) {
    const rows = [[]]; let cell = '', quoted = false;
    const endCell = () => { rows[rows.length - 1].push(cell.trim()); cell = ''; };
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (quoted) { if (c !== '"') cell += c; else if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
      else if (c === '"') quoted = true;
      else if (c === ',') endCell();
      else if (c === '\n') { endCell(); rows.push([]); }
      else if (c !== '\r') cell += c;
    }
    endCell();
    return rows;
  }

  /* CSV -> [{ Title: '...', ... }], blank rows dropped. Throws if the headings aren't there. */
  function readTab(name, csv) {
    const [head, ...rows] = parseCsv(csv);
    const at = TABS[name].map(h => head.findIndex(x => x.toLowerCase() === h.toLowerCase()));
    const missing = TABS[name].filter((_, i) => at[i] < 0);
    if (missing.length) throw new Error(`the "${name}" tab is missing, or its headings have changed (can't find: ${missing.join(', ')})`);
    return rows.map(r => Object.fromEntries(TABS[name].map((h, i) => [h, r[at[i]] || '']))).filter(r => Object.values(r).some(Boolean));
  }

  const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  const iso = (y, m, d) => {
    const t = new Date(Date.UTC(y, m - 1, d));
    return t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? t.toISOString().slice(0, 10) : null;
  };

  /* "31/12", "31 Dec 2026", "Thu 31 December 6pm", "18:30"... -> { date, time }, either may be null.
     Returns null if any of it can't be understood. Day comes before month; with no year, the nearest one is used. */
  function parseWhen(text, today) {
    let s = text.toLowerCase().replace(/,/g, ' '), date = null, time = null, m;
    if ((m = /\b(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)\b/.exec(s))) {
      if (m[1] < 1 || m[1] > 12 || m[2] > 59) return null;
      time = (m[1] % 12 + (m[3] === 'pm' ? 12 : 0)) * 60 + Number(m[2] || 0);
    } else if ((m = /\b(\d{1,2}):(\d{2})(?::00)?\b/.exec(s))) {
      if (m[1] > 24 || m[2] > 59) return null;
      time = m[1] * 60 + Number(m[2]);
    } else if ((m = /\b(midnight|midday|noon)\b/.exec(s))) time = m[1] === 'midnight' ? 1440 : 720;
    if (m) s = s.replace(m[0], ' ');

    let y, mo, d;
    if ((m = /\b(\d{4})-(\d{1,2})-(\d{1,2})\b/.exec(s))) [, y, mo, d] = m.map(Number);
    else if ((m = /\b(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{4}|\d{2}))?\b/.exec(s))) { d = +m[1]; mo = +m[2]; y = m[3] && +m[3]; }
    else if ((m = /\b(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]{3,9})\.?(?:\s+(\d{4}))?(?=\s|$)/.exec(s))) {
      d = +m[1]; mo = MONTHS.indexOf(m[2].slice(0, 3)) + 1; y = m[3] && +m[3];
      if (!mo) return null;
    }
    if (m) {
      s = s.replace(m[0], ' ');
      if (y && y < 100) y += 2000;
      if (y) date = iso(y, mo, d);
      else {
        const thisYear = +today.slice(0, 4), gap = x => Math.abs(Date.parse(x) - Date.parse(today));
        date = [thisYear - 1, thisYear, thisYear + 1].map(v => iso(v, mo, d)).filter(Boolean).sort((a, b) => gap(a) - gap(b))[0] || null;
      }
      if (!date) return null;
    }
    s = s.replace(/\b(mon|tues?|wed(nes)?|thu(rs?)?|fri|sat(ur)?|sun)(day)?\b|\bat\b|\bfrom\b|\buntil\b/g, ' ').trim();
    return s || (date === null && time === null) ? null : { date, time };
  }

  /* Is now inside from..until? Blank = no limit; a date alone includes the whole day; a time alone means every day.
     Returns 'on', 'later', 'finished' or 'problem'. */
  function windowState(from, until, now) {
    const f = from ? parseWhen(from, now.date) : {}, u = until ? parseWhen(until, now.date) : {};
    if (!f || !u) return 'problem';
    const stamp = (date, min) => Date.parse(date) / 60000 + min, t = stamp(now.date, now.min);
    if (f.date && t < stamp(f.date, f.time || 0)) return 'later';
    if (u.date && t >= stamp(u.date, u.time == null ? 1440 : u.time)) return 'finished';
    const a = f.date || f.time == null ? null : f.time, b = u.date || u.time == null ? null : u.time;
    if (a != null && b != null && a > b) return now.min >= a || now.min < b ? 'on' : 'later';   // runs past midnight
    return (a != null && now.min < a) || (b != null && now.min >= b) ? 'later' : 'on';
  }

  /* A show time. Without am/pm, 1-11 means evening ("7:30" = 7:30pm), or early morning for a curfew before 6.
     Anything that isn't a time ("TBC") is shown as typed. */
  function showTime(text, isCurfew) {
    const plain = /^(\d{1,2})(?:[:.](\d{2}))?$/.exec(text);
    let min = null;
    if (plain && plain[1] < 24 && !(plain[2] > 59)) {
      const h = +plain[1];
      min = (h >= 1 && h <= 11 && !(isCurfew && h < 6) ? h + 12 : h) * 60 + Number(plain[2] || 0);
    } else {
      const w = parseWhen(text, '2000-01-01');
      if (w && !w.date) min = w.time;
    }
    if (min === null) return { text, min };
    const h = Math.floor(min / 60) % 24, mm = min % 60;
    return {
      text: h === 0 && !mm ? 'Midnight' : (h % 12 || 12) + (mm ? ':' + String(mm).padStart(2, '0') : '') + (h >= 12 ? 'pm' : 'am'),
      min: min < 360 ? min + 1440 : min   // small hours belong to the night before
    };
  }

  function setTimes(rows, today) {
    const row = rows.find(r => { const w = parseWhen(r.Date, today); return w && w.date === today; });
    if (!row) return [];
    return [['Doors', 'Doors'], ['Support', 'Support'], ['On stage', 'Headline'], ['Curfew', 'Curfew']]
      .filter(([, col]) => row[col]).map(([label, col]) => ({ label, ...showTime(row[col], col === 'Curfew') }));
  }

  /* The show day: normally just now, but after midnight it is still last night (with minutes past 1440)
     until the curfew typed for last night, if that is in the small hours. */
  function showNow(rows, now) {
    const yesterday = new Date(Date.parse(now.date) - 86400000).toISOString().slice(0, 10);
    const end = setTimes(rows, yesterday).find(t => t.label === 'Curfew');
    return end && end.min > now.min + 1440 ? { date: yesterday, min: now.min + 1440 } : now;
  }

  /* "On stage in 25 minutes", from 90 minutes before each time; "On stage now" once the headliner is due */
  function countdown(times, nowMin) {
    const next = times.find(t => t.label !== 'Curfew' && t.min != null && t.min > nowMin);
    if (next) {
      const n = next.min - nowMin;
      if (n > 90) return '';
      return { Doors: 'Doors open', Support: 'Support on', 'On stage': 'On stage' }[next.label] + ` in ${n} minute${n === 1 ? '' : 's'}`;
    }
    const main = times.find(t => t.label === 'On stage' && t.min != null), end = times.find(t => t.label === 'Curfew' && t.min != null);
    return main && nowMin < (end ? end.min : main.min + 90) ? 'On stage now' : '';
  }

  const api = { TABS, readTab, parseWhen, windowState, showTime, setTimes, showNow, countdown };
  if (typeof module !== 'undefined') module.exports = api; else window.StaffSheet = api;
})();
