const MAX = 4_000_000;

/** Wake the server early, so the first upload doesn't wait for it. */
export const warm = () => fetch('/api/v1/health').catch(() => {});

export async function sample() {
  const res = await fetch('/sample.json');
  if (!res.ok) throw new Error('The sample didn’t load. Check your connection and try again.');
  return res.json();
}

export async function analyze(file) {
  if (!/\.csv$/i.test(file.name)) throw new Error('That isn’t a CSV. Most banks offer CSV next to PDF when you export a statement.');
  if (file.size > MAX) throw new Error('That file is over 4 MB. Export a shorter date range.');
  const body = new FormData();
  body.append('file', file);
  let res;
  try { res = await fetch('/api/v1/analyze', { method: 'POST', body }); }
  catch { throw new Error('Couldn’t reach the server. Check your connection and try again.'); }
  const data = await res.json().catch(() => null);
  if (res.ok && data?.transactions) return data;
  const detail = typeof data?.detail === 'string' ? data.detail : '';
  const missing = detail.match(/missing required columns: (.*)/)?.[1];
  if (missing) throw new Error(`Couldn’t find a column for ${missing}. The file needs a date, a description and an amount.`);
  throw new Error(detail || 'Something went wrong while reading that file. Try again in a moment.');
}

/* ---------- the weekly email ---------- */

async function call(method, path, body) {
  let res;
  try {
    res = await fetch(`/api/v1/reports/${path}`, {
      method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body && JSON.stringify(body),
    });
  } catch { throw new Error('Couldn’t reach the server. Check your connection and try again.'); }
  const data = await res.json().catch(() => null);
  if (res.ok) return data;
  const text = typeof data?.detail === 'string' ? data.detail : res.status === 422 ? 'That doesn’t look like an email address.' : 'Something went wrong. Try again in a moment.';
  throw Object.assign(new Error(text), { status: res.status });
}

export const mail = {
  available: () => call('GET', 'available').then((r) => r.available, () => false),
  subscribe: (email, report) => call('POST', 'subscribe', { email, report }),
  status: (key) => call('POST', 'status', { key }),
  update: (key, report) => call('PUT', 'current', { key, report }),
  stop: (key) => call('POST', 'stop', { key }),
  confirm: (token) => call('POST', 'confirm', { token }),
  unsubscribe: (token) => call('POST', `unsubscribe?token=${encodeURIComponent(token)}`),
};
