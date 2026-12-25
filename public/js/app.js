import * as api from './api.js';
import * as store from './store.js';
import { Field } from './field.js';
import { DAY, WEEK, compact, day, dayShort, el, monthName, money, plural, signed, title, toTime, weekStart, why } from './format.js';

const $ = (id) => document.getElementById(id);
const PAGE = 40;
const field = new Field($('field'));
const state = { rows: [], name: '', isSample: false, dismissed: new Set(), mode: 'time', period: '', category: '', week: null, limit: PAGE, skipped: 0 };
let sampleData = null;
let cutTimer = 0;
let busy = false;

/* ---------- data ---------- */

function toRows(transactions, dismissed = new Set(), edits = {}) {
  return transactions.map((t) => ({
    id: t.id, date: t.date, t: toTime(t.date), description: t.description || 'No description', amount: t.amount,
    modelCategory: t.category, category: edits[t.id] ?? t.category, score: t.anomaly_score, flagged: t.is_anomaly === 1,
    reason: t.reason, monthly: t.reason?.kind === 'monthly',
    odd: t.is_anomaly === 1 && t.reason?.kind !== 'monthly' && !dismissed.has(t.id),
  }));
}

const inPeriod = (r) => !state.period || r.date.startsWith(state.period);
const inView = (r) => inPeriod(r) && (!state.category || r.category === state.category);
const sum = (rows) => rows.reduce((n, r) => n + Math.abs(r.amount), 0);
const spent = (rows) => rows.filter((r) => r.amount < 0);

function persist() {
  const edits = Object.fromEntries(state.rows.filter((r) => r.category !== r.modelCategory).map((r) => [r.id, r.category]));
  store.save({ v: 1, name: state.name, isSample: state.isSample, data: state.raw, dismissed: [...state.dismissed], edits });
}

/* ---------- opening and closing ---------- */

function open(data, name, { isSample = false, dismissed = [], edits = {}, keepDots = false } = {}) {
  Object.assign(state, {
    raw: data, name, isSample, dismissed: new Set(dismissed), skipped: data.skipped_rows ?? 0,
    mode: 'time', period: '', category: '', week: null, limit: PAGE,
  });
  state.rows = toRows(data.transactions, state.dismissed, edits);
  $('search').value = '';
  $('sort').value = 'date';
  stopShow();
  document.body.dataset.view = 'app';
  if (keepDots && field.dots.length === state.rows.length) field.dots.forEach((d, i) => { d.row = state.rows[i]; });
  else field.setData(state.rows);
  scrollTo(0, 0);
  render();
  $('headline').focus({ preventScroll: true });
}

function openSample() {
  if (!sampleData) return;
  // The dots already on screen become the chart
  open(sampleData, 'Sample statement', { isSample: true, keepDots: true });
  persist();
}

function close() {
  store.clear();
  state.rows = [];
  hideTip();
  document.body.dataset.view = 'landing';
  scrollTo(0, 0);
  startShow();
}

function say(text, bad = false) {
  if (document.body.dataset.view === 'app') {
    const toast = $('toast');
    toast.textContent = text;
    toast.hidden = false;
    clearTimeout(say.timer);
    if (!busy) say.timer = setTimeout(() => { toast.hidden = true; }, 7000);
    return;
  }
  $('status').textContent = text;
  $('status').classList.toggle('bad', bad);
}

async function read(file) {
  if (!file || busy) return;
  busy = true;
  for (const id of ['choose', 'try-sample', 'another']) $(id).disabled = true;
  say(`Reading ${file.name}…`);
  const slow = setTimeout(() => say('Still reading. The server was asleep, so the first one takes a little longer.'), 5000);
  try {
    const data = await api.analyze(file);
    clearTimeout(slow);
    open(data, file.name);
    $('toast').hidden = true;
    persist();
  } catch (e) {
    clearTimeout(slow);
    busy = false;
    say(e.message, true);
  } finally {
    busy = false;
    for (const id of ['choose', 'try-sample', 'another']) $(id).disabled = false;
    $('file').value = '';
  }
}

/* ---------- the landing picture ---------- */

function heroRect() {
  const { w, h } = field.size;
  const edge = Math.max(w * 0.05, 18, (w - 1240) / 2);
  if (w <= 860) return { x: edge, y: h - 345, w: w - edge * 2, h: 290 };
  return { x: w * 0.54, y: h * 0.15, w: w * 0.46 - edge, h: h * 0.7 };
}

function startShow() {
  if (!sampleData) return;
  field.resize();
  field.setData(toRows(sampleData.transactions));
  field.arrange('cloud', heroRect(), (r) => r.amount < 0);
  clearTimeout(cutTimer);
  cutTimer = setTimeout(nextCut, 1500);
}

function stopShow() {
  clearTimeout(cutTimer);
  field.stopCuts();
  $('caption').classList.remove('on');
}

let turn = 0;
function nextCut(chosen) {
  if (document.body.dataset.view !== 'landing') return;
  const shown = field.dots.filter((d) => d.on);
  const odd = shown.filter((d) => d.row.odd);
  const crowd = shown.filter((d) => !d.row.flagged && d.v > 0.25 && d.v < 0.5);
  const pool = turn % 2 ? crowd : odd;
  const target = chosen ?? pool[(turn % 2 ? Math.floor(Math.random() * pool.length) : (turn / 2) % pool.length)];
  if (!chosen) turn++;
  if (!target) return;
  $('caption').classList.remove('on');
  clearTimeout(cutTimer);
  field.playCuts(target, ({ average }) => {
    const cap = $('caption');
    cap.replaceChildren(el('b', {}, `Alone after ${plural(average, 'slice')}`), `${target.row.description}, ${money(target.row.amount)}`);
    const { x, w } = field.rect;
    // Beside the dot if there's room, otherwise under it
    const flip = target.x > x + w * 0.6;
    const width = cap.offsetWidth;
    const beside = flip ? target.x - width - 20 : target.x + 20;
    const fits = beside > 12 && beside + width < field.size.w - 12;
    const left = fits ? beside : Math.min(Math.max(target.x - width / 2, 12), field.size.w - width - 12);
    cap.style.transform = `translate(${left}px, ${fits ? target.y - 30 : target.y + 20}px)`;
    cap.classList.add('on');
    cutTimer = setTimeout(nextCut, 3600);
  });
}

/* ---------- rendering ---------- */

function plotRect() {
  const a = $('plot').getBoundingClientRect(), b = $('stage').getBoundingClientRect();
  return { x: a.left - b.left, y: a.top - b.top, w: a.width, h: a.height };
}

function arrange() {
  field.resize();
  field.arrange(state.mode, plotRect(), inView);
}

const option = (value, text, selected) => el('option', { value, selected }, text);

function render() {
  const rows = state.rows.filter(inView);
  const out = sum(spent(rows)), income = sum(rows.filter((r) => r.amount > 0));
  const first = state.rows[0].t, last = state.rows.at(-1).t;

  $('file-name').textContent = state.name;
  $('headline').textContent = income ? `${money(out)} went out, ${money(income)} came in.` : `${money(out)} went out.`;
  const bits = [plural(rows.length, 'payment')];
  if (state.category) bits[0] += ` in ${title(state.category)}`;
  bits[0] += state.period ? ` in ${monthName(toTime(state.period + '-01'))}.` : `, ${day(first)} to ${day(last)}.`;
  if (state.isSample) bits.push('This is a sample, and its payments are made up.');
  if (state.skipped) bits.push(`${plural(state.skipped, 'row')} had no readable date and amount, so ${state.skipped === 1 ? 'it was' : 'they were'} left out.`);
  if (state.rows.every((r) => r.amount > 0)) bits.push('Every amount is positive, so it all counts as money in. If that’s wrong, export with separate Debit and Credit columns.');
  $('subline').textContent = bits.join(' ');

  const months = [...new Set(state.rows.map((r) => r.date.slice(0, 7)))];
  $('period').replaceChildren(option('', 'All dates', !state.period), ...months.map((m) => option(m, monthName(toTime(m + '-01')), m === state.period)));
  const cats = [...new Set(state.rows.map((r) => r.category))].sort();
  $('category').replaceChildren(option('', 'All categories', !state.category), ...cats.map((c) => option(c, title(c), c === state.category)));
  for (const b of $('modes').children) {
    b.setAttribute('aria-pressed', b.dataset.mode === state.mode);
    if (b.dataset.mode === 'odd') b.disabled = state.raw.anomaly_detection === 'skipped';
  }

  renderFlags(rows);
  renderCategories();
  renderWeeks();
  renderTable();
  hideTip();
  arrange();
}

function renderFlags(rows) {
  const odd = rows.filter((r) => r.odd).sort((a, b) => a.score - b.score);
  const regular = rows.filter((r) => r.flagged && r.monthly);
  $('flag-title').textContent = state.raw.anomaly_detection === 'skipped' ? 'Too few payments to check. The model needs at least 5.'
    : odd.length ? `${plural(odd.length, 'payment')} worth a second look` : 'Nothing left to look at';
  $('flags').replaceChildren(...odd.map((r) => el('li', {},
    el('b', {}, r.description), el('span', { className: 'amt' }, signed(r.amount)),
    el('span', { className: 'why' }, why(r)), el('span', { className: 'when' }, `${day(r.t)}, ${title(r.category)}`),
    el('div', { className: 'acts' },
      el('button', { className: 'text', type: 'button', onclick: () => locate(r) }, 'Show on the chart'),
      el('button', { className: 'text', type: 'button', onclick: () => dismiss(r) }, 'This one is fine')))));

  const box = $('regular');
  box.hidden = !regular.length;
  box.querySelector('summary').textContent = `${plural(regular.length, 'more')} marked, but ${regular.length === 1 ? 'it repeats' : 'they repeat'} every month`.replace('mores', 'more');
  box.querySelector('ol').replaceChildren(...regular.map((r) => el('li', {}, el('b', {}, r.description), el('span', { className: 'amt' }, signed(r.amount)), el('span', { className: 'when' }, day(r.t)))));

  $('undo').hidden = !state.dismissed.size;
  $('undo').textContent = `Bring back ${plural(state.dismissed.size, 'payment')} you said ${state.dismissed.size === 1 ? 'is' : 'are'} fine`;
}

function renderCategories() {
  const totals = new Map();
  for (const r of spent(state.rows.filter(inPeriod))) totals.set(r.category, (totals.get(r.category) ?? 0) - r.amount);
  const list = [...totals].sort((a, b) => b[1] - a[1]);
  const all = list.reduce((n, c) => n + c[1], 0);
  $('cat-sub').textContent = list.length ? `${title(list[0][0])} took ${Math.round((list[0][1] / all) * 100)}% of the money out. Pick a category to see only that.` : 'No money went out in this period.';
  $('cats').replaceChildren(...list.map(([c, n]) => el('button', {
    type: 'button', className: state.category && state.category !== c ? 'off' : '', 'aria-pressed': String(state.category === c),
    onclick: () => { state.category = state.category === c ? '' : c; state.limit = PAGE; render(); $('cats').querySelector('[aria-pressed=true]')?.focus({ preventScroll: true }); },
  }, el('span', {}, title(c)), el('span', { className: 'track' }, el('i', { style: { width: `${(n / list[0][1]) * 100}%` } })), el('span', { className: 'amt' }, money(n)))));
}

function renderWeeks() {
  const rows = state.rows.filter(inView);
  const box = $('weeks');
  if (!rows.length) { box.replaceChildren(); $('report').replaceChildren(); return; }
  const from = weekStart(rows[0].t), to = weekStart(rows.at(-1).t);
  const weeks = [];
  for (let t = from; t <= to; t += WEEK) weeks.push({ t, rows: [] });
  for (const r of rows) weeks[(weekStart(r.t) - from) / WEEK].rows.push(r);
  for (const w of weeks) w.out = sum(spent(w.rows));
  const top = Math.max(1, ...weeks.map((w) => w.out));
  if (!weeks.some((w) => w.t === state.week)) {
    // Start on the last week the statement covers in full
    const whole = weeks.length > 1 && weeks.at(-1).t + WEEK - DAY > state.rows.at(-1).t;
    state.week = weeks.at(whole ? -2 : -1).t;
  }
  $('week-sub').textContent = `Money out per week, ${money(top)} at the highest. Pick a week for its report.`;
  const label = (w) => `${dayShort(w.t)} to ${dayShort(w.t + WEEK - DAY)}`;
  box.replaceChildren(...weeks.map((w) => el('button', {
    type: 'button', title: `${label(w)}: ${money(w.out)}`, 'aria-label': `${label(w)}, ${money(w.out)} out`, 'aria-pressed': String(w.t === state.week),
    onclick: () => { state.week = w.t; for (const [i, b] of [...box.children].entries()) b.setAttribute('aria-pressed', String(weeks[i] === w)); report(weeks, w, label(w)); },
  }, el('i', { style: { height: `${(w.out / top) * 100}%` } }))));
  const i = weeks.findIndex((w) => w.t === state.week);
  report(weeks, weeks[i], label(weeks[i]));
}

function report(weeks, w, label) {
  const before = weeks[weeks.indexOf(w) - 1];
  const change = before?.out ? Math.round(((w.out - before.out) / before.out) * 100) : null;
  const versus = change == null ? 'There’s no spending the week before to compare with.'
    : change === 0 ? 'About the same as the week before.'
      : `${Math.abs(change)}% ${change > 0 ? 'more' : 'less'} than the week before.`;
  const out = spent(w.rows).sort((a, b) => a.amount - b.amount);
  const totals = new Map();
  for (const r of out) totals.set(r.category, (totals.get(r.category) ?? 0) - r.amount);
  const tops = [...totals].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([c, n]) => `${title(c)} ${money(n)}`);
  const odd = w.rows.filter((r) => r.odd).length;
  $('report').replaceChildren(
    el('h3', {}, label), el('div', { className: 'big' }, money(w.out)), el('p', {}, versus),
    ...(out.length ? [el('p', {}, 'Biggest: ', el('strong', {}, `${out[0].description}, ${money(out[0].amount)}`)), el('p', {}, `Mostly on: ${tops.join(', ')}`)] : []),
    ...(odd ? [el('p', {}, `${plural(odd, 'payment')} marked as unusual.`)] : []));
}

function tableRows() {
  const q = $('search').value.trim().toLowerCase();
  const rows = state.rows.filter((r) => inView(r) && (!q || r.description.toLowerCase().includes(q) || title(r.category).toLowerCase().includes(q)));
  const by = { date: (a, b) => b.t - a.t || b.id - a.id, out: (a, b) => Math.abs(b.amount) - Math.abs(a.amount), odd: (a, b) => (a.score ?? 0) - (b.score ?? 0) };
  return rows.sort(by[$('sort').value]);
}

const CATEGORIES = ['atm', 'education', 'entertainment', 'food', 'groceries', 'health', 'housing', 'income', 'miscellaneous', 'shopping', 'subscriptions', 'transport', 'utilities'];

function renderTable() {
  const rows = tableRows();
  $('rows').replaceChildren(...rows.slice(0, state.limit).map((r) => el('tr', {},
    el('td', {}, day(r.t)),
    el('td', {}, r.description, r.odd ? el('span', { className: 'mark' }, 'Unusual') : null),
    el('td', {}, el('select', {
      'aria-label': `Category for ${r.description}`,
      onchange: (e) => { r.category = e.target.value; persist(); render(); },
    }, ...CATEGORIES.map((c) => option(c, title(c), c === r.category)))),
    el('td', { className: 'num' }, signed(r.amount)))));
  $('none').hidden = rows.length > 0;
  $('more').hidden = rows.length <= state.limit;
  $('more').textContent = `Show more (${rows.length - state.limit} left)`;
}

function download() {
  // A leading = + - @ would run as a formula in a spreadsheet
  const cell = (v) => { const s = typeof v === 'string' && /^[=+\-@\t\r]/.test(v) ? `'${v}` : String(v ?? ''); return /[",\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s; };
  const lines = [['Date', 'Description', 'Amount', 'Category', 'Unusual', 'Score'], ...tableRows().map((r) => [r.date, r.description, r.amount, title(r.category), r.odd ? 'yes' : '', r.score])];
  const url = URL.createObjectURL(new Blob(['\ufeff' + lines.map((l) => l.map(cell).join(',')).join('\r\n')], { type: 'text/csv' }));
  el('a', { href: url, download: 'finsight-payments.csv' }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/* ---------- marked payments ---------- */

function dismiss(r) {
  state.dismissed.add(r.id);
  r.odd = false;
  persist();
  render();
  ($('flags').querySelector('button') ?? $('undo')).focus({ preventScroll: true });
}

function restore() {
  for (const r of state.rows) if (state.dismissed.has(r.id)) r.odd = r.flagged && !r.monthly;
  state.dismissed.clear();
  persist();
  render();
}

let pinned = false;
function locate(r) {
  const dot = field.dotFor(r.id);
  $('plot').scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  pinned = true;
  showTip(dot);
}

/* ---------- tooltip ---------- */

function placeTip() {
  const d = field.selected, tip = $('tip');
  if (!d || tip.hidden) return;
  const w = tip.offsetWidth, h = tip.offsetHeight;
  const x = Math.min(Math.max(d.x - w / 2, 10), field.size.w - w - 10);
  const y = d.y - h - 16 > 8 ? d.y - h - 16 : d.y + 16;
  tip.style.transform = `translate(${x}px, ${y}px)`;
}
field.onframe = placeTip;

function showTip(dot) {
  if (!dot) return hideTip();
  const r = dot.row;
  if (field.selected !== dot || $('tip').hidden) {
    $('tip').replaceChildren(el('span', { className: 'amt' }, signed(r.amount)), el('b', {}, r.description),
      `${day(r.t)}, ${title(r.category)}`, ...(r.odd ? [el('div', {}, why(r))] : []));
    $('tip').hidden = false;
  }
  field.select(dot);
  placeTip();
}
function hideTip() { pinned = false; $('tip').hidden = true; field.select(null); }

/* ---------- events ---------- */

const local = (e) => { const b = $('field').getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
$('stage').addEventListener('pointermove', (e) => {
  if (e.pointerType === 'touch') return;
  const free = !e.target.closest('button, a, select, label');
  const dot = free ? field.near(...local(e)) : null;
  $('stage').style.cursor = dot ? 'pointer' : '';
  if (document.body.dataset.view !== 'app') return;
  if (dot) { pinned = false; showTip(dot); } else if (!pinned && field.selected) hideTip();
});
$('stage').addEventListener('pointerleave', () => { if (!pinned) hideTip(); });
$('stage').addEventListener('click', (e) => {
  if (e.target.closest('button, a, select, label')) return;
  const dot = field.near(...local(e), 28);
  if (document.body.dataset.view === 'landing') { if (dot) nextCut(dot); return; }
  if (dot) { showTip(dot); pinned = true; } else hideTip();
});

$('try-sample').addEventListener('click', openSample);
$('choose').addEventListener('click', () => $('file').click());
$('another').addEventListener('click', () => $('file').click());
$('close').addEventListener('click', close);
$('file').addEventListener('change', (e) => read(e.target.files[0]));
$('undo').addEventListener('click', restore);
$('download').addEventListener('click', download);
$('more').addEventListener('click', () => { state.limit += 100; renderTable(); });
$('search').addEventListener('input', () => { state.limit = PAGE; renderTable(); });
$('sort').addEventListener('change', () => { state.limit = PAGE; renderTable(); });
$('period').addEventListener('change', (e) => { state.period = e.target.value; state.limit = PAGE; render(); });
$('category').addEventListener('change', (e) => { state.category = e.target.value; state.limit = PAGE; render(); });
$('modes').addEventListener('click', (e) => {
  const mode = e.target.dataset.mode;
  if (!mode) return;
  state.mode = mode;
  for (const b of $('modes').children) b.setAttribute('aria-pressed', String(b === e.target));
  hideTip();
  arrange();
});

let depth = 0;
const carriesFile = (e) => e.dataTransfer?.types.includes('Files');
addEventListener('dragenter', (e) => { if (carriesFile(e)) { depth++; $('drop').hidden = false; } });
addEventListener('dragleave', (e) => { if (carriesFile(e) && --depth <= 0) { depth = 0; $('drop').hidden = true; } });
addEventListener('dragover', (e) => { if (carriesFile(e)) e.preventDefault(); });
addEventListener('drop', (e) => { if (!carriesFile(e)) return; e.preventDefault(); depth = 0; $('drop').hidden = true; read(e.dataTransfer.files[0]); });

let was = '';
new ResizeObserver(() => {
  const size = `${$('stage').offsetWidth}x${$('stage').offsetHeight}`;
  if (size === was) return;
  was = size;
  if (document.body.dataset.view === 'app') { if (state.rows.length) arrange(); return; }
  field.resize();
  if (field.dots.length) {
    stopShow();
    field.arrange('cloud', heroRect(), (r) => r.amount < 0);
    cutTimer = setTimeout(nextCut, 900);
  }
}).observe($('stage'));

/* ---------- start ---------- */

field.resize();
const saved = store.load();
if (saved?.v === 1 && saved.data?.transactions?.length) {
  open(saved.data, saved.name, saved);
}
api.sample().then((data) => {
  sampleData = data;
  if (document.body.dataset.view === 'landing') startShow();
}).catch((e) => say(e.message, true));
document.fonts.ready.then(() => field.wake());
api.warm();
