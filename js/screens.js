import { CATEGORIES, categoryName, categoryOf, guessCategory, lastChoice, readTotals } from './categories.js';
import {
  canUseLinks, findLinkText, fromFileText, fromLinkText, newGroupId, ReadError, toFileText, toLinkText
} from './codec.js';
import {
  fromOriginal, ID, isDate, isTooFarAhead, isUpi, latestEvents, makeEvent, MAX_ITEMS, mergeEvents, newId, paymentId, readBalances, readGroup, repeated, repeatId, settleUp, splitAmount, splitItems
} from './core.js';
import { field, h, toast, uid } from './dom.js';
import { explain, howOften, moneyIn } from './explain.js';
import { convert, currencyNames, decimalsOf, MAX_AMOUNT, parseRate, parseSum, toPlain, withCode } from './money.js';
import { changeRule, dueDates, EARLIEST, HOW_OFTEN, MAX_VERSIONS, nextDue } from './repeat.js';
import { OUTSIDER, readSplitwise, toEvents } from './splitwise.js';
import { allGroups, changeGroup, getGroup, keepData, lastBackup, noteBackup } from './store.js';

const LINK_LIMIT = 12000;
const QR_LIMIT = 1700;

const go = (path, replace = false) => (replace ? location.replace(`#/${path}`) : (location.hash = `/${path}`));
const refresh = () => dispatchEvent(new Event('barabar:refresh'));
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const money = (amount, currency) => moneyIn(currency)(amount);
const today = () => {
  const d = new Date();
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
};
const readNow = (r) => readGroup(r.events, today());
const showDate = (date) =>
  new Date(`${date}T12:00`).toLocaleDateString(undefined, {
    day: 'numeric', month: 'short', year: date.slice(0, 4) === today().slice(0, 4) ? undefined : 'numeric'
  });

// ---- Pieces used by several screens ----

const link = (path, text, cls) => h('a', { href: `#/${path}`, class: cls }, text);
const button = (text, onclick, cls = 'button', props = {}) => h('button', { type: 'button', class: cls, onclick, ...props }, text);

function page({ title, back, cover, tools, form = false, home = false }, ...body) {
  const top = h('header', { class: 'cover' },
    h('div', { class: 'cover-in' },
      h('div', { class: 'bar' },
        back !== undefined && h('a', { href: `#/${back}`, class: 'back', 'aria-label': 'Back',
          // A file opens its next screen at the same address, so going back changes nothing by itself.
          onclick: () => location.hash === `#/${back}` && refresh() }, '‹'),
        h('h1', {}, title), tools),
      cover));
  return { title: home ? '' : title, form, el: h('div', {}, top, h('main', { class: 'page' }, ...body)) };
}

/** Saves one change made on this phone and counts it as not sent yet. */
async function record(id, change) {
  const saved = await changeGroup(id, (g) => {
    const event = makeEvent(g.events, { ...change, by: g.me });
    return { ...g, events: [...g.events, event], unsent: (g.unsent || 0) + 1 };
  });
  keepData();
  return saved;
}

/** Everyone in the group, starting with the person who holds this phone. */
const meFirst = (r, group) => [...group.members.values()].sort((a, b) => isMe(r, b.id) - isMe(r, a.id));
const nameOf = (group, id) => group.members.get(id)?.name ?? 'Someone';
const isMe = (r, id) => r.me === id;
const nameOrYou = (r, group, id) => (isMe(r, id) ? 'You' : nameOf(group, id));

function balanceText(amount, currency) {
  if (!amount) return h('span', { class: 'even' }, 'All even');
  return amount > 0
    ? h('span', { class: 'gets' }, `You get back ${money(amount, currency)}`)
    : h('span', { class: 'owes' }, `You owe ${money(-amount, currency)}`);
}

function reasonText(error) {
  if (!(error instanceof ReadError)) return 'This could not be opened.';
  return {
    newer: 'This was made with a newer version of Barabar. Close the app, open it again while online, and retry.',
    oldbrowser: 'This browser is too old to open links. Update it, or ask for the group as a file.',
    notours: 'This is not a Barabar file or a Splitwise export.',
    toobig: 'This spreadsheet is too big for Barabar.',
    line: `Line ${error.line} of this spreadsheet can't be read, so nothing was added. Export it again and don't change it before you open it here.`
  }[error.message] ?? 'This link or file is damaged or was cut short. Ask for it to be sent again, as a file if the group is big.';
}

function download(text, name) {
  const a = h('a', { href: URL.createObjectURL(new Blob([text], { type: 'text/plain' })), download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}

const fileName = (name) => `barabar-${name.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 40) || 'group'}-${today()}.txt`;

/** Offers the phone's share sheet for a file, or saves it. False if closed. */
async function sendFile(text, name) {
  const file = new File([text], name, { type: 'text/plain' });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return true;
    } catch (error) {
      if (error.name === 'AbortError') return false;
    }
  }
  download(text, name);
  return true;
}

async function qrImage(text) {
  const { qrcode } = await import('../vendor/qrcode.mjs');
  const qr = qrcode(0, 'L');
  qr.addData(text, 'Byte');
  qr.make();
  return h('img', { class: 'qr', src: qr.createDataURL(4, 16), alt: 'QR code' });
}

function reveal(text, make) {
  const box = h('div');
  const el = h('details', { ontoggle: async () => {
    if (el.open && !box.childNodes.length) box.append(...[await make()].flat());
  } }, h('summary', {}, text), box);
  return el;
}

const SOURCE = 'https://github.com/peteti-avinash/barabar';
const website = (address, text) => h('a', { href: address, target: '_blank', rel: 'noreferrer' }, text);

// ---- All groups ----

const latestFirst = async () => (await allGroups()).sort((a, b) => (b.opened || 0) - (a.opened || 0));

export async function home() {
  const records = await latestFirst();
  const list = records.map((r) => {
    const group = readNow(r);
    const mine = r.me ? balanceText(readBalances(group).get(r.me) ?? 0, r.currency) : plural(group.members.size, 'person', 'people');
    return h('li', {}, h('a', { href: `#/g/${r.id}`, class: 'row' },
      h('span', { class: 'row-main' }, h('strong', {}, group.name), h('small', {}, plural(group.expenses.length, 'entry', 'entries'))),
      h('span', { class: 'row-side' }, mine)));
  });
  const changes = records.reduce((n, r) => n + r.events.length, 0);
  const backupDue = changes > 15 && Date.now() - lastBackup() > 14 * 864e5;
  return page({ title: 'Barabar', home: true, cover: h('p', { class: 'tagline' }, 'Shared costs, made even.') },
    records.length
      ? h('ul', { class: 'ledger' }, list)
      : h('div', { class: 'empty' },
          h('h2', {}, 'Start with a trip, a flat or a dinner'),
          h('p', {}, 'Write down who paid. Barabar works out who owes whom. It works without internet, needs no account and has no daily limit.'),
          h('p', {}, link('splitwise', 'Bring a group from Splitwise'))),
    backupDue && h('p', { class: 'hint' }, 'Your groups are only on this phone. ', link('backup', 'Save a backup')),
    h('div', { class: 'actions' },
      link('new', 'New group', 'button main'),
      link('open', 'Open a link or file', 'button')),
    h('p', { class: 'foot' }, link('backup', 'Backup'), link('about', 'About and privacy'), website(SOURCE, 'Source code')));
}

export function missing() {
  return page({ title: 'Group not found', back: '' },
    h('p', {}, 'This group is not on this phone. If somebody shared it with you, open their link again.'));
}

export function failed() {
  return page({ title: 'Something went wrong', back: '' },
    h('p', {}, 'Barabar could not read its storage. Close it and open it again. If that doesn\'t help, you may be in a private window, which can block it.'));
}

// ---- New group ----

export async function newGroup() {
  const usual = (await latestFirst())[0]?.currency ?? 'INR';
  const name = field('Group name', h('input', { maxlength: 60, autocomplete: 'off', placeholder: 'Goa trip', 'data-focus': true }));
  const currency = field('Currency', h('select', {}, currencyNames().map(({ code, name }) =>
    h('option', { value: code, selected: code === usual }, name === code ? code : `${name} (${code})`))),
    'For the balances of the whole group. Single expenses can be in another one.');
  const people = h('div', { class: 'names' });
  const addPerson = (label, focus) => {
    const input = h('input', { maxlength: 40, autocomplete: 'off', 'aria-label': label, placeholder: label });
    people.append(input);
    if (focus) input.focus();
  };
  addPerson('Your name');
  addPerson('Friend');
  addPerson('Friend');
  const problem = h('p', { class: 'problem', role: 'alert' });

  const save = async (event) => {
    event.preventDefault();
    const title = name.input.value.trim();
    name.say(title ? undefined : 'Give the group a name.', !title);
    if (!title) return name.input.focus();
    const inputs = [...people.children];
    const names = inputs.map((i) => i.value.trim());
    if (!names[0]) {
      problem.textContent = 'Write your own name in the first box.';
      return inputs[0].focus();
    }
    const given = names.filter(Boolean);
    if (new Set(given.map((n) => n.toLowerCase())).size < given.length) {
      problem.textContent = 'Two people have the same name. Add a letter to tell them apart.';
      return;
    }
    const events = [];
    events.push(makeEvent(events, { kind: 'g', value: { n: title } }));
    const ids = given.map((n) => {
      const id = newId(ID.item);
      events.push(makeEvent(events, { kind: 'm', id, value: { n } }));
      return id;
    });
    const id = newGroupId();
    await changeGroup(id, () => ({ id, currency: currency.input.value, events, me: ids[0], unsent: events.length, opened: Date.now() }));
    keepData();
    go(`g/${id}`, true);
  };

  return page({ title: 'New group', back: '', form: true },
    h('form', { onsubmit: save, novalidate: true }, name.el, currency.el,
      h('fieldset', {}, h('legend', {}, 'People'), people,
        button('Add another person', () => addPerson('Friend', true), 'quiet')),
      problem, h('button', { class: 'button main' }, 'Create group')),
    h('p', { class: 'foot' }, link('splitwise', 'Bring a group from Splitwise')));
}

// ---- One group ----

function groupPage(r, group, tab, ...body) {
  const mine = r.me && group.members.has(r.me) ? balanceText(readBalances(group).get(r.me), r.currency) : link(`g/${r.id}/people`, 'Which one are you?');
  const tabs = h('nav', { class: 'tabs', 'aria-label': 'Group' },
    h('a', { href: `#/g/${r.id}`, 'aria-current': tab === 'expenses' && 'page' }, 'Expenses'),
    h('a', { href: `#/g/${r.id}/settle`, 'aria-current': tab === 'settle' && 'page' }, 'Settle up'),
    h('a', { href: `#/g/${r.id}/people`, 'aria-current': tab === 'people' && 'page' }, 'People'));
  return page({ title: group.name, back: '', cover: [h('p', { class: 'standing' }, mine), tabs] }, ...body);
}

function sendBar(r) {
  return h('div', { class: 'dock' },
    link(`g/${r.id}/share`, r.unsent ? `Send ${plural(r.unsent, 'change')}` : 'Share', 'button'),
    link(`g/${r.id}/add`, 'Add expense', 'button main'));
}

export async function expenses(r) {
  const group = readNow(r);
  changeGroup(r.id, (g) => g && { ...g, opened: Date.now() }, { quiet: true }).catch(() => {});
  let month = '';
  const rows = group.expenses.flatMap((x) => {
    const heading = x.date.slice(0, 7);
    const isNew = heading !== month;
    month = heading;
    const payers = Object.keys(x.paid);
    const who = payers.length > 1 ? plural(payers.length, 'person', 'people') : nameOrYou(r, group, payers[0]);
    const receiver = Object.keys(x.split.v)[0];
    const share = splitAmount(x.amount, x.split, x.id).get(r.me) ?? 0;
    const net = (x.paid[r.me] ?? 0) - share;
    const effect = !r.me || x.repayment ? '' : net > 0 ? `you lent ${money(net, r.currency)}`
      : net < 0 ? `your share ${money(-net, r.currency)}` : share ? 'only yours' : 'not yours';
    return [
      isNew && h('li', { class: 'month' }, monthName(heading)),
      h('li', {}, h('a', { href: `#/g/${r.id}/x/${x.id}`, class: x.repayment ? 'row repaid' : 'row' },
        h('span', { class: 'row-main' },
          h('strong', {}, x.repayment ? `${who} paid ${isMe(r, receiver) ? 'you' : nameOf(group, receiver)}` : x.title),
          h('small', {}, `${showDate(x.date)}${x.rule ? ' · repeats' : ''}${x.repayment ? '' : ` · ${who} paid${x.original ? ` ${withCode(x.original.a, x.original.c)}` : ''}`}`)),
        h('span', { class: 'row-side' }, h('strong', {}, money(x.amount, r.currency)), h('small', {}, effect))))
    ];
  });
  const spent = group.expenses.reduce((sum, x) => sum + (x.repayment ? 0 : x.amount), 0);
  return groupPage(r, group, 'expenses',
    spent > 0 && h('a', { class: 'spent', href: `#/g/${r.id}/totals` }, h('span', {}, 'Spent together'), h('strong', {}, money(spent, r.currency)), h('span', {}, 'See totals')),
    rows.length ? h('ul', { class: 'ledger' }, rows)
      : h('div', { class: 'empty' }, h('h2', {}, 'No expenses yet'), h('p', {}, 'Add the first one, then share the group so everyone has it on their phone.')),
    (rows.length > 0 || group.rules.size > 0) && h('p', { class: 'foot' },
      running(group).length > 0 && link(`g/${r.id}/repeats`, 'Repeating expenses'), link(`g/${r.id}/history`, 'See all changes')),
    sendBar(r));
}

// ---- Add or edit an expense ----

const SEVERAL = 'several';
const MODES = [['eq', 'Equally'], ['sh', 'By shares'], ['ex', 'Exact'], ['it', 'By items']];

export const changeRepeat = (r, ruleId) => expenseForm(r, undefined, ruleId);

export function expenseForm(r, itemId, ruleId) {
  const group = readNow(r);
  const rule = ruleId && running(group).find((x) => x.id === ruleId);
  if (ruleId && !rule) return page({ title: 'Stopped', back: `g/${r.id}` }, h('p', {}, 'This expense no longer repeats. ', link(`g/${r.id}/history`, 'See all changes')));
  // A change that is still to come is changed itself, not the one before it.
  const now = rule?.rule.l.at(-1);
  const old = rule ? { title: now.n, amount: now.a, paid: now.p, split: now.s, category: now.c, date: now.d > today() ? now.d : rule.next }
    : itemId && group.expenses.find((x) => x.id === itemId);
  if (itemId && !old) return page({ title: 'Deleted', back: `g/${r.id}` }, h('p', {}, 'This entry was deleted. ', link(`g/${r.id}/history`, 'See all changes')));
  if (old?.repayment) return paymentForm(r, itemId);

  const id = ruleId ?? old?.id ?? newId(ID.item);
  // What was typed: in the other currency if there was one.
  const typed = old && { amount: old.original?.a ?? old.amount, currency: old.original?.c ?? r.currency,
    paid: old.original?.p ?? old.paid, split: old.original?.v ?? old.split.v };
  const people = meFirst(r, group).filter((m) => !m.hidden || typed?.split[m.id] || typed?.paid[m.id] || old?.items?.some(([, , who]) => who.includes(m.id)));
  const name = (m) => (isMe(r, m.id) ? `${m.name} (you)` : m.name);

  // A total that was only the items added up is left out, so that it follows them.
  const addedUp = !!old?.items && old.items.reduce((sum, [, n]) => sum + n, 0) === typed.amount;
  const amount = field('Amount', h('input', { class: 'amount', inputmode: 'decimal', autocomplete: 'off', placeholder: '0',
    value: old && !addedUp ? toPlain(typed.amount, typed.currency) : '', 'data-focus': !old, oninput: () => update() }));

  let foreign = !!old?.original;
  let inverse = !!old?.original?.i;
  const usedBefore = group.expenses.filter((x) => x.original).sort((a, b) => b.changed - a.changed).map((x) => x.original);
  const currency = field('Currency', h('select', { onchange: () => suggestRate() }, currencyNames().filter(({ code }) => code !== r.currency)
    .map(({ code, name }) => h('option', { value: code }, name === code ? code : `${code} (${name})`))));
  currency.input.value = old?.original?.c ?? usedBefore[0]?.c ?? (r.currency === 'EUR' ? 'USD' : 'EUR');
  const rate = field('Rate', h('input', { inputmode: 'decimal', autocomplete: 'off', value: old?.original?.r ?? '', oninput: () => update() }));
  const turn = button('', () => { inverse = !inverse; update(); }, 'quiet');
  const abroad = h('div', { class: 'abroad' }, h('div', { class: 'pair' }, currency.el, rate.el), turn);
  const toggle = button('', () => { foreign = !foreign; if (foreign && !rate.input.value) suggestRate(); else update(); }, 'quiet');
  /** Starts with the rate that was used last for this currency. */
  function suggestRate() {
    const last = usedBefore.find((o) => o.c === currency.input.value);
    rate.input.value = last?.r ?? '';
    inverse = !!last?.i;
    update();
  }
  const typedIn = () => (foreign ? currency.input.value : r.currency);
  const show = (n) => (foreign ? withCode(n, typedIn()) : money(n, r.currency));
  /** What the typed amount is in the group's currency, once the rate is there. */
  const worthOf = (total) => {
    const typedRate = foreign && parseRate(rate.input.value);
    if (!total || !foreign) return total;
    return typedRate ? convert(total, typedIn(), r.currency, typedRate, inverse) : null;
  };

  const title = field('What was it for?', h('input', { maxlength: 120, autocomplete: 'off', placeholder: 'Dinner', value: old?.title ?? '', oninput: () => suggestCategory() }));
  const payer = field('Who paid?', h('select', {}, people.map((m) => h('option', { value: m.id }, name(m)))));
  if (people.length > 1) payer.input.append(h('option', { value: SEVERAL }, 'Several people'));
  const payers = people.map((m) => m.id).filter((p) => typed?.paid[p]);
  payer.input.value = payers.length > 1 ? SEVERAL : old ? payers[0] : r.me && people.some((m) => m.id === r.me) ? r.me : people[0].id;
  const date = field('Date', h('input', { type: 'date', value: old?.date ?? today(), oninput: () => { date.say(); update(); } }));
  const often = field('Repeats', h('select', { onchange: () => update() }, !rule && h('option', { value: '' }, 'Never'),
    HOW_OFTEN.map(([value, text]) => h('option', { value }, text)),
    rule && !HOW_OFTEN.some(([value]) => value === now.q) && h('option', { value: now.q }, howOften(now.q))));
  if (rule) often.input.value = now.q;

  // Follows the title until somebody chooses.
  let chosen = old?.category;
  const category = field('Category', h('select', { onchange: (e) => { chosen = e.target.value; } }, CATEGORIES.map(([value, text]) => h('option', { value }, text))));
  const suggested = (what) => chosen ?? (old ? undefined : lastChoice(group.expenses, what)) ?? guessCategory(what);
  const suggestCategory = () => { category.input.value = categoryOf({ category: suggested(title.input.value) }); };
  suggestCategory();
  /** Nothing when it is clear from the title, so that older versions can still open the group. */
  const chosenCategory = (what) => (suggested(what) === guessCategory(what) ? {} : { c: suggested(what) });
  const mayRepeat = !itemId;
  /** The last date that has come already. Changes only count after it. */
  const past = rule && dueDates(group.rules.get(ruleId), today()).at(-1)?.date;

  let mode = old?.items ? 'it' : old?.split.m ?? 'eq';
  const values = {
    eq: new Map(people.map((m) => [m.id, old?.split.m === 'eq' ? !!old.split.v[m.id] : old ? true : !m.hidden])),
    sh: new Map(people.map((m) => [m.id, old?.split.m === 'sh' ? String(old.split.v[m.id] ?? 0) : '1'])),
    ex: new Map(people.map((m) => [m.id, old?.split.m === 'ex' && !old.items && typed.split[m.id] ? toPlain(typed.split[m.id], typed.currency) : '']))
  };

  const paidBy = new Map(people.map((m) => [m.id, payers.length > 1 && typed.paid[m.id] ? toPlain(typed.paid[m.id], typed.currency) : '']));
  const payerNote = h('p', { class: 'note', role: 'status' });
  const payerBox = h('fieldset', {}, h('legend', {}, 'Who paid how much?'),
    h('ul', { class: 'split' }, people.map((m) => {
      const inputId = uid();
      return h('li', {}, h('label', { for: inputId }, `${name(m)} paid`), h('input', { id: inputId, inputmode: 'decimal', class: 'small', autocomplete: 'off', placeholder: '0', value: paidBy.get(m.id),
        oninput: (e) => { paidBy.set(m.id, e.target.value); update(); } }));
    })), payerNote);
  payer.input.addEventListener('change', () => update());

  const rows = h('ul', { class: 'split' });
  const emptyItem = () => ({ name: '', price: '', who: new Set() });
  const items = old?.items?.map(([n, a, who]) => ({ name: n, price: toPlain(a, typed.currency), who: new Set(who) })) ?? [emptyItem()];
  const itemRows = h('ul', { class: 'items' });
  const itemBox = h('div', { class: 'bill' }, itemRows, button('Add item', () => {
    items.push(emptyItem());
    drawItems();
    itemRows.lastChild.querySelector('input').focus();
  }));
  const itemName = (item, n) => item.name.trim() || `item ${n + 1}`;

  function drawItems() {
    itemRows.replaceChildren(...items.map((item, n) => {
      const price = h('input', { inputmode: 'decimal', class: 'small', autocomplete: 'off', placeholder: '0', 'aria-label': `Price of item ${n + 1}`, value: item.price,
        oninput: (e) => { item.price = e.target.value; update(); } });
      const who = people.map((m) => {
        const inputId = uid();
        const box = h('input', { type: 'checkbox', id: inputId, checked: item.who.has(m.id),
          onchange: (e) => { item.who[e.target.checked ? 'add' : 'delete'](m.id); update(); } });
        return { id: m.id, box, el: [box, h('label', { for: inputId }, m.name)] };
      });
      const everyone = button('Everyone', () => {
        const here = who.filter(({ id: m }) => !group.members.get(m).hidden);
        const all = here.every(({ box }) => box.checked);
        for (const { id: m, box } of here) {
          box.checked = !all;
          item.who[all ? 'delete' : 'add'](m);
        }
        update();
      }, 'chip');
      return h('li', {},
        h('div', { class: 'item' },
          h('input', { maxlength: 60, autocomplete: 'off', placeholder: `Item ${n + 1}`, 'aria-label': `Name of item ${n + 1}`, value: item.name, oninput: (e) => { item.name = e.target.value; update(); } }),
          price,
          button('×', () => {
            items.splice(n, 1);
            if (!items.length) items.push(emptyItem());
            drawItems();
            itemRows.children[Math.min(n, items.length - 1)].querySelector('input').focus();
          }, 'quiet', { 'aria-label': `Remove item ${n + 1}` })),
        h('div', { class: 'chips', role: 'group', 'aria-label': `Who had item ${n + 1}?` }, people.length > 2 && everyone, who.map(({ el }) => el)));
    }));
    update();
  }
  const splitNote = h('p', { class: 'note', role: 'status' });
  let shares = new Map();

  function drawRows() {
    shares = new Map();
    itemBox.hidden = mode !== 'it';
    if (mode === 'it') {
      rows.replaceChildren(...people.map((m) => {
        const result = h('span', { class: 'result' });
        shares.set(m.id, result);
        return h('li', {}, h('span', { class: 'name' }, name(m)), result);
      }));
      return drawItems();
    }
    rows.replaceChildren(...people.map((m) => {
      const inputId = uid();
      const result = h('span', { class: 'result' });
      shares.set(m.id, result);
      const input = mode === 'eq'
        ? h('input', { type: 'checkbox', id: inputId, checked: values.eq.get(m.id), onchange: (e) => { values.eq.set(m.id, e.target.checked); update(); } })
        : h('input', { id: inputId, inputmode: mode === 'sh' ? 'numeric' : 'decimal', class: 'small', autocomplete: 'off', placeholder: '0', value: values[mode].get(m.id),
            oninput: (e) => { values[mode].set(m.id, e.target.value); update(); } });
      return h('li', {}, mode === 'eq' ? [input, h('label', { for: inputId }, name(m)), result] : [h('label', { for: inputId }, name(m)), input, mode === 'sh' && result]);
    }));
    update();
  }

  /** Amounts typed for each person, or the reason why they can't be saved. */
  function readExact(entered, total, none) {
    const v = {};
    for (const m of people) {
      const value = entered.get(m.id);
      if (/^[0.,\s]*$/.test(value)) continue;
      const n = parseSum(value, typedIn());
      if (!n) return { reason: `Check the amount for ${m.name}.` };
      v[m.id] = n;
    }
    if (!Object.keys(v).length) return { reason: none };
    const left = total ? total - Object.values(v).reduce((a, b) => a + b, 0) : 0;
    if (left) return { reason: left > 0 ? `${show(left)} still to assign.` : `${show(-left)} too much assigned.` };
    return { v };
  }

  /** The items that were filled in. A row that is still empty doesn't count. */
  const filled = () => items.map((item, row) => ({ ...item, row, label: itemName(item, row), n: parseSum(item.price, typedIn()) }))
    .filter(({ name: text, price, who }) => text.trim() || price.trim() || who.size);
  const itemsTotal = () => filled().reduce((sum, { n }) => sum + (n ?? 0), 0);
  /** Without a typed amount, a bill comes to what its items add up to. */
  const readAmount = () => {
    const text = amount.input.value.trim();
    return !text && mode === 'it' ? itemsTotal() <= MAX_AMOUNT && itemsTotal() : parseSum(text, typedIn());
  };

  function readItems(total) {
    const lines = filled();
    if (!lines.length) return { reason: 'Write down what was on the bill.' };
    if (lines.length > MAX_ITEMS) return { reason: `One bill can have ${MAX_ITEMS} items. Put the others in another expense.` };
    for (const { row, label, n, who } of lines) {
      if (!n) return { reason: `Write the price of ${label}.`, wrong: itemRows.children[row].querySelector('.small') };
      if (!who.size) return { reason: `Choose who had ${label}.`, wrong: itemRows.children[row].querySelector('.chips input') };
    }
    const list = lines.map(({ name: text, n, who }) => [text.trim(), n, [...who].sort()]);
    const extra = total ? total - itemsTotal() : 0;
    const note = !extra ? '' : extra > 0 ? `${show(extra)} more than the items, such as tax or a tip. Everybody pays a part of it that fits what they had.`
      : `${show(-extra)} less than the items. This counts as a discount for everybody.`;
    return { v: total ? splitItems(total, list, id) : {}, items: list, note };
  }

  /** The split as it would be saved, or the reason why it can't be. */
  function readSplit(total) {
    if (mode === 'it') return readItems(total);
    const none = 'Choose at least one person to split it with.';
    if (mode === 'ex') return readExact(values.ex, total, none);
    const v = {};
    for (const m of people) {
      const value = values[mode].get(m.id);
      if (mode === 'eq' && value) v[m.id] = 1;
      if (mode === 'sh' && value.trim() && value.trim() !== '0') {
        if (!/^\d{1,4}$/.test(value.trim())) return { reason: `Shares are whole numbers, such as 1 or 2. Check ${m.name}.` };
        v[m.id] = Number(value);
      }
    }
    return Object.keys(v).length ? { v } : { reason: none };
  }

  function update() {
    const text = amount.input.value.trim();
    const total = readAmount();
    const worth = worthOf(total);
    const wrong = !!text && !total && !isUnfinished(text);
    amount.say(total ? `${show(total)}${foreign && worth ? ` = ${money(worth, r.currency)}` : ''}${text ? '' : ', the items added up'}` : wrong ? 'Check this amount.' : undefined, wrong);
    // Rates change, so somebody has to look at every expense in another currency.
    often.el.hidden = !mayRepeat || foreign || mode === 'it';
    toggle.hidden = repeats();
    picker.querySelectorAll('[value=it], [data-mode=it]').forEach((el) => { el.hidden = repeats(); });
    date.el.querySelector('label').textContent = rule ? 'Changes from' : repeats() ? 'First date' : 'Date';
    const valid = isDate(date.input.value);
    const after = repeats() && valid && nextDue({ l: [timed({}).l.at(-1)] }, date.input.value).date;
    often.say(after ? `The one after that is on ${showDate(after)}.` : undefined);
    if (rule && valid && !date.el.classList.contains('wrong')) {
      date.say(rule.next < date.input.value ? `It still comes on ${showDate(rule.next)} as before. To skip that, stop it and add a new one.` : undefined);
    }
    abroad.hidden = !foreign;
    toggle.textContent = foreign ? `Back to ${r.currency}` : 'Other currency';
    const [one, other] = inverse ? [r.currency, currency.input.value] : [currency.input.value, r.currency];
    rate.el.querySelector('label').textContent = `1 ${one} in ${other}`;
    turn.textContent = `Type 1 ${other} in ${one} instead`;
    const oddRate = !!rate.input.value.trim() && !parseRate(rate.input.value);
    rate.say(oddRate ? 'Check this rate.' : undefined, oddRate);
    const { v, reason, note } = readSplit(total);
    // Items are shown the way the bill has them, the other splits in the group's currency.
    const parts = !v || !worth || reason ? new Map() : mode === 'it' ? new Map(Object.entries(v))
      : splitAmount(worth, { m: mode, v }, repeats() ? repeatId(id, date.input.value) : id);
    for (const [person, el] of shares) el.textContent = !parts.has(person) ? '' : mode === 'it' ? show(parts.get(person)) : money(parts.get(person), r.currency);
    splitNote.textContent = reason ?? note ?? '';
    splitNote.className = 'note';
    payerBox.hidden = payer.input.value !== SEVERAL;
    payerNote.textContent = payerBox.hidden ? '' : readPaid(total).reason ?? '';
    payerNote.className = 'note';
  }

  const repeats = () => mayRepeat && !foreign && mode !== 'it' && !!often.input.value;
  /** The rule with these costs, from the date in the form. */
  const timed = (costs) => {
    const version = { ...costs, d: date.input.value, q: often.input.value };
    return rule ? changeRule(group.rules.get(ruleId), version) : { l: [version] };
  };

  const readPaid = (total) => (payer.input.value === SEVERAL
    ? readExact(paidBy, total, 'Write down what each person paid.')
    : { v: { [payer.input.value]: total } });

  const picker = h('div', { class: 'modes' }, MODES.map(([value, text]) => {
    const inputId = uid();
    return [h('input', { type: 'radio', name: 'mode', id: inputId, value, checked: value === mode, onchange: () => changeMode(value) }), h('label', { for: inputId, 'data-mode': value }, text)];
  }));

  function changeMode(value) {
    if (mode === 'it' && !amount.input.value.trim() && itemsTotal()) amount.input.value = toPlain(itemsTotal(), typedIn());
    mode = value;
    drawRows();
  }

  const save = async (event) => {
    event.preventDefault();
    const total = readAmount();
    if (!total) {
      amount.say('Enter an amount, such as 250 or 99.50.', true);
      return amount.input.focus();
    }
    if (!worthOf(total)) {
      rate.say(parseRate(rate.input.value) ? `Check the rate. This is too small or too big in ${r.currency}.` : 'Enter the exchange rate, such as 98.5.', true);
      return rate.input.focus();
    }
    const what = title.input.value.trim();
    title.say(what ? undefined : 'Say what it was for.', !what);
    if (!what) return title.input.focus();
    date.say(isDate(date.input.value) ? undefined : 'Choose a date.', !isDate(date.input.value));
    if (!isDate(date.input.value)) return date.input.focus();
    const tooEarly = !repeats() ? '' : date.input.value < EARLIEST ? `Choose a date after ${showDate(EARLIEST)}.`
      : past && date.input.value <= past ? `Choose a date after ${showDate(past)}. You can change earlier ones one by one.` : '';
    if (tooEarly) {
      date.say(tooEarly, true);
      return date.input.focus();
    }
    const paid = readPaid(total);
    if (paid.reason) {
      payerNote.className = 'problem';
      payerNote.textContent = paid.reason;
      return payerBox.querySelector('input').focus();
    }
    const { v, reason, wrong, items: list } = readSplit(total);
    if (reason) {
      splitNote.className = 'problem';
      splitNote.textContent = reason;
      // A long bill hides the reason, which stands below the items.
      if (mode === 'it') toast(reason);
      return (wrong ?? (mode === 'it' ? itemRows : rows).querySelector('input')).focus();
    }
    const split = { m: list ? 'ex' : mode, v };
    const costs = foreign
      ? fromOriginal({ c: typedIn(), a: total, r: parseRate(rate.input.value), i: inverse }, { id, currency: r.currency, paid: paid.v, split })
      : { a: total, p: paid.v, s: split };
    if (repeats()) {
      const value = timed({ n: what, a: costs.a, p: costs.p, s: costs.s, ...chosenCategory(what) });
      if (value.l.length > MAX_VERSIONS) return void toast('This was changed too often. Stop it and add it again.');
      await record(r.id, { kind: 'r', id, value });
      go(rule ? `g/${r.id}/repeats` : `g/${r.id}`, true);
      if (date.input.value > today()) toast(`${what} ${rule ? 'changes' : 'starts'} on ${showDate(date.input.value)}.`);
      return;
    }
    await record(r.id, { kind: 'x', id, value: { n: what, a: costs.a, d: date.input.value, p: costs.p, s: costs.s, ...(costs.o && { o: costs.o }), ...(list && { i: list }), ...chosenCategory(what) } });
    go(`g/${r.id}`, true);
  };

  drawRows();
  return page({ title: rule ? 'Change repeating expense' : old ? 'Edit expense' : 'Add expense', back: rule ? `g/${r.id}/repeats` : `g/${r.id}`, form: true },
    old?.rule && h('p', { class: 'hint' }, 'This expense repeats. Here you change only this one. ', running(group).some((x) => x.id === old.rule) && link(`g/${r.id}/repeats`, 'Change or stop the others')),
    rule && h('p', { class: 'hint' }, 'Expenses before the date below stay as they are.'),
    h('form', { onsubmit: save, novalidate: true }, h('div', { class: 'cost' }, amount.el, h('div', { class: 'tools' }, signs(amount.input), toggle), abroad), title.el, h('div', { class: 'pair' }, payer.el, date.el), payerBox,
      h('fieldset', {}, h('legend', {}, 'Split'), picker, itemBox, rows, splitNote), h('div', { class: 'pair' }, category.el, often.el),
      h('button', { class: 'button main' }, old ? 'Save changes' : 'Add expense'),
      old && !rule && deleteButton(r, id)));
}

/** Keys for sums, because the number pad of a phone has none. */
function signs(input) {
  const insert = (sign) => {
    input.focus();
    input.setRangeText(sign, input.selectionStart, input.selectionEnd, 'end');
    input.dispatchEvent(new Event('input'));
  };
  return h('div', { class: 'signs', role: 'group', 'aria-label': 'Calculate' }, [['+', 'Plus'], ['−', 'Minus'], ['×', 'Times'], ['÷', 'Divided by']].map(([sign, label]) =>
    // Taking the press here keeps the keyboard open.
    button(sign, () => insert(sign), 'sign', { 'aria-label': label, onpointerdown: (e) => e.preventDefault() })));
}
const isUnfinished = (text) => /[-+×÷*/xX−]\s*$/.test(text);

function deleteButton(r, id) {
  return button('Delete', async () => {
    const before = readNow(r).expenses.find((x) => x.id === id);
    await record(r.id, { kind: 'x', id, value: null });
    go(`g/${r.id}`, true);
    toast(before.rule ? 'Only this one was deleted.' : 'Deleted.', { label: 'Undo', run: async () => {
      await record(r.id, { kind: 'x', id, value: toValue(before) });
      refresh();
    } });
  }, 'quiet danger');
}

const toValue = (x) => ({ n: x.title, a: x.amount, d: x.date, p: x.paid, s: x.split, ...(x.repayment && { r: 1 }), ...(x.original && { o: x.original }), ...(x.items && { i: x.items }), ...(x.category && { c: x.category }) });
const payment = (from, to, amount, date) => ({ n: 'Payment', a: amount, d: date, p: { [from]: amount }, s: { m: 'ex', v: { [to]: amount } }, r: 1 });

// ---- Expenses that repeat ----

/** The ones that have not been stopped, the next to come first. */
const running = (group) => [...group.rules].flatMap(([id, rule]) => {
  const next = nextDue(rule, today());
  return next ? { id, rule, now: next.version, next: next.date } : [];
}).sort((a, b) => (a.next < b.next ? -1 : a.next > b.next ? 1 : a.id < b.id ? -1 : 1));

export function repeats(r) {
  const group = readNow(r);
  const cards = running(group).map(({ id, rule, now, next }) => {
    const stop = async () => {
      await record(r.id, { kind: 'r', id, value: { l: rule.l, u: today() } });
      refresh();
      toast(`${now.n} no longer repeats.`, { label: 'Undo', run: async () => { await record(r.id, { kind: 'r', id, value: rule }); refresh(); } });
    };
    const payers = Object.keys(now.p);
    const who = payers.length > 1 ? plural(payers.length, 'person', 'people') : nameOrYou(r, group, payers[0]);
    const between = Object.keys(now.s.v).map((m) => nameOf(group, m)).join(', ');
    const later = rule.l.slice(rule.l.indexOf(now) + 1).map((v) => `From ${showDate(v.d)}: ${v.n}, ${money(v.a, r.currency)}.`);
    return h('li', { class: 'payment' },
      h('p', {}, h('strong', {}, `${now.n}, ${money(now.a, r.currency)}`)),
      h('p', {}, `${howOften(now.q)}, next on ${showDate(next)}. ${who} paid, for ${between}.`),
      later.length > 0 && h('p', {}, later.join(' ')),
      h('div', { class: 'actions' }, link(`g/${r.id}/repeat/${id}`, 'Change', 'button'), button('Stop', stop)));
  });
  return page({ title: 'Repeating expenses', back: `g/${r.id}` },
    h('p', {}, 'These are added by themselves on every phone that has this group. You only need to send the group again after you change or stop one.'),
    cards.length ? h('ul', { class: 'payments' }, cards) : h('p', {}, 'Nothing repeats now. To start one, add an expense and choose how often it repeats.'));
}

// ---- Totals ----

const monthName = (month) => new Date(`${month}-15T12:00`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
const monthsBetween = (a, b) => (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + Number(b.slice(5, 7)) - Number(a.slice(5, 7)) + 1;

export function totals(r) {
  const group = readNow(r);
  const spent = group.expenses.filter((x) => !x.repayment);
  const months = [...new Set(spent.map((x) => x.date.slice(0, 7)))];
  const show = (n) => money(n, r.currency);
  const body = h('div', { class: 'totals' });
  const time = field('Time', h('select', { onchange: () => draw() }, h('option', { value: '' }, 'Everything'),
    months.map((month) => h('option', { value: month }, monthName(month)))));

  function draw() {
    const month = time.input.value;
    const { total, people: each, categories } = readTotals(spent.filter((x) => x.date.startsWith(month)));
    const span = month ? 1 : monthsBetween(months.at(-1), months[0]);
    const mine = each.get(r.me)?.share ?? 0;
    const figure = (label, n) => h('li', {}, h('span', {}, label), h('strong', {}, show(n)), span > 1 && h('small', {}, `about ${show(roundTo(n / span))} a month`));
    body.replaceChildren(
      h('ul', { class: 'figures' }, figure('Spent together', total), r.me && figure('Your share', mine)),
      h('h2', {}, 'By category'),
      h('ul', { class: 'categories' }, categories.map(({ code, total: n, shares, expenses: list }) => {
        const bar = h('span', { class: 'part' });
        bar.style.width = `${(n / categories[0].total) * 100}%`;
        return h('li', {}, h('details', {},
          h('summary', {}, h('span', { class: 'who' }, categoryName(code)), h('strong', {}, show(n)),
            h('span', { class: 'track', 'aria-hidden': 'true' }, bar),
            r.me && h('small', {}, shares.get(r.me) ? `your share ${show(shares.get(r.me))}` : 'not yours')),
          h('ul', { class: 'found' }, list.map((x) => h('li', {}, link(`g/${r.id}/x/${x.id}`, x.title), h('span', {}, showDate(x.date)), h('span', {}, show(x.amount)))))));
      })),
      h('h2', {}, 'By person'),
      h('table', {}, h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, 'Name'), h('th', { scope: 'col' }, 'Paid'), h('th', { scope: 'col' }, 'Share'))),
        h('tbody', {}, meFirst(r, group).filter((m) => each.has(m.id)).map((m) => h('tr', {},
          h('th', { scope: 'row' }, nameOrYou(r, group, m.id)), h('td', {}, show(each.get(m.id).paid)), h('td', {}, show(each.get(m.id).share)))))));
  }
  const roundTo = (n) => Math.round(n / 10 ** decimalsOf(r.currency)) * 10 ** decimalsOf(r.currency);
  if (spent.length) draw();
  return page({ title: 'Totals', back: `g/${r.id}` },
    spent.length ? [months.length > 1 && time.el, body, h('p', { class: 'note' }, 'Payments between people are not counted. To move an expense to another category, open it and choose one.')]
      : h('p', {}, 'Nothing was spent yet.'));
}

// ---- Settle up ----

export function settle(r) {
  const group = readNow(r);
  const balances = readBalances(group);
  const most = Math.max(1, ...[...balances.values()].map(Math.abs));
  const chart = meFirst(r, group).filter((m) => !m.hidden || balances.get(m.id)).map((m) => {
    const n = balances.get(m.id);
    const bar = h('span', { class: n > 0 ? 'fill gets' : 'fill owes' });
    bar.style.width = `${(Math.abs(n) / most) * 50}%`;
    return h('li', {},
      h('span', { class: 'who' }, nameOrYou(r, group, m.id)),
      h('span', { class: n > 0 ? 'gets' : n < 0 ? 'owes' : 'even' }, n > 0 ? `${isMe(r, m.id) ? 'get' : 'gets'} back ${money(n, r.currency)}` : n < 0 ? `${isMe(r, m.id) ? 'owe' : 'owes'} ${money(-n, r.currency)}` : 'even'),
      h('span', { class: 'track', 'aria-hidden': 'true' }, n !== 0 && bar));
  });

  const payments = settleUp(balances).map(({ from, to, amount }) => {
    const target = group.members.get(to);
    const paid = async () => {
      const id = paymentId(r.events, { from, to, amount });
      await record(r.id, { kind: 'x', id, value: payment(from, to, amount, today()) });
      refresh();
      toast('Payment written down.', { label: 'Undo', run: async () => { await record(r.id, { kind: 'x', id, value: null }); refresh(); } });
    };
    return h('li', { class: 'payment' },
      h('p', {}, h('strong', {}, nameOrYou(r, group, from)), isMe(r, from) ? ' pay ' : ' pays ', h('strong', {}, isMe(r, to) ? 'you' : nameOf(group, to)), ' ', h('strong', {}, money(amount, r.currency))),
      r.currency === 'INR' && isMe(r, from) && (target?.upi ? upiPay(target, amount, group.name)
        : h('p', { class: 'note' }, `Add ${nameOf(group, to)}'s UPI ID under People to pay from here.`)),
      button('Mark as paid', paid));
  });

  return groupPage(r, group, 'settle',
    h('ul', { class: 'balances' }, chart),
    h('h2', {}, payments.length ? 'Payments that make it even' : 'Everyone is even'),
    payments.length ? h('ul', { class: 'payments' }, payments) : h('p', {}, 'Nobody owes anything.'),
    h('p', { class: 'foot' }, link(`g/${r.id}/pay`, 'Write down another payment')),
    sendBar(r));
}

function upiPay(target, amount, groupName) {
  const url = `upi://pay?pa=${target.upi}&pn=${encodeURIComponent(target.name)}&am=${toPlain(amount, 'INR')}&cu=INR&tn=${encodeURIComponent(groupName.slice(0, 40))}`;
  return h('div', {},
    h('p', { class: 'note' }, `UPI ID: ${target.upi}. Check that the name in your UPI app is right before you pay.`),
    h('a', { href: url, class: 'button main' }, 'Open UPI app'),
    reveal('Show a QR code instead', () => qrImage(url)));
}

export function paymentForm(r, itemId) {
  const group = readNow(r);
  const old = itemId && group.expenses.find((x) => x.id === itemId);
  const id = old?.id ?? newId(ID.item);
  const options = () => meFirst(r, group).map((m) => h('option', { value: m.id }, isMe(r, m.id) ? `${m.name} (you)` : m.name));
  const from = field('Who paid?', h('select', {}, options()));
  const to = field('Who got the money?', h('select', {}, options()));
  const ids = [...group.members.keys()];
  from.input.value = old ? Object.keys(old.paid)[0] : r.me || ids[0];
  to.input.value = old ? Object.keys(old.split.v)[0] : ids.find((i) => i !== from.input.value) ?? ids[0];
  const amount = field('Amount', h('input', { class: 'amount', inputmode: 'decimal', autocomplete: 'off', placeholder: '0', value: old ? toPlain(old.amount, r.currency) : '', 'data-focus': !old,
    oninput: () => {
      const n = parseSum(amount.input.value, r.currency);
      amount.say(n ? money(n, r.currency) : undefined);
    } }));
  const date = field('Date', h('input', { type: 'date', value: old?.date ?? today() }));
  const save = async (event) => {
    event.preventDefault();
    const n = parseSum(amount.input.value, r.currency);
    if (!n) {
      amount.say('Enter an amount, such as 250 or 99.50.', true);
      return amount.input.focus();
    }
    const same = from.input.value === to.input.value;
    to.say(same ? 'Choose two different people.' : undefined, same);
    if (same) return to.input.focus();
    if (!isDate(date.input.value)) return date.say('Choose a date.', true);
    await record(r.id, { kind: 'x', id, value: payment(from.input.value, to.input.value, n, date.input.value) });
    go(`g/${r.id}/settle`, true);
  };
  return page({ title: old ? 'Edit payment' : 'Write down a payment', back: `g/${r.id}/settle`, form: true },
    h('form', { onsubmit: save, novalidate: true }, h('div', { class: 'cost' }, amount.el, signs(amount.input)), from.el, to.el, date.el,
      h('button', { class: 'button main' }, 'Save payment'), old && deleteButton(r, id)));
}

// ---- People and group settings ----

export function people(r) {
  const group = readNow(r);
  const balances = readBalances(group);
  const taken = (name, except) => [...group.members.values()].some((m) => m.id !== except && m.name.toLowerCase() === name.toLowerCase());

  const cards = meFirst(r, group).map((m) => {
    const name = field('Name', h('input', { maxlength: 40, value: m.name, autocomplete: 'off' }));
    const upi = field('UPI ID', h('input', { maxlength: 120, value: m.upi, autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', placeholder: 'name@bank' }), 'Everyone in the group can see this.');
    const store = (extra) => ({ n: name.input.value.trim(), ...(upi.input.value.trim() && { u: upi.input.value.trim() }), ...(m.hidden && { h: 1 }), ...extra });
    const save = async (event) => {
      event.preventDefault();
      const n = name.input.value.trim();
      const wrongName = !n ? 'Write a name.' : taken(n, m.id) ? 'Somebody else has this name.' : '';
      name.say(wrongName || undefined, !!wrongName);
      const wrongUpi = upi.input.value.trim() && !isUpi(upi.input.value.trim());
      upi.say(wrongUpi ? 'A UPI ID looks like name@bank.' : undefined, !!wrongUpi);
      if (wrongName || wrongUpi) return;
      await record(r.id, { kind: 'm', id: m.id, value: store() });
      refresh();
      toast('Saved.');
    };
    const hide = async () => {
      const value = { n: m.name, ...(m.upi && { u: m.upi }), ...(!m.hidden && { h: 1 }) };
      await record(r.id, { kind: 'm', id: m.id, value });
      refresh();
      const still = !m.hidden && running(group).filter(({ rule }) => { const { p, s } = rule.l.at(-1); return p[m.id] || s.v[m.id]; }).map(({ now }) => now.n);
      if (still.length) toast(`${m.name} is still part of ${still.join(', ')}, which repeats.`, { label: 'Change', run: () => go(`g/${r.id}/repeats`) });
    };
    return h('li', {}, h('details', {},
      h('summary', {}, h('strong', {}, m.name), isMe(r, m.id) && ' (you)', m.hidden && h('small', {}, ' · left the group')),
      h('form', { onsubmit: save, novalidate: true }, name.el, r.currency === 'INR' && upi.el,
        h('div', { class: 'actions' }, h('button', { class: 'button' }, 'Save'),
          !isMe(r, m.id) && button('This is me', async () => { await changeGroup(r.id, (g) => ({ ...g, me: m.id })); refresh(); }, 'quiet'),
          !isMe(r, m.id) && button(m.hidden ? 'Back in the group' : 'Has left the group', hide, 'quiet')),
        !m.hidden && balances.get(m.id) !== 0 && h('p', { class: 'note' }, 'Marking someone as left keeps their expenses and what they owe.'))));
  });

  const added = field('Add a person', h('input', { maxlength: 40, autocomplete: 'off', placeholder: 'Name' }));
  const add = async (event) => {
    event.preventDefault();
    const n = added.input.value.trim();
    const wrong = !n ? 'Write a name.' : taken(n) ? 'Somebody already has this name.' : '';
    if (wrong) return added.say(wrong, true);
    await record(r.id, { kind: 'm', id: newId(ID.item), value: { n } });
    refresh();
  };

  const rename = field('Group name', h('input', { maxlength: 60, value: group.name, autocomplete: 'off' }));
  const saveName = async (event) => {
    event.preventDefault();
    const n = rename.input.value.trim();
    if (!n) return rename.say('Give the group a name.', true);
    await record(r.id, { kind: 'g', value: { n } });
    refresh();
  };

  const remove = h('div', {}, button('Delete group from this phone', () => {
    remove.replaceChildren(
      h('p', {}, 'This deletes the group from this phone only. Without a backup or a link from a friend it can\'t be brought back.'),
      h('div', { class: 'actions' }, button('Delete it', async () => { await changeGroup(r.id, () => null); go('', true); toast('Group deleted from this phone.'); }, 'button danger'),
        button('Keep it', refresh)));
    remove.querySelector('button').focus();
  }, 'quiet danger'));

  return groupPage(r, group, 'people',
    !r.me && h('p', { class: 'hint' }, 'Open your own name and choose “This is me” to see what you owe.'),
    h('ul', { class: 'people' }, cards),
    h('form', { onsubmit: add, novalidate: true, class: 'inline' }, added.el, h('button', { class: 'button' }, 'Add')),
    h('form', { onsubmit: saveName, novalidate: true, class: 'inline' }, rename.el, h('button', { class: 'button' }, 'Rename')),
    remove);
}

// ---- Sending ----

export async function share(r) {
  const group = readNow(r);
  const url = canUseLinks() ? `${location.origin}${location.pathname}#g=${await toLinkText(r)}` : '';
  const message = `${group.name}: open this to see the expenses and add yours.\n${url}`;
  const fits = url && url.length <= LINK_LIMIT;
  const sent = () => changeGroup(r.id, (g) => ({ ...g, unsent: Math.max(0, (g.unsent || 0) - (r.unsent || 0)) }));

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(message);
      await sent();
      toast('Copied. Paste it into your group chat.');
    } catch {
      box.hidden = false;
      box.select();
    }
  };
  const box = h('textarea', { hidden: true, readonly: true, rows: 4, 'aria-label': 'Link to copy', value: message });
  const shareLink = async () => {
    try {
      await navigator.share({ text: message });
      await sent();
      go(`g/${r.id}`, true);
    } catch (error) {
      if (error.name !== 'AbortError') copy();
    }
  };
  const shareFile = async () => {
    if (await sendFile(toFileText([r]), fileName(group.name))) await sent();
  };

  return page({ title: 'Share', back: `g/${r.id}` },
    h('p', {}, 'Others get your changes when they open what you send. Send it again after you add something, and open what they send back. Barabar joins both sides. If two people changed the same entry, one version is kept, the same one on every phone.'),
    h('div', { class: 'actions' },
      fits && navigator.share && button('Send link', shareLink, 'button main'),
      fits && button('Copy link', copy, navigator.share ? 'button' : 'button main'),
      button(fits ? 'Send as a file' : 'Send file', shareFile, fits ? 'button' : 'button main')),
    box,
    !fits && h('p', { class: 'note' }, `This ${url ? 'group is too big' : 'browser is too old'} for a link, so it goes as a file. The other person opens it in Barabar under “Open a link or file”.`),
    fits && url.length <= QR_LIMIT && reveal('Show a QR code', async () => [await qrImage(url), h('p', { class: 'note' }, 'Point the other phone\'s camera at it.')]),
    h('p', { class: 'hint' }, 'Anyone who has the link can read this group, so send it only to people in it. The expenses are inside the link itself and are not stored on any website.'));
}

// ---- Receiving ----

export async function incomingLink(text) {
  try {
    return await incoming(await fromLinkText(text));
  } catch (error) {
    if (!(error instanceof ReadError)) throw error;
    return page({ title: 'Can\'t open this link', back: '' }, h('p', {}, reasonText(error)), link('open', 'Open a file instead', 'button'));
  }
}

const asLines = ({ headline, details }) => h('div', {}, h('p', {}, headline), details.map((d) => h('p', { class: 'detail' }, d)));

async function incoming(sent) {
  const known = await getGroup(sent.id);
  return known ? incomingChanges(known, sent) : incomingGroup(sent, !(await allGroups()).length);
}

function incomingGroup(sent, newHere) {
  const group = readNow(sent);
  const spent = group.expenses.filter((x) => !x.repayment).reduce((n, x) => n + x.amount, 0);
  const name = uid();
  const choices = [...group.members.values()].filter((m) => !m.hidden).map((m) => ({ id: m.id, label: m.name })).concat({ id: '', label: 'I\'m not on this list' });
  const problem = h('p', { class: 'problem', role: 'alert' });
  const save = async (event) => {
    event.preventDefault();
    const chosen = event.target.querySelector('input:checked');
    if (!chosen) return void (problem.textContent = 'Choose your name first.');
    await changeGroup(sent.id, () => ({ id: sent.id, currency: sent.currency, events: sent.events, me: chosen.value, unsent: 0, opened: Date.now() }));
    keepData();
    go(`g/${sent.id}${chosen.value ? '' : '/people'}`, true);
  };
  return page({ title: group.name, back: '', form: true,
    cover: h('p', { class: 'standing' }, `${plural(group.members.size, 'person', 'people')}, ${money(spent, sent.currency)} spent so far`) },
    newHere && h('p', { class: 'hint' }, 'Barabar works out who owes whom in a group. You need no account, and the group is kept on this phone, not on a website.'),
    h('form', { onsubmit: save },
      h('fieldset', {}, h('legend', {}, 'Which one are you?'),
        h('ul', { class: 'split' }, choices.map((c) => {
          const id = uid();
          return h('li', {}, h('input', { type: 'radio', name, id, value: c.id }), h('label', { for: id }, c.label));
        }))),
      problem, h('button', { class: 'button main' }, 'Add group to this phone')));
}

function incomingChanges(known, sent) {
  const mine = readNow(known);
  if (known.currency !== sent.currency) return page({ title: 'Can\'t open this', back: '' }, h('p', {}, reasonText(new ReadError('damaged'))));
  if (isTooFarAhead(known.events, sent.events)) throw new ReadError('damaged');
  const { events } = mergeEvents(known.events, sent.events);
  const old = new Set(latestEvents(known.events).map((e) => e.i));
  const theirs = new Set(sent.events.map((e) => e.i));
  const merged = latestEvents(events);
  const news = merged.filter((e) => !old.has(e.i));
  const missing = merged.filter((e) => !theirs.has(e.i)).length;
  const group = readGroup(events, today());
  const before = new Map(latestEvents(known.events).map((e) => [e.k + e.e, e.v]));
  // The rule may be new as well, together with an expense that was changed later.
  for (const list of [known.events, events]) {
    for (const [id, { value }] of repeated(list, today())) if (!before.has(`x${id}`)) before.set(`x${id}`, value);
  }
  const words = { nameOf: (id) => nameOf(group, id), money: moneyIn(known.currency), currency: known.currency };
  const lines = news.map((e) => {
    const text = explain(e, before.get(e.k + e.e) ?? undefined, words);
    const same = before.get(e.k + e.e) && e.v && !text.details.length;
    return h('li', {}, asLines(same ? { ...text, details: ['You both wrote this down. It counts once.'] } : text));
  });
  const after = missing > 0 && h('p', { class: 'hint' }, `They don't have ${plural(missing, 'change')} that you have. Send them the group to make both phones the same.`);
  const save = async () => {
    await changeGroup(sent.id, (g) => ({ ...g, events: mergeEvents(g.events, sent.events).events, unsent: missing }));
    go(`g/${sent.id}`, true);
    toast(`${plural(news.length, 'change')} added.`);
  };
  return page({ title: mine.name, back: `g/${sent.id}` },
    news.length
      ? [h('h2', {}, plural(news.length, 'change')), h('ul', { class: 'changes' }, lines), after,
          button(news.length === 1 ? 'Add this change' : 'Add these changes', save, 'button main', { 'data-focus': true })]
      : [h('p', {}, 'You already have everything in this link.'), after,
          h('div', { class: 'actions' }, link(`g/${sent.id}`, 'Open the group', 'button main'), missing > 0 && link(`g/${sent.id}/share`, 'Send them the group', 'button'))]);
}

// ---- Coming from Splitwise ----

const SHEETS = '.csv,text/csv,text/comma-separated-values,application/vnd.ms-excel';
const openSheet = (content, name) => document.getElementById('app').replaceChildren(sheetReview(readSplitwise(content), name).el);

export function fromSplitwise() {
  const file = field('Splitwise export', h('input', { type: 'file', accept: SHEETS, onchange: async () => {
    const chosen = file.input.files[0];
    if (!chosen) return;
    try {
      openSheet(await chosen.text(), chosen.name);
    } catch (error) {
      file.say(reasonText(error), true);
    }
    file.input.value = '';
  } }), 'A file that ends in .csv. It is read on this phone and not sent anywhere.');
  return page({ title: 'From Splitwise', back: '', form: true },
    h('ol', { class: 'plain steps' },
      h('li', {}, 'On the Splitwise website, open the group and choose “Export as spreadsheet”. In the app, look in the settings of the group.'),
      h('li', {}, 'Save the file on this phone, then choose it here.')),
    file.el,
    h('p', { class: 'note' }, 'Only one of you needs to do this. Afterwards, share the group from Barabar and the others have it too.'));
}

function sheetReview({ parts, unknown }, fileName = '') {
  const left = unknown.length > 0 && h('p', { class: 'hint' }, `Entries in ${unknown.join(', ')} are left out. Barabar doesn't have ${unknown.length > 1 ? 'these currencies' : 'this currency'} yet.`);
  if (!parts.length) return page({ title: 'From Splitwise', back: 'splitwise' }, left || h('p', {}, 'There are no expenses in this file.'));

  const guess = fileName.replace(/\.[a-z]+$/i, '').replace(/[-_ ]*(\d{4}-\d\d-\d\d|export|\(\d+\))/gi, '').replace(/[-_]+/g, ' ').trim().slice(0, 50);
  const name = field('Group name', h('input', { maxlength: 50, autocomplete: 'off', value: guess && guess[0].toUpperCase() + guess.slice(1) }));
  const problem = h('p', { class: 'problem', role: 'alert' });
  const radios = uid();
  const people = [...new Set(parts.flatMap((p) => p.people))];
  const standing = (person) => parts.map((p) => [p.balances[p.people.indexOf(person)] ?? 0, p.currency]).filter(([n]) => n)
    .map(([n, currency]) => h('span', { class: n > 0 ? 'gets' : 'owes' }, `${n > 0 ? 'gets back' : 'owes'} ${money(Math.abs(n), currency)}${parts.length > 1 ? ` ${currency}` : ''}`));
  const rows = people.filter((p) => p !== OUTSIDER).map((person, n) => {
    const id = uid();
    const amounts = standing(person);
    return h('li', {}, h('input', { type: 'radio', name: radios, id, value: String(n) }), h('label', { for: id }, person),
      h('span', { class: 'result stack' }, amounts.length ? amounts : h('span', { class: 'even' }, 'even')));
  });
  const skipped = parts.reduce((n, p) => n + p.skipped, 0);
  const differs = parts.flatMap((p) => p.differs.map((d) => `${d.name} (${money(d.ours, p.currency)} here, ${money(d.theirs, p.currency)} in Splitwise)`));

  const submit = h('button', { class: 'button main' }, parts.length > 1 ? `Create ${parts.length} groups` : 'Create group');
  const save = async (event) => {
    event.preventDefault();
    const title = name.input.value.trim();
    name.say(title ? undefined : 'Give the group a name.', !title);
    if (!title) return name.input.focus();
    const chosen = event.target.querySelector('input:checked');
    if (!chosen) return void (problem.textContent = 'Choose your name first.');
    submit.disabled = true;
    const groups = parts.map((part) => {
      const { events, ids } = toEvents(part, parts.length > 1 ? `${title} (${part.currency})` : title, Number(chosen.value));
      return { id: newGroupId(), currency: part.currency, events, me: ids[Number(chosen.value)], unsent: events.length, opened: Date.now() };
    });
    for (const g of groups) await changeGroup(g.id, () => g);
    keepData();
    go(groups.length > 1 ? '' : `g/${groups[0].id}`, true);
    toast(`${plural(parts.reduce((n, p) => n + p.entries.length, 0), 'entry', 'entries')} added.`);
  };

  return page({ title: 'From Splitwise', back: 'splitwise', form: true,
    cover: h('p', { class: 'standing' }, parts.map((p) => `${plural(p.entries.length, 'entry', 'entries')} in ${p.currency}`).join(', ')) },
    h('form', { onsubmit: save, novalidate: true }, name.el,
      h('fieldset', {}, h('legend', {}, 'Which one are you?'), h('ul', { class: 'split' }, rows)),
      differs.length
        ? h('p', { class: 'hint' }, `Some entries may be missing from the file. These totals are different: ${differs.join(', ')}.`)
        : h('p', { class: 'note' }, 'Compare these balances with Splitwise before you go on.'),
      people.includes(OUTSIDER) && h('p', { class: 'hint' }, 'Some costs belong to somebody who has no column in the file: ', standing(OUTSIDER), `. They are added as “${OUTSIDER}”. You can change that name under People.`),
      skipped > 0 && h('p', { class: 'note' }, `${plural(skipped, 'entry', 'entries')} that changed nobody's balance ${skipped === 1 ? 'is' : 'are'} left out.`),
      left,
      parts.length > 1 && h('p', { class: 'note' }, 'Each currency becomes its own group.'),
      problem, submit));
}

export function openShared() {
  const text = field('Paste the message or link', h('textarea', { rows: 4, 'data-focus': true }));
  const file = field('Or choose a file', h('input', { type: 'file', accept: `.txt,text/plain,${SHEETS}`, onchange: async () => {
    const chosen = file.input.files[0];
    if (!chosen) return;
    try {
      await openFile(await chosen.text(), chosen.name);
    } catch (error) {
      file.say(reasonText(error), true);
    }
    file.input.value = '';
  } }), 'A group or a backup saved by Barabar, or a Splitwise export.');
  const open = (event) => {
    event.preventDefault();
    const found = findLinkText(text.input.value);
    if (!found) return text.say('There is no Barabar link in this text.', true);
    location.hash = `g=${found}`;
  };
  const el = page({ title: 'Open a link or file', back: '', form: true },
    h('form', { onsubmit: open, novalidate: true }, text.el, h('button', { class: 'button main' }, 'Open')), file.el);

  async function openFile(content, name) {
    if (!content.trimStart().startsWith('{')) return openSheet(content, name);
    const groups = fromFileText(content);
    if (groups.length === 1) {
      const screen = await incoming(groups[0]);
      document.getElementById('app').replaceChildren(screen.el);
      return;
    }
    let count = 0;
    for (const g of groups) {
      const saved = await changeGroup(g.id, (known) => {
        if (known && known.currency !== g.currency) return known;
        if (known && isTooFarAhead(known.events, g.events)) throw new ReadError('damaged');
        if (known) return { ...known, events: mergeEvents(known.events, g.events).events };
        return { ...g, me: '', unsent: 0, opened: Date.now() };
      });
      if (saved.currency === g.currency) count++;
    }
    go('', true);
    toast(`${plural(count, 'group')} restored.`);
  }
  return el;
}

// ---- History ----

export function history(r) {
  const group = readNow(r);
  const current = new Set(latestEvents(r.events).map((e) => e.i));
  // An expense that repeats is only stored once somebody changes it.
  const due = repeated(r.events, today());
  const seen = new Map([...due].map(([id, { value }]) => [`x${id}`, value]));
  const words = { nameOf: (id) => nameOf(group, id), money: moneyIn(r.currency), currency: r.currency };
  const lines = r.events.map((e) => {
    const before = seen.get(e.k + e.e);
    seen.set(e.k + e.e, e.v ?? undefined);
    const text = explain(e, before, words);
    if (before && e.v && !text.details.length) text.details.push('saved again without a difference');
    const lost = e.k === 'x' && (e.v ? !current.has(e.i) && e.v : current.has(e.i) && due.get(e.e)?.value);
    const restore = lost && button('Restore', async () => {
      await record(r.id, { kind: 'x', id: e.e, value: lost });
      refresh();
      toast('Restored.');
    }, 'quiet', { 'aria-label': `Restore ${lost.n}, ${money(lost.a, r.currency)}` });
    return h('li', {}, h('div', {}, asLines(text),
      h('small', {}, [e.b && nameOrYou(r, group, e.b), new Date(e.w * 1000).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })].filter(Boolean).join(', '))), restore);
  });
  return page({ title: 'All changes', back: `g/${r.id}` },
    h('p', {}, 'Every change this phone knows about, newest first.'),
    h('ul', { class: 'changes' }, lines.reverse()));
}

// ---- Backup and about ----

export async function backup() {
  const records = await allGroups();
  const last = lastBackup();
  const save = async () => {
    if (await sendFile(toFileText(records), `barabar-backup-${today()}.txt`)) {
      noteBackup();
      refresh();
    }
  };
  return page({ title: 'Backup', back: '' },
    h('p', {}, 'Your groups are stored only on this phone. Clearing the browser\'s data, losing the phone, or not opening Barabar for a long time on an iPhone can erase them. A backup file brings them back.'),
    h('p', { class: 'note' }, last ? `Last backup: ${new Date(last).toLocaleDateString(undefined, { dateStyle: 'medium' })}` : 'No backup saved yet.'),
    h('div', { class: 'actions' },
      records.length > 0 && button(`Save ${plural(records.length, 'group')}`, save, 'button main'),
      link('open', 'Restore from a file', 'button')));
}

export function about() {
  return page({ title: 'About', back: '' },
    h('p', {}, 'Barabar means “equal” in Hindi. It splits shared costs without an account, a server, ads or a daily limit.'),
    h('h2', {}, 'Where your data is'),
    h('p', {}, 'On this phone, and in the links and files you send. The website only delivers the app. It never receives your groups, and the app is blocked from sending anything to other websites.'),
    h('h2', {}, 'What it can\'t do'),
    h('ul', { class: 'plain' },
      h('li', {}, 'It doesn\'t sync by itself. Send the group again after you change something.'),
      h('li', {}, 'It has no passwords. Anyone with a link can read that group and can send back changes. You see every change before you add it.'),
      h('li', {}, 'It can\'t tell whether a UPI payment went through. You mark it as paid.')),
    h('h2', {}, 'Source code and help'),
    h('p', {}, website(SOURCE, 'Barabar on GitHub'), ' has the source code. If something is wrong or missing, ', website(`${SOURCE}/issues`, 'write it there'), ', without your group\'s names.'),
    h('p', {}, 'Barabar is open source under the MIT licence. QR codes are made with qrcode-generator by Kazuhiko Arase, also MIT.'));
}
