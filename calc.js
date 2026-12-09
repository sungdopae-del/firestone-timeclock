/* Firestone Time Clock — time math shared by the admin page and tests.
 * All display/grouping uses Pacific time (America/Los_Angeles).
 * Hours and flags here are ESTIMATES to help review. The accountant
 * makes the final overtime / meal-premium calculation.
 */
(function (root) {
  const TZ = 'America/Los_Angeles';
  const H = 3600 * 1000;

  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
  });
  function parts(d) {
    const o = {};
    for (const p of dtf.formatToParts(new Date(d))) o[p.type] = p.value;
    return o;
  }
  function laDate(d) { const p = parts(d); return `${p.year}-${p.month}-${p.day}`; }
  function laTime(d) { const p = parts(d); return `${p.hour}:${p.minute}`; }
  function laTime12(d) {
    return new Date(d).toLocaleTimeString('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit' });
  }
  // Pacific wall-clock "YYYY-MM-DD" + "HH:MM" -> Date (UTC instant)
  function laToDate(dateStr, timeStr) {
    const [y, m, d] = dateStr.split('-').map(Number);
    const [hh, mm] = timeStr.split(':').map(Number);
    let guess = Date.UTC(y, m - 1, d, hh, mm);
    for (let i = 0; i < 3; i++) {
      const p = parts(guess);
      const shown = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute);
      const want = Date.UTC(y, m - 1, d, hh, mm);
      guess += want - shown;
    }
    return new Date(guess);
  }
  function addDays(dateStr, n) {
    const [y, m, d] = dateStr.split('-').map(Number);
    const t = new Date(Date.UTC(y, m - 1, d + n));
    return t.toISOString().slice(0, 10);
  }
  function weekStart(dateStr) { // Sunday
    const [y, m, d] = dateStr.split('-').map(Number);
    const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    return addDays(dateStr, -dow);
  }

  /* Build shifts from one employee's counted punches (voided removed).
   * Returns { shifts:[{start,end,meals:[{start,end}],flags:[]}], orphanFlags:[] } */
  function buildShifts(punches) {
    const ps = punches.filter(p => !p.voided)
      .slice().sort((a, b) => new Date(a.punched_at) - new Date(b.punched_at));
    const shifts = [];
    const orphanFlags = [];
    let cur = null, meal = null;
    for (const p of ps) {
      const t = new Date(p.punched_at);
      if (p.kind === 'in') {
        if (cur) { cur.flags.push('Missing clock-out'); if (meal) cur.flags.push('Meal not ended'); shifts.push(cur); }
        cur = { start: t, end: null, meals: [], flags: [] }; meal = null;
      } else if (p.kind === 'meal_start') {
        if (!cur) { orphanFlags.push(`Meal start with no clock-in (${laDate(t)} ${laTime(t)})`); continue; }
        if (meal) cur.flags.push('Meal started twice');
        meal = { start: t, end: null };
      } else if (p.kind === 'meal_end') {
        if (!cur || !meal) { (cur ? cur.flags : orphanFlags).push(`Meal end with no meal start (${laDate(t)} ${laTime(t)})`); continue; }
        meal.end = t; cur.meals.push(meal); meal = null;
      } else if (p.kind === 'out') {
        if (!cur) { orphanFlags.push(`Clock-out with no clock-in (${laDate(t)} ${laTime(t)})`); continue; }
        if (meal) { cur.flags.push('Clocked out during meal (meal end missing)'); meal.end = t; cur.meals.push(meal); meal = null; }
        cur.end = t; shifts.push(cur); cur = null;
      }
    }
    if (cur) { cur.flags.push('Still clocked in / missing clock-out'); if (meal) cur.meals.push(meal); shifts.push(cur); }

    for (const s of shifts) {
      const mealMs = s.meals.reduce((a, m) => a + ((m.end || s.end || m.start) - m.start), 0);
      s.mealMinutes = Math.round(mealMs / 60000);
      s.workedHours = s.end ? Math.max(0, (s.end - s.start - mealMs) / H) : null;
      if (s.workedHours == null) continue;
      const full = s.meals.filter(m => m.end && (m.end - m.start) >= 30 * 60000);
      for (const m of s.meals) if (m.end && (m.end - m.start) < 30 * 60000) s.flags.push(`Meal under 30 min (${Math.round((m.end - m.start) / 60000)} min)`);
      if (s.workedHours > 5) {
        // First meal must start before the end of the 5th hour of work
        const first = full[0];
        let workedBeforeFirst = null;
        if (first) {
          workedBeforeFirst = (first.start - s.start) / H; // no earlier full meal by definition
        }
        if (!first) {
          s.flags.push(s.workedHours <= 6
            ? 'No 30-min meal (OK only if a signed meal waiver exists, shift ≤ 6 h)'
            : 'No 30-min meal on shift over 6 h');
        } else if (workedBeforeFirst > 5) {
          s.flags.push(`First meal started after 5th hour (${workedBeforeFirst.toFixed(2)} h)`);
        }
      }
      if (s.workedHours > 10 && full.length < 2) {
        s.flags.push(s.workedHours <= 12
          ? 'No 2nd meal on shift over 10 h (OK only if waived and 1st meal taken)'
          : 'No 2nd meal on shift over 12 h');
      }
    }
    return { shifts, orphanFlags };
  }

  /* Daily rows for one employee: grouped by the Pacific date the shift started.
   * Daily OT estimate: first 8 h regular, 8–12 h at 1.5x, over 12 h at 2x.
   * (Weekly >40 h and 7th-consecutive-day rules are for the accountant.) */
  function dailyRows(punches) {
    const { shifts, orphanFlags } = buildShifts(punches);
    const byDay = new Map();
    for (const s of shifts) {
      const k = laDate(s.start);
      if (!byDay.has(k)) byDay.set(k, { date: k, firstIn: s.start, lastOut: s.end, mealMinutes: 0, worked: 0, open: false, flags: [] });
      const r = byDay.get(k);
      if (s.end && (!r.lastOut || s.end > r.lastOut)) r.lastOut = s.end;
      r.mealMinutes += s.mealMinutes;
      if (s.workedHours == null) r.open = true; else r.worked += s.workedHours;
      r.flags.push(...s.flags);
    }
    const rows = [...byDay.values()].sort((a, b) => a.date.localeCompare(b.date));
    for (const r of rows) {
      r.reg = Math.min(r.worked, 8);
      r.ot = Math.min(Math.max(r.worked - 8, 0), 4);
      r.dt = Math.max(r.worked - 12, 0);
    }
    return { rows, orphanFlags };
  }

  function csvCell(v) {
    const s = v == null ? '' : String(v);
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function toCsv(header, rows) {
    return [header, ...rows].map(r => r.map(csvCell).join(',')).join('\n') + '\n';
  }

  /* Biweekly pay periods, Sunday–Saturday. First period: 2026-12-06 to 2026-12-19. */
  const PERIOD_ANCHOR = '2026-12-06';
  function dayNum(dateStr) { const [y, m, d] = dateStr.split('-').map(Number); return Date.UTC(y, m - 1, d) / 864e5; }
  function payPeriod(dateStr) {
    const n = Math.floor((dayNum(dateStr) - dayNum(PERIOD_ANCHOR)) / 14);
    const start = addDays(PERIOD_ANCHOR, n * 14);
    return { start, end: addDays(start, 13) };
  }

  /* One employee's own hours for the kiosk (ESTIMATE).
   * An open shift counts up to `now`. CA overtime: daily over 8 h (1.5x), over 12 h (2x);
   * weekly: regular hours over 40 in a Sun–Sat workweek. (7th-day rule left to payroll.) */
  function myHours(punches, now, period) {
    now = new Date(now);
    const ps = punches.filter(p => !p.voided).slice().sort((a, b) => new Date(a.punched_at) - new Date(b.punched_at));
    const last = ps[ps.length - 1];
    const open = last && last.kind !== 'out' && (now - new Date(last.punched_at)) <= 16 * H;
    const extra = [];
    if (open) {
      if (last.kind === 'meal_start') extra.push({ kind: 'meal_end', punched_at: now.toISOString() });
      extra.push({ kind: 'out', punched_at: now.toISOString() });
    }
    const { rows } = dailyRows(ps.concat(extra));
    const today = laDate(now);
    const inP = rows.filter(r => r.date >= period.start && r.date <= period.end);
    const sum = (arr, f) => arr.reduce((a, r) => a + f(r), 0);
    let weeklyOT = 0;
    for (const ws of [period.start, addDays(period.start, 7)]) {
      const we = addDays(ws, 6);
      weeklyOT += Math.max(0, sum(inP.filter(r => r.date >= ws && r.date <= we), r => r.reg) - 40);
    }
    const t = rows.find(r => r.date === today);
    // Meal deadline: end of the 5th hour after the current shift's clock-in, if no meal yet
    let mealBy = null;
    if (open) {
      const sh = buildShifts(ps).shifts.slice(-1)[0];
      if (sh && !sh.end && !sh.meals.length && last.kind !== 'meal_start') mealBy = new Date(+sh.start + 5 * H);
    }
    return {
      open, today: t ? t.worked : 0, period: sum(inP, r => r.worked),
      dailyOT: sum(inP, r => r.ot + r.dt), weeklyOT, ot: sum(inP, r => r.ot + r.dt) + weeklyOT, mealBy
    };
  }
  function hm(hours) {
    const m = Math.max(0, Math.round(hours * 60));
    return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
  }

  const api = { TZ, laDate, laTime, laTime12, laToDate, addDays, weekStart, buildShifts, dailyRows, toCsv, csvCell,
                payPeriod, myHours, hm };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.TC = api;
})(typeof self !== 'undefined' ? self : this);
