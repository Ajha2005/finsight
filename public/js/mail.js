import { mail as api } from './api.js';
import * as store from './store.js';
import { toTime } from './format.js';
import { summary, weekLabel } from './weeks.js';

const $ = (id) => document.getElementById(id);
let ready = null;
let open = null; // the statement on screen: { rows, isSample }
let server = null; // what the server holds: { confirmed, week_start }

function draw() {
  const saved = store.loadMail();
  const week = open && weekLabel(toTime(summary(open.rows, open.isSample).week_start));
  const covers = server?.week_start && weekLabel(toTime(server.week_start));
  $('mail-form').hidden = Boolean(saved);
  $('mail-stop').hidden = !saved;
  if (!saved) {
    $('mail-title').textContent = 'Get your week by email';
    $('mail-text').textContent = `On Monday, FinSight emails you the week of ${week}: what went out, the biggest payment and where most of it went. Open a newer statement here later, and the next Monday covers that one.`;
  } else if (!server?.confirmed) {
    $('mail-title').textContent = 'Check your inbox';
    $('mail-text').textContent = `We sent a link to ${saved.email}. Open it to confirm the address, or no report will come. It can land in spam.`;
    $('mail-stop').textContent = 'Cancel and delete my address';
  } else {
    $('mail-title').textContent = 'Monday emails are on';
    $('mail-text').textContent = covers ? `The next one goes to ${saved.email} and covers ${covers}. Each new statement you open here replaces that week’s summary.`
      : `They go to ${saved.email}. The last one has been sent, so open a newer statement to get the next.`;
    $('mail-stop').textContent = 'Stop the emails and delete my address';
  }
}

/** Run a server call for the saved sign-up, and forget the sign-up if the server has. */
async function sync(call) {
  const saved = store.loadMail();
  if (!saved) return;
  try { server = await call(saved.key); }
  catch (e) { if (e.status === 404) { store.clearMail(); server = null; } else $('mail-error').textContent = e.message; }
}

/** Show the section for the statement on screen, if this server can send emails. */
export async function showMail(rows, isSample) {
  open = { rows, isSample };
  $('mail-error').textContent = '';
  if (!(await ready)) return;
  await sync(api.status);
  draw();
  $('mail').hidden = false;
}

/** After a new upload, the next email covers the new statement. */
export async function updateMail() {
  const { rows, isSample } = open;
  if (!store.loadMail() || !(await ready)) return;
  await sync((key) => api.update(key, summary(rows, isSample)));
  draw();
}

export function startMail() {
  ready = api.available();
  $('mail-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const button = e.submitter ?? e.target.querySelector('button');
    const email = $('mail-address').value.trim();
    button.disabled = true;
    $('mail-error').textContent = '';
    try {
      const { key } = await api.subscribe(email, summary(open.rows, open.isSample));
      store.saveMail({ email, key });
      server = { confirmed: false };
      draw();
    } catch (err) { $('mail-error').textContent = err.message; }
    button.disabled = false;
  });
  $('mail-stop').addEventListener('click', async () => {
    const saved = store.loadMail();
    $('mail-stop').disabled = true;
    $('mail-error').textContent = '';
    try {
      if (saved) await api.stop(saved.key);
      store.clearMail();
      server = null;
      draw();
    } catch (err) { $('mail-error').textContent = err.message; }
    $('mail-stop').disabled = false;
  });
  // Confirming happens in another tab, so look again on the way back
  document.addEventListener('visibilitychange', async () => {
    if (document.hidden || !open || !store.loadMail() || server?.confirmed) return;
    await sync(api.status);
    draw();
  });
}
