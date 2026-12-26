// A group is a set of events. An event is never changed once it is made, so
// two phones that have seen the same events always show the same group, in
// whatever order the events reached them.
//
//   event = {
//     i: event id, t: logical clock, w: time made (seconds), b: member who made it
//     k: 'g' group | 'm' member | 'x' expense | 'r' expense that repeats
//     e: id of the thing it is about ('' for the group itself)
//     v: the whole new value, or null when deleted
//   }

import { convert, CURRENCIES, isRate, MAX_AMOUNT } from './money.js';
import { cleanTiming, dueDates, MAX_VERSIONS } from './repeat.js';

const LETTERS = 'abcdefghijklmnopqrstuvwxyz234567';
export const ID = { group: 16, event: 10, item: 8 };

export function newId(length) {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return Array.from(bytes, (b) => LETTERS[b & 31]).join('');
}

export const isId = (value, length) =>
  typeof value === 'string' && value.length === length && /^[a-z2-7]+$/.test(value);

const isAfter = (a, b) => a.t > b.t || (a.t === b.t && a.i > b.i);
const inOrder = (a, b) => (isAfter(a, b) ? 1 : -1);

export function makeEvent(events, { kind, id = '', value, by = '', now = Date.now() }) {
  const t = events.reduce((max, e) => Math.max(max, e.t), 0) + 1;
  return {
    i: newId(ID.event), t, w: Math.floor(now / 1000), b: by, k: kind, e: id, v: value
  };
}

/** Joins two sets of events. `added` holds the ones that were new. */
export function mergeEvents(mine, theirs) {
  const byId = new Map(mine.map((e) => [e.i, e]));
  const added = [];
  for (const e of theirs) {
    const known = byId.get(e.i);
    if (!known) added.push(e);
    // The same id with other content only comes from a tampered file. Choose
    // by content, so that every phone still chooses the same one.
    if (!known || JSON.stringify(e) > JSON.stringify(known)) byId.set(e.i, e);
  }
  return { events: [...byId.values()].sort(inOrder), added };
}

/** Only the newest event about each thing: enough to rebuild the group. */
export function latestEvents(events) {
  const latest = new Map();
  for (const e of events) {
    const key = e.k + e.e;
    const known = latest.get(key);
    if (!known || isAfter(e, known)) latest.set(key, e);
  }
  return [...latest.values()].sort(inOrder);
}

/** The id of a repeating expense on one date, the same on every phone. */
export function repeatId(rule, date) {
  let [a, b] = [0x2f6b9d31, 0x51c3a7e5];
  for (const c of rule + date) {
    a = Math.imul(a ^ c.charCodeAt(0), 0x9e3779b1);
    b = Math.imul(b ^ c.charCodeAt(0), 0x85ebca77);
    a ^= b >>> 15;
    b ^= a >>> 13;
  }
  return Array.from({ length: ID.item }, (_, n) => LETTERS[((n < 4 ? a : b) >>> ((n % 4) * 5 + 12)) & 31]).join('');
}

/** What the repeating expenses come to up to `today`, before anybody edited one: id -> { rule, value, w }. */
export function repeated(events, today) {
  const found = new Map();
  for (const { k, e: rule, v, w } of latestEvents(events)) {
    if (k !== 'r') continue;
    for (const { date, version: { n, a, p, s, c } } of dueDates(v, today)) {
      found.set(repeatId(rule, date), { rule, value: { n, a, d: date, p, s, ...(c && { c }) }, w });
    }
  }
  return found;
}

/**
 * The group as it stands on the day `today`, written as "2027-01-31". Without
 * a day, expenses that repeat are left out.
 */
export function readGroup(events, today = '') {
  const group = { name: '', members: new Map(), expenses: [], rules: new Map() };
  const due = repeated(events, today);
  const add = (id, v, w) => group.expenses.push({
    id, title: v.n, amount: v.a, date: v.d, paid: v.p, split: v.s,
    repayment: !!v.r, changed: w, ...(v.o && { original: v.o }), ...(v.i && { items: v.i }), ...(v.c && { category: v.c }), ...(due.has(id) && { rule: due.get(id).rule })
  });
  const stored = new Set();
  for (const { k, e, v, w } of latestEvents(events)) {
    if (k === 'g' && v) group.name = v.n;
    if (k === 'm' && v) group.members.set(e, { id: e, name: v.n, upi: v.u || '', hidden: !!v.h });
    if (k === 'r') group.rules.set(e, v);
    if (k === 'x') stored.add(e);
    if (k === 'x' && v) add(e, v, w);
  }
  for (const [id, { value, w }] of due) if (!stored.has(id)) add(id, value, w);
  const byName = ([a, m], [b, n]) => m.name.localeCompare(n.name, 'en') || (a < b ? -1 : 1);
  group.members = new Map([...group.members].sort(byName));
  group.expenses.sort(
    (a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.changed - a.changed || (a.id < b.id ? 1 : -1))
  );
  return group;
}

function hash(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

/**
 * What each person owes for an expense. The parts always add up to the amount.
 * Leftover paise go out one by one in an order that depends on the expense, so
 * every phone agrees and the same person doesn't always pay the extra one.
 */
export function splitAmount(amount, split, seed = '') {
  const entries = Object.entries(split.v);
  if (split.m === 'ex') return new Map(entries);

  const total = entries.reduce((sum, [, w]) => sum + BigInt(w), 0n);
  const parts = entries.map(([id, weight]) => {
    const product = BigInt(amount) * BigInt(weight);
    return {
      id, part: Number(product / total), rest: product % total, order: hash(seed + id)
    };
  });
  let left = amount - parts.reduce((sum, p) => sum + p.part, 0);
  const queue = [...parts].sort((a, b) =>
    a.rest !== b.rest ? (a.rest < b.rest ? 1 : -1) : a.order - b.order || (a.id < b.id ? -1 : 1)
  );
  for (const p of queue) {
    if (left <= 0) break;
    p.part += 1;
    left -= 1;
  }
  return new Map(parts.map((p) => [p.id, p.part]));
}

const sorted = (entries) => Object.fromEntries(entries.sort(([a], [b]) => (a < b ? -1 : 1)));

/**
 * An expense paid in another currency. Balances only know the group's own
 * currency, so what was typed is converted once and kept next to it in `o`:
 * currency, amount and rate, and the parts when people typed those too. The
 * parts are rounded together, so they still add up to the amount.
 */
export function fromOriginal({ c, a, r, i }, { id, currency, paid, split }) {
  const amount = convert(a, c, currency, r, !!i);
  if (!amount) return null;
  const inProportion = (parts) =>
    sorted([...splitAmount(amount, { m: 'sh', v: parts }, id)].filter(([, n]) => n > 0));
  const several = Object.keys(paid).length > 1;
  const exact = split.m === 'ex';
  return {
    a: amount,
    p: inProportion(paid),
    s: exact ? { m: 'ex', v: inProportion(split.v) } : split,
    o: { c, a, r, ...(i && { i: 1 }), ...(several && { p: paid }), ...(exact && { v: split.v }) }
  };
}

/**
 * What each person owes for a bill with items, each a name, an amount and the
 * people who shared it. Tax and tip on top, or a discount, go to everybody in
 * proportion to what they had. The result is stored as exact amounts next to
 * the items, and every phone checks that it gets the same.
 */
export function splitItems(total, items, seed) {
  const had = {};
  items.forEach(([, amount, who], n) => {
    const equally = { m: 'eq', v: Object.fromEntries(who.map((id) => [id, 1])) };
    for (const [id, part] of splitAmount(amount, equally, seed + n)) if (part) had[id] = (had[id] ?? 0) + part;
  });
  return sorted([...splitAmount(total, { m: 'sh', v: had }, seed)].filter(([, n]) => n > 0));
}

/** Above zero: gets money back. Below zero: owes. Adds up to exactly zero. */
export function readBalances(group) {
  const balances = new Map([...group.members.keys()].map((id) => [id, 0]));
  const add = (id, amount) => balances.set(id, (balances.get(id) || 0) + amount);
  for (const x of group.expenses) {
    for (const [id, amount] of Object.entries(x.paid)) add(id, amount);
    for (const [id, amount] of splitAmount(x.amount, x.split, x.id)) add(id, -amount);
  }
  return balances;
}

/** Payments that clear every balance: always fewer than there are people. */
export function settleUp(balances) {
  const bySize = (a, b) => b.left - a.left || (a.id < b.id ? -1 : 1);
  const side = (sign) =>
    [...balances].filter(([, n]) => n * sign > 0).map(([id, n]) => ({ id, left: n * sign }));
  const owes = side(-1);
  const gets = side(1);
  const payments = [];
  const pay = (from, to) => {
    const amount = Math.min(from.left, to.left);
    payments.push({ from: from.id, to: to.id, amount });
    from.left -= amount;
    to.left -= amount;
  };
  // Pairs that cancel out exactly save a payment, so they go first.
  for (const from of owes.sort(bySize)) {
    const to = gets.sort(bySize).find((g) => g.left === from.left);
    if (to) pay(from, to);
  }
  for (;;) {
    const from = owes.sort(bySize)[0];
    const to = gets.sort(bySize)[0];
    if (!from?.left || !to?.left) return payments;
    pay(from, to);
  }
}

/**
 * The id for a payment that settleUp suggested. The payer and the receiver
 * often both mark it as paid before they have heard from each other. With the
 * same id on both phones it stays one payment.
 */
export function paymentId(events, { from, to, amount }) {
  const entries = latestEvents(events).filter((e) => e.k === 'x' && e.v);
  const basis = entries.filter((e) => !e.v.r).map((e) => e.i).sort().join();
  for (let repeat = 0; ; repeat++) {
    const text = [from, to, amount, repeat, basis].join('|');
    const [a, b] = [hash(`a${text}`), hash(`b${text}`)];
    const id = Array.from({ length: ID.item }, (_, n) => LETTERS[(n < 4 ? a >>> (n * 5) : b >>> ((n - 4) * 5)) & 31]).join('');
    if (!entries.some((e) => e.e === id)) return id;
  }
}

// ---- Checking events that came from outside this phone ----

/** A clock near its limit would leave no room for any later change. */
export function isTooFarAhead(mine, theirs) {
  const last = (events) => events.reduce((max, e) => Math.max(max, e.t), 0);
  return last(theirs) > last(mine) + 1e6;
}

const isText = (v, max) => typeof v === 'string' && v.trim().length > 0 && v.length <= max;
const isWhole = (v, max) => Number.isSafeInteger(v) && v > 0 && v <= max;
const isRecord = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
export const isDate = (v) =>
  typeof v === 'string' && /^\d{4}-\d\d-\d\d$/.test(v) && !Number.isNaN(Date.parse(v)) &&
  new Date(v).toISOString().slice(0, 10) === v;
export const isUpi = (v) => typeof v === 'string' && /^[A-Za-z0-9._-]{2,80}@[A-Za-z][A-Za-z0-9]{1,40}$/.test(v);

function cleanAmounts(value, max) {
  if (!isRecord(value)) return null;
  const entries = Object.entries(value);
  if (!entries.length || entries.length > 200) return null;
  if (!entries.every(([id, n]) => isId(id, ID.item) && isWhole(n, max))) return null;
  return sorted(entries);
}
const sum = (record) => Object.values(record).reduce((a, b) => a + b, 0);

/** What was typed in another currency, if it really comes to what the expense says. */
function cleanOriginal(o, { a, p, s }, { id, currency }) {
  if (!isRecord(o) || !CURRENCIES.includes(o.c) || o.c === currency) return null;
  if (!isWhole(o.a, MAX_AMOUNT) || !isRate(o.r)) return null;
  const adds = (parts) => parts && sum(parts) === o.a;
  const paid = o.p === undefined ? { [Object.keys(p)[0]]: o.a } : cleanAmounts(o.p, MAX_AMOUNT);
  const split = s.m === 'ex' ? { m: 'ex', v: cleanAmounts(o.v, MAX_AMOUNT) } : s;
  if (!adds(paid) || (s.m === 'ex' && !adds(split.v))) return null;
  const again = fromOriginal(o, { id, currency, paid, split });
  const same = again && JSON.stringify([again.a, again.p, again.s]) === JSON.stringify([a, p, s]);
  return same ? again.o : null;
}

export const MAX_ITEMS = 200;
function cleanItems(items) {
  if (!Array.isArray(items) || !items.length || items.length > MAX_ITEMS) return null;
  const clean = items.map((item) => {
    if (!Array.isArray(item)) return null;
    const [name, amount, who] = item;
    if (typeof name !== 'string' || name.length > 60 || !isWhole(amount, MAX_AMOUNT)) return null;
    if (!Array.isArray(who) || !who.length || who.length > 200 || !who.every((id) => isId(id, ID.item))) return null;
    return new Set(who).size === who.length ? [name, amount, [...who].sort()] : null;
  });
  return clean.includes(null) ? null : clean;
}

function cleanExpense(v, about) {
  if (!isRecord(v) || !isText(v.n, 120) || !isWhole(v.a, MAX_AMOUNT) || !isDate(v.d)) return null;
  if (!isRecord(v.s) || !['eq', 'sh', 'ex'].includes(v.s.m)) return null;
  const paid = cleanAmounts(v.p, MAX_AMOUNT);
  const values = cleanAmounts(v.s.v, v.s.m === 'ex' ? MAX_AMOUNT : v.s.m === 'eq' ? 1 : 10000);
  if (!paid || !values || sum(paid) !== v.a) return null;
  if (v.s.m === 'ex' && sum(values) !== v.a) return null;
  const clean = { n: v.n, a: v.a, d: v.d, p: paid, s: { m: v.s.m, v: values } };
  if (v.r) clean.r = 1;
  if (v.o !== undefined) {
    clean.o = v.r || !about.currency ? null : cleanOriginal(v.o, clean, about);
    if (!clean.o) return null;
  }
  if (v.i !== undefined) {
    // The split has to be what the items come to, in the currency of the bill.
    const [total, parts] = clean.o ? [clean.o.a, clean.o.v] : [clean.a, clean.s.v];
    clean.i = v.r || !about.id || clean.s.m !== 'ex' ? null : cleanItems(v.i);
    if (!clean.i || JSON.stringify(splitItems(total, clean.i, about.id)) !== JSON.stringify(parts)) return null;
  }
  if (v.c !== undefined) {
    if (v.r || typeof v.c !== 'string' || !/^[a-z]{1,12}$/.test(v.c)) return null;
    clean.c = v.c;
  }
  return clean;
}

function cleanRule(v) {
  if (!isRecord(v) || !Array.isArray(v.l) || !v.l.length || v.l.length > MAX_VERSIONS) return null;
  const l = v.l.map((version) => {
    const costs = cleanExpense(version, {});
    const timing = costs && !costs.r && cleanTiming(version);
    return timing ? { ...costs, ...timing } : null;
  });
  if (l.includes(null) || l.some((version, i) => i && version.d <= l[i - 1].d)) return null;
  if (v.u === undefined) return { l };
  return isDate(v.u) ? { l, u: v.u } : null;
}

function cleanMember(v) {
  if (!isRecord(v) || !isText(v.n, 40)) return null;
  const clean = { n: v.n };
  if (isUpi(v.u)) clean.u = v.u;
  if (v.h) clean.h = 1;
  return clean;
}

/**
 * A copy holding only what an event may hold, or null if it isn't valid.
 * `currency` is the group's, needed for expenses paid in another one.
 */
export function cleanEvent(e, currency) {
  if (!isRecord(e) || !isId(e.i, ID.event)) return null;
  if (!isWhole(e.t, 1e12) || !isWhole(e.w, 1e11)) return null;
  if (e.b !== '' && !isId(e.b, ID.item)) return null;
  if (!['g', 'm', 'x', 'r'].includes(e.k)) return null;
  if (e.k === 'g' ? e.e !== '' : !isId(e.e, ID.item)) return null;

  let v = null;
  if (e.k === 'g') v = isRecord(e.v) && isText(e.v.n, 60) ? { n: e.v.n } : null;
  if (e.k === 'm') v = cleanMember(e.v);
  if (e.k === 'x' && e.v !== null) v = cleanExpense(e.v, { id: e.e, currency });
  if (e.k === 'r') v = cleanRule(e.v);
  // Only expenses can be deleted. What repeats is stopped, so that past ones stay. People can only be hidden, because removing
  // someone who is part of an expense would change everybody's balance.
  if (!v && !(e.k === 'x' && e.v === null)) return null;
  return { i: e.i, t: e.t, w: e.w, b: e.b, k: e.k, e: e.e, v };
}
