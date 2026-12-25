import * as api from './api.js';

// The link opens this page, and the button does the work. Mail scanners open
// links by themselves, so opening one must not confirm or cancel anything.
const $ = (id) => document.getElementById(id);
const [action, token] = location.hash.slice(1).split('=');
const steps = {
  confirm: {
    title: 'Send your weekly report to this address?',
    text: 'You’ll get one email on Mondays, only when there’s a new week to report. Every email has an unsubscribe link.',
    button: 'Confirm', run: () => api.mail.confirm(token),
    done: ['You’re set.', 'Your report arrives on Monday morning. To get the next one, open a newer statement in the browser you signed up with.'],
  },
  unsubscribe: {
    title: 'Stop the weekly report?',
    text: 'Your address and anything saved with it will be deleted.',
    button: 'Unsubscribe', run: () => api.mail.unsubscribe(token),
    done: ['You’re unsubscribed.', 'Your address is deleted, and no more emails will come.'],
  },
};

const show = (title, text) => { $('title').textContent = title; $('text').textContent = text; };
const step = token && steps[action];
if (step) {
  show(step.title, step.text);
  $('go').textContent = step.button;
  $('go').hidden = false;
  $('home').hidden = true;
  $('go').addEventListener('click', async () => {
    $('go').disabled = true;
    try {
      await step.run();
      show(...step.done);
      $('go').hidden = true;
      $('home').hidden = false;
    } catch (e) {
      show('That didn’t work.', e.message);
      $('go').textContent = 'Try again';
      $('go').disabled = false;
      $('go').hidden = e.status === 404;
      $('home').hidden = e.status !== 404;
    }
  });
}
