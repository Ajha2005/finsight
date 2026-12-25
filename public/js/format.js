// Dates are plain calendar days, so they are handled in UTC throughout.
const DAY = 86400000;
const dateFmt = (o) => new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', ...o });
const full = dateFmt({ day: 'numeric', month: 'short', year: 'numeric' });
const short = dateFmt({ day: 'numeric', month: 'short' });
const month = dateFmt({ month: 'long', year: 'numeric' });
const mon = dateFmt({ month: 'short' });
const rupees = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });

export const toTime = (iso) => Date.parse(iso + 'T00:00:00Z');
export const day = (t) => full.format(t);
export const dayShort = (t) => short.format(t);
export const monthName = (t) => month.format(t);
export const monthShort = (t) => mon.format(t);
export const money = (n) => '₹' + rupees.format(Math.abs(n));
export const signed = (n) => (n > 0 ? '+' : '−') + money(n);
export const compact = (n) => {
  const trim = (x) => String(Math.round(x * 10) / 10);
  if (n >= 1e7) return `₹${trim(n / 1e7)}Cr`;
  if (n >= 1e5) return `₹${trim(n / 1e5)}L`;
  return n >= 1e3 ? `₹${trim(n / 1e3)}K` : `₹${Math.round(n)}`;
};
export const weekStart = (t) => t - ((new Date(t).getUTCDay() + 6) % 7) * DAY;
export const WEEK = 7 * DAY;
export { DAY };

export const plural = (n, one, many = one + 's') => `${rupees.format(n)} ${n === 1 ? one : many}`;
export const title = (c) => (c === 'atm' ? 'ATM cash' : c[0].toUpperCase() + c.slice(1));
const inText = (c) => (c === 'atm' ? 'ATM' : c);

const times = (r) => (r >= 10 ? Math.round(r) : r);

/** Turn the server's reason code into a sentence. */
export function why(row) {
  const r = row.reason;
  const cat = inText(row.modelCategory);
  switch (r?.kind) {
    case 'monthly': return `Repeats every month, seen in ${r.months} months.`;
    case 'large_for_category': return `${times(r.ratio)} times your typical ${cat} payment of ${money(r.typical)}.`;
    case 'large_overall': return `${times(r.ratio)} times your typical payment of ${money(r.typical)}.`;
    case 'money_in': return `Money coming in is rare here: ${r.count} of ${r.total} entries.`;
    case 'rare_category': return r.count === 1 ? `The only ${cat} payment here.` : `One of only ${r.count} ${cat} payments here.`;
    default: return 'Nothing single stands out. The mix of amount, day and category is unusual.';
  }
}

/** Build an element. Text always goes in as text, never as markup. */
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'style') Object.assign(node.style, v);
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (k in node) node[k] = v;
    else node.setAttribute(k, v);
  }
  node.append(...children.filter((c) => c != null));
  return node;
}
