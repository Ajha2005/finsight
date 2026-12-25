import { compact, dayShort, monthShort, title, toTime, DAY } from './format.js';

const MINT = '#a5e3d5', ODD = '#ff6f4d', GRID = 'rgba(214,240,236,.16)', LABEL = '#c8e4e0';
const TAU = Math.PI * 2;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const calm = matchMedia('(prefers-reduced-motion: reduce)');

/** Cut the points at random until the target is alone. Points are {u, v} in 0..1. */
export function isolate(points, target, random = Math.random) {
  let inside = points;
  const box = [0, 1, 0, 1];
  const cuts = [];
  while (inside.length > 1 && cuts.length < 60) {
    const across = random() < 0.5;
    const key = across ? 'u' : 'v';
    let lo = Infinity, hi = -Infinity;
    for (const p of inside) { lo = Math.min(lo, p[key]); hi = Math.max(hi, p[key]); }
    if (hi - lo < 1e-9) {
      const other = across ? 'v' : 'u';
      if (inside.every((p) => Math.abs(p[other] - target[other]) < 1e-9)) break;
      continue;
    }
    const at = lo + random() * (hi - lo);
    const low = target[key] <= at;
    cuts.push({ across, at, box: [...box] });
    inside = inside.filter((p) => (p[key] <= at) === low);
    box[(across ? 0 : 2) + (low ? 1 : 0)] = at;
    cuts.at(-1).after = [...box];
  }
  return cuts;
}

/**
 * Every payment is one dot on one canvas. Changing the view only changes where
 * the dots are heading, so each payment can be followed from one to the next.
 */
export class Field {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.dots = [];
    this.mode = 'cloud';
    this.rect = { x: 0, y: 0, w: 1, h: 1 };
    this.axes = null;
    this.axisAlpha = 0;
    this.selected = null;
    this.show = () => true;
    this.running = false;
    this.last = 0;
    new IntersectionObserver(([e]) => { this.visible = e.isIntersecting; if (this.visible) this.wake(); }).observe(canvas);
  }

  setData(rows) {
    const { w, h } = this.size ?? { w: 1200, h: 700 };
    this.stopCuts();
    this.dots = rows.map((row) => ({
      row,
      x: w * (0.6 + Math.random() * 0.8), y: h * (Math.random() * 1.4 - 0.2),
      vx: 0, vy: 0, tx: 0, ty: 0, r: 0, tr: 4, a: 0, ta: 1, wait: Math.random() * 0.5,
      phase: Math.random() * TAU,
    }));
    this.selected = null;
  }

  resize() {
    const box = this.canvas.getBoundingClientRect();
    const dpr = Math.min(devicePixelRatio || 1, 2);
    this.size = { w: box.width, h: box.height };
    this.canvas.width = Math.round(box.width * dpr);
    this.canvas.height = Math.round(box.height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  /** Send the dots to a view. rect is the plot area, in canvas pixels. */
  arrange(mode, rect, show = this.show) {
    const changed = mode !== this.mode;
    this.mode = mode;
    this.rect = rect;
    this.show = show;
    if (changed) this.axisAlpha = 0;
    if (mode !== 'cloud') this.stopCuts();
    const shown = this.dots.filter((d) => show(d.row));
    this[mode](rect, shown);
    for (const d of this.dots) {
      const on = show(d.row);
      d.on = on;
      d.ta = on ? 1 : 0;
      if (changed) d.wait = Math.random() * 0.25;
    }
    if (calm.matches) for (const d of this.dots) Object.assign(d, { x: d.tx, y: d.ty, a: d.ta, r: d.tr, wait: 0 });
    this.wake();
  }

  sizeFor(count, row, odd) {
    const base = clamp(Math.sqrt((this.rect.w * this.rect.h) / Math.max(count, 1)) * 0.11, 1.6, 5);
    return odd ? Math.max(base * 1.6, 6) : base;
  }

  logScale(shown) {
    const sizes = shown.map((d) => Math.max(1, Math.abs(d.row.amount)));
    let lo = Infinity, hi = 1;
    for (const s of sizes) { lo = Math.min(lo, s); hi = Math.max(hi, s); }
    if (!sizes.length) { lo = 10; hi = 1000; }
    const a = Math.log10(lo) - 0.12, b = Math.max(Math.log10(hi) + 0.12, a + 1);
    const ticks = [];
    for (let p = Math.ceil(a); p <= b; p++) ticks.push(10 ** p);
    return { at: (n) => (Math.log10(Math.max(1, Math.abs(n))) - a) / (b - a), ticks };
  }

  /* Landing: day of the month against amount, for money going out. */
  cloud(rect, shown) {
    const scale = this.logScale(shown);
    for (const d of shown) {
      d.u = clamp((new Date(d.row.t).getUTCDate() - 1) / 30 + Math.sin(d.phase) * 0.012, 0, 1);
      d.v = clamp(scale.at(d.row.amount), 0, 1);
      d.tx = rect.x + d.u * rect.w;
      d.ty = rect.y + (1 - d.v) * rect.h;
      d.tr = this.sizeFor(shown.length, d.row, d.row.odd) * (rect.w > 420 ? 1.35 : 1.2);
    }
    this.axes = null;
  }

  time(rect, shown) {
    const scale = this.logScale(shown);
    const left = 48, bottom = 30;
    let a = Infinity, b = -Infinity;
    for (const d of shown) { a = Math.min(a, d.row.t); b = Math.max(b, d.row.t); }
    if (!shown.length) { a = 0; b = DAY; }
    const span = Math.max(b - a, DAY);
    const x = (t) => rect.x + left + 8 + ((t - a) / span) * (rect.w - left - 20);
    const y = (f) => rect.y + (1 - f) * (rect.h - bottom);
    for (const d of shown) {
      d.tx = x(d.row.t) + Math.sin(d.phase) * Math.min(3, (rect.w / (span / DAY)) * 0.3);
      d.ty = y(scale.at(d.row.amount));
      d.tr = this.sizeFor(shown.length, d.row, d.row.odd);
    }
    const marks = [];
    const start = new Date(a);
    if (span > 45 * DAY) {
      for (let m = 0; m < 400; m++) {
        const t = Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + m, 1);
        if (t > b) break;
        if (t >= a) marks.push({ at: x(t), text: monthShort(t) });
      }
    } else {
      for (let t = a; t <= b; t += 7 * DAY) marks.push({ at: x(t), text: dayShort(t) });
    }
    this.axes = {
      rows: scale.ticks.map((n) => ({ at: y(scale.at(n)), text: compact(n) })), left: rect.x + left,
      cols: thin(marks, 54), base: rect.y + rect.h - bottom,
    };
  }

  category(rect, shown) {
    const scale = this.logScale(shown);
    const groups = Map.groupBy ? Map.groupBy(shown, (d) => d.row.category)
      : shown.reduce((m, d) => m.set(d.row.category, [...(m.get(d.row.category) ?? []), d]), new Map());
    const order = [...groups].sort((p, q) => q[1].length - p[1].length);
    const left = rect.w < 520 ? 104 : 130, bottom = 30;
    const band = (rect.h - bottom) / Math.max(order.length, 1);
    const x = (n) => rect.x + left + 10 + scale.at(n) * (rect.w - left - 20);
    order.forEach(([, dots], i) => {
      const mid = rect.y + band * (i + 0.5);
      for (const d of dots) {
        d.tx = x(d.row.amount);
        d.ty = mid + Math.sin(d.phase) * band * 0.3;
        d.tr = Math.min(this.sizeFor(shown.length, d.row, d.row.odd), Math.max(band * 0.3, 2.5));
      }
    });
    this.axes = {
      rows: order.map(([name], i) => ({ at: rect.y + band * (i + 0.5), text: title(name) })), left: rect.x + left, names: true,
      cols: thin(scale.ticks.map((n) => ({ at: x(n), text: compact(n) })), 54), base: rect.y + rect.h - bottom,
    };
  }

  /* A dot plot of the model's own score, ordinary on the left. */
  odd(rect, shown) {
    const scored = shown.filter((d) => d.row.score != null);
    const bottom = 54, top = 22, h = rect.h - bottom - top;
    let lo = 0, hi = 0;
    for (const d of scored) { lo = Math.min(lo, -d.row.score); hi = Math.max(hi, -d.row.score); }
    const span = hi - lo || 1;
    // Largest dot whose tallest stack still fits
    let r = 7, stacks;
    for (; r >= 1.2; r -= 0.3) {
      stacks = new Map();
      const bins = Math.floor((rect.w - 24) / (r * 2 + 1.5));
      for (const d of scored) {
        const b = Math.round(((-d.row.score - lo) / span) * (bins - 1));
        stacks.set(b, [...(stacks.get(b) ?? []), d]);
      }
      if (Math.max(0, ...[...stacks.values()].map((s) => s.length)) * (r * 2 + 1.5) <= h) break;
    }
    const step = r * 2 + 1.5;
    const base = rect.y + rect.h - bottom;
    for (const [b, dots] of stacks ?? []) {
      dots.sort((p, q) => q.row.score - p.row.score);
      dots.forEach((d, i) => {
        d.tx = rect.x + 12 + b * step;
        d.ty = Math.max(rect.y + top, base - r - 2 - i * step);
        d.tr = r;
      });
    }
    for (const d of shown) if (d.row.score == null) Object.assign(d, { tx: rect.x + 12, ty: base, tr: 2 });
    const bins = Math.floor((rect.w - 24) / step);
    this.axes = {
      rows: [], cols: [], base, left: rect.x,
      ends: ['Ordinary', 'Unusual'],
      cut: scored.length ? rect.x + 12 + ((0 - lo) / span) * (bins - 1) * step : null,
    };
  }

  /* ---- the slicing shown on the landing page ---- */

  playCuts(target, onDone) {
    const shown = this.dots.filter((d) => d.on);
    let total = 0;
    const rounds = 100;
    for (let i = 0; i < rounds; i++) total += isolate(shown, target).length;
    const average = Math.max(1, Math.round(total / rounds));
    // Draw a round that is typical, so the picture matches the number
    let cuts = isolate(shown, target);
    for (let i = 0; i < 80 && cuts.length !== average; i++) cuts = isolate(shown, target);
    this.cuts = { list: cuts, target, start: performance.now() + 250, each: 330, done: false, onDone, average };
    this.wake();
  }

  stopCuts() { this.cuts = null; }

  drawCuts(now) {
    const c = this.cuts, { x, y, w, h } = this.rect, ctx = this.ctx;
    const px = ([a, b, lo, hi]) => [x + a * w, x + b * w, y + (1 - hi) * h, y + (1 - lo) * h];
    const at = calm.matches ? Infinity : (now - c.start) / c.each;
    ctx.lineWidth = 1.5;
    let box = [0, 1, 0, 1];
    c.list.forEach((cut, i) => {
      const p = clamp(at - i, 0, 1);
      if (!p) return;
      const [l, r, t, b] = px(cut.box);
      const ease = 1 - (1 - p) ** 3;
      ctx.strokeStyle = `rgba(241,251,249,${i === c.list.length - 1 ? 0.9 : 0.42})`;
      ctx.beginPath();
      if (cut.across) { const X = x + cut.at * w; ctx.moveTo(X, t); ctx.lineTo(X, t + (b - t) * ease); }
      else { const Y = y + (1 - cut.at) * h; ctx.moveTo(l, Y); ctx.lineTo(l + (r - l) * ease, Y); }
      ctx.stroke();
      if (p === 1) box = cut.after;
    });
    const [l, r, t, b] = px(box);
    ctx.fillStyle = 'rgba(165,227,213,.13)';
    if (box.some((v, i) => v !== [0, 1, 0, 1][i])) ctx.fillRect(l, t, r - l, b - t);
    for (const d of this.dots) if (d.on) d.dim = d !== c.target && (d.u < box[0] || d.u > box[1] || d.v < box[2] || d.v > box[3]);
    if (!c.done && at >= c.list.length) { c.done = true; c.onDone?.(c); }
  }

  /* ---- drawing ---- */

  wake() {
    if (this.running || this.visible === false) return;
    this.running = true;
    this.last = performance.now();
    requestAnimationFrame((t) => this.frame(t));
  }

  frame(now) {
    const dt = clamp((now - this.last) / 1000, 0, 0.033);
    this.last = now;
    let moving = false;
    for (const d of this.dots) {
      if (d.wait > 0) { d.wait -= dt; moving = true; continue; }
      if (d.on) {
        d.vx += ((d.tx - d.x) * 70 - d.vx * 13.500) * dt;
        d.vy += ((d.ty - d.y) * 70 - d.vy * 13.500) * dt;
        d.x += d.vx * dt; d.y += d.vy * dt;
      }
      const ta = d.ta * (this.cuts && d.dim ? 0.38 : 1);
      d.a += (ta - d.a) * Math.min(1, dt * 7);
      d.r += (d.tr - d.r) * Math.min(1, dt * 7);
      if (Math.abs(d.vx) + Math.abs(d.vy) > 0.6 || Math.abs(d.tx - d.x) + Math.abs(d.ty - d.y) > 0.4 && d.on || Math.abs(ta - d.a) > 0.01 || Math.abs(d.tr - d.r) > 0.05) moving = true;
    }
    if (this.axisAlpha < 1) { this.axisAlpha = calm.matches ? 1 : Math.min(1, this.axisAlpha + dt * 2); moving = true; }
    this.draw(now);
    this.onframe?.();
    if (this.visible !== false && (moving || (this.cuts && !this.cuts.done))) requestAnimationFrame((t) => this.frame(t));
    else this.running = false;
  }

  draw(now) {
    const { ctx } = this, { w, h } = this.size;
    ctx.clearRect(0, 0, w, h);
    if (this.axes) this.drawAxes();
    if (this.cuts) this.drawCuts(now);
    // Dots of one kind and strength share a path, which keeps thousands smooth
    const batches = new Map();
    for (const d of this.dots) {
      if (d.a < 0.02) continue;
      const kind = d.row.odd ? 2 : d.row.amount > 0 ? 1 : 0;
      const key = kind * 100 + Math.round(d.a * 10);
      (batches.get(key) ?? batches.set(key, []).get(key)).push(d);
    }
    for (const [key, dots] of [...batches].sort((a, b) => a[0] - b[0])) {
      const kind = Math.floor(key / 100);
      ctx.globalAlpha = (key % 100) / 10 * (kind ? 1 : 0.85);
      ctx.beginPath();
      for (const d of dots) {
        const r = Math.max(0.5, kind === 1 ? d.r - 0.5 : d.r);
        ctx.moveTo(d.x + r, d.y);
        ctx.arc(d.x, d.y, r, 0, TAU);
      }
      if (kind === 1) { ctx.strokeStyle = MINT; ctx.lineWidth = 2; ctx.stroke(); }
      else { ctx.fillStyle = kind === 2 ? ODD : MINT; ctx.fill(); }
      if (kind === 2 && dots[0].r > 3) { ctx.strokeStyle = '#04282d'; ctx.lineWidth = 1.5; ctx.stroke(); }
    }
    ctx.globalAlpha = 1;
    const ring = this.selected ?? this.cuts?.target;
    if (ring && ring.a > 0.3) {
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(ring.x, ring.y, ring.r + 5, 0, TAU); ctx.stroke();
    }
  }

  drawAxes() {
    const { ctx, axes, rect } = this;
    ctx.globalAlpha = this.axisAlpha;
    ctx.font = '500 14px "Instrument Sans", system-ui, sans-serif';
    ctx.textBaseline = 'middle';
    ctx.strokeStyle = GRID; ctx.fillStyle = LABEL; ctx.lineWidth = 1;
    const line = (a, b, c, d) => { ctx.beginPath(); ctx.moveTo(a, b); ctx.lineTo(c, d); ctx.stroke(); };
    ctx.textAlign = axes.names ? 'left' : 'right';
    for (const r of axes.rows) {
      line(axes.left, Math.round(r.at) + 0.5, rect.x + rect.w, Math.round(r.at) + 0.5);
      ctx.fillText(r.text, axes.names ? rect.x : axes.left - 10, r.at);
    }
    ctx.textAlign = 'center';
    for (const c of axes.cols) ctx.fillText(c.text, clamp(c.at, rect.x + 20, rect.x + rect.w - 20), axes.base + 20);
    if (axes.ends) {
      line(rect.x, axes.base + 0.5, rect.x + rect.w, axes.base + 0.5);
      ctx.textAlign = 'left'; ctx.fillText(axes.ends[0], rect.x, axes.base + 20);
      ctx.textAlign = 'right'; ctx.fillText(axes.ends[1], rect.x + rect.w, axes.base + 20);
      if (axes.cut != null) {
        ctx.strokeStyle = LABEL; ctx.lineWidth = 1.5; ctx.setLineDash([6, 4]);
        line(axes.cut, rect.y + 20, axes.cut, axes.base);
        ctx.setLineDash([]);
        const right = axes.cut > rect.x + rect.w - 190;
        ctx.textAlign = right ? 'right' : 'left';
        ctx.fillText('The model’s cut-off', axes.cut + (right ? -10 : 10), rect.y + 26);
      }
    }
    ctx.globalAlpha = 1;
  }

  /** The dot nearest to a point, within a comfortable reach. */
  near(x, y, reach = 22) {
    let best = null, d2 = reach * reach;
    for (const d of this.dots) {
      if (!d.on) continue;
      const k = (d.x - x) ** 2 + (d.y - y) ** 2;
      if (k < d2) { d2 = k; best = d; }
    }
    return best;
  }

  select(dot) { this.selected = dot; this.wake(); }
  dotFor(id) { return this.dots.find((d) => d.row.id === id); }
}

function thin(marks, gap) {
  const out = [];
  for (const m of marks) if (!out.length || m.at - out.at(-1).at >= gap) out.push(m);
  return out;
}
