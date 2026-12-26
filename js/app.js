// Decides which screen to show. Addresses after the "#":
//   #/            all groups          #/new, #/open, #/splitwise, #/backup, #/about
//   #/g/ID        one group           #/g/ID/settle, /add, /x/ID, /pay, /people, /share, /totals, /history, /repeats, /repeat/ID
//   #g=...        a group sent by somebody else

import { findLinkText } from './codec.js';
import { h, toast } from './dom.js';
import * as screens from './screens.js';
import { getGroup, onOtherTab } from './store.js';

const app = document.getElementById('app');
let current = 0;
let isForm = false;

async function build() {
  const shared = findLinkText(location.hash);
  if (shared) return screens.incomingLink(shared);
  const [page = '', id, part, item] = location.hash.replace(/^#\/?/, '').split('/');
  if (page === 'g') {
    const record = await getGroup(id);
    if (!record) return screens.missing();
    const make = { settle: screens.settle, add: screens.expenseForm, x: screens.expenseForm, pay: screens.paymentForm,
      people: screens.people, share: screens.share, history: screens.history, totals: screens.totals, repeats: screens.repeats, repeat: screens.changeRepeat }[part] ?? screens.expenses;
    return make(record, item);
  }
  return ({ new: screens.newGroup, open: screens.openShared, splitwise: screens.fromSplitwise, backup: screens.backup, about: screens.about }[page] ?? screens.home)();
}

async function show({ keepPlace = false } = {}) {
  const turn = ++current;
  let screen;
  try {
    screen = await build();
  } catch (error) {
    console.error(error);
    screen = screens.failed();
  }
  if (turn !== current) return;
  isForm = !!screen.form;
  app.replaceChildren(screen.el);
  document.title = screen.title ? `${screen.title} · Barabar` : 'Barabar: split group expenses offline';
  if (keepPlace) return;
  scrollTo(0, 0);
  const target = app.querySelector('[data-focus]') ?? app.querySelector('h1');
  if (target?.tagName === 'H1') target.tabIndex = -1;
  target?.focus({ preventScroll: true });
}

addEventListener('hashchange', () => show());
addEventListener('unhandledrejection', (event) => {
  console.error(event.reason);
  toast('That could not be saved. Close Barabar, open it again and retry.');
});
// A page that Safari kept frozen may be out of date when somebody comes back.
addEventListener('pageshow', (event) => event.persisted && !isForm && show({ keepPlace: true }));
// Expenses that repeat may have come due since yesterday.
let day = new Date().toDateString();
document.addEventListener('visibilitychange', () => {
  if (document.hidden || day === new Date().toDateString()) return;
  day = new Date().toDateString();
  if (!isForm) show({ keepPlace: true });
});
addEventListener('barabar:refresh', () => show({ keepPlace: true }));
// A change made in another tab. Don't redraw a form somebody is filling in.
onOtherTab(() => !isForm && show({ keepPlace: true }));
show();

if ('serviceWorker' in navigator) {
  const offer = (worker) => toast('A new version is ready.', { label: 'Update', run: () => worker.postMessage('update') });
  let hadWorker = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hadWorker) location.reload();
    hadWorker = true;
  });
  navigator.serviceWorker.register('sw.js').then((reg) => {
    if (reg.waiting && navigator.serviceWorker.controller) offer(reg.waiting);
    reg.addEventListener('updatefound', () => {
      const worker = reg.installing;
      worker.addEventListener('statechange', () => {
        if (worker.state === 'installed' && navigator.serviceWorker.controller) offer(worker);
      });
    });
  }).catch((error) => console.warn('Offline copy not saved', error));
}
