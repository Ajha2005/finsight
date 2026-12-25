import { DAY, dayShort } from './format.js';

// Weeks run Monday to Sunday.
export const WEEK = 7 * DAY;
export { DAY };
export const weekStart = (t) => t - ((new Date(t).getUTCDay() + 6) % 7) * DAY;
export const weekLabel = (t) => `${dayShort(t)} to ${dayShort(t + WEEK - DAY)}`;

const total = (rows) => rows.reduce((n, r) => n + Math.abs(r.amount), 0);
const round = (n) => Math.round(n * 100) / 100;

/** Group rows, oldest first, into every week between the first and the last. */
export function weeksOf(rows) {
  const from = weekStart(rows[0].t), to = weekStart(rows.at(-1).t);
  const weeks = [];
  for (let t = from; t <= to; t += WEEK) weeks.push({ t, rows: [] });
  for (const r of rows) weeks[(weekStart(r.t) - from) / WEEK].rows.push(r);
  for (const w of weeks) w.out = total(w.rows.filter((r) => r.amount < 0));
  return weeks;
}

/** The last week the statement covers to its end, or the last week if none is. */
export const fullWeek = (weeks, lastDay) => weeks.at(weeks.length > 1 && weeks.at(-1).t + WEEK - DAY > lastDay ? -2 : -1);

/** One week's totals: everything the server keeps for the weekly email. */
export function summary(rows, isSample) {
  const weeks = weeksOf(rows);
  const week = fullWeek(weeks, rows.at(-1).t);
  const out = week.rows.filter((r) => r.amount < 0).sort((a, b) => a.amount - b.amount);
  const totals = new Map();
  for (const r of out) totals.set(r.category, (totals.get(r.category) ?? 0) - r.amount);
  const iso = (t) => new Date(t).toISOString().slice(0, 10);
  return {
    week_start: iso(week.t), week_end: iso(week.t + WEEK - DAY),
    money_out: round(week.out), money_in: round(total(week.rows.filter((r) => r.amount > 0))),
    payments: week.rows.length, previous_out: weeks.includes(week) && week !== weeks[0] ? round(weeks[weeks.indexOf(week) - 1].out) : null,
    top_categories: [...totals].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([category, n]) => ({ category, total: round(n) })),
    biggest: out.length ? { description: out[0].description.slice(0, 500), amount: round(-out[0].amount) } : null,
    unusual: week.rows.filter((r) => r.odd).length, is_sample: isSample,
  };
}
