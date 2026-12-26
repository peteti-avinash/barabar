import test from 'node:test';
import assert from 'node:assert/strict';
import { inflateRawSync } from 'node:zlib';
import { categoryName, CATEGORIES, categoryOf, guessCategory, lastChoice, readTotals } from '../js/categories.js';
import { fromFileText, fromLinkText, newGroupId, toFileText, toLinkText } from '../js/codec.js';
import { cleanEvent, fromOriginal, makeEvent, readBalances, readGroup, splitItems } from '../js/core.js';
import { explain, moneyIn } from '../js/explain.js';

const [asha, ravi, meena] = ['aaaaaaaa', 'bbbbbbbb', 'cccccccc'];
const BILL = 'xxxxxxxx';
const people = { [asha]: 'Asha', [ravi]: 'Ravi', [meena]: 'Meena' };
const sum = (record) => Object.values(record).reduce((a, b) => a + b, 0);
const bill = (total, items, extra) => ({
  n: 'Dinner', a: total, d: '2026-12-01', p: { [asha]: total }, s: { m: 'ex', v: splitItems(total, items, BILL) }, i: items, ...extra
});
const event = (v, k = 'x') => makeEvent([], { kind: k, id: BILL, value: v });
const pizza = [['Pizza', 60000, [asha, ravi]], ['Beer', 20000, [ravi]], ['', 20000, [meena]]];

const group = (...changes) => {
  const events = [makeEvent([], { kind: 'g', value: { n: 'Trip' } })];
  for (const [id, n] of Object.entries(people)) events.push(makeEvent(events, { kind: 'm', id, value: { n } }));
  for (const c of changes) events.push(makeEvent(events, c));
  return { id: newGroupId(), currency: 'INR', events };
};
const versionOf = async (g) => JSON.parse(inflateRawSync(Buffer.from(await toLinkText(g), 'base64url'))).v;

test('everybody pays for what they had, and tax or a discount follows that', () => {
  assert.deepEqual(splitItems(100000, pizza, BILL), { [asha]: 30000, [ravi]: 50000, [meena]: 20000 });
  assert.deepEqual(splitItems(110000, pizza, BILL), { [asha]: 33000, [ravi]: 55000, [meena]: 22000 });
  assert.deepEqual(splitItems(50000, pizza, BILL), { [asha]: 15000, [ravi]: 25000, [meena]: 10000 });
});

// These numbers are what phones with version 0.7.0 get. If this fails, old
// groups would no longer open: raise the format version instead.
test('the spare paise go to the same people as in the first version', () => {
  const items = [['Tea', 1000, [asha, ravi, meena]], ['Cake', 501, [asha, meena]], ['Water', 7, [ravi]]];
  assert.deepEqual(splitItems(1508, items, BILL), { [asha]: 583, [ravi]: 340, [meena]: 585 });
  assert.deepEqual(splitItems(1601, items, 'yyyyyyyy'), { [asha]: 620, [ravi]: 361, [meena]: 620 });
});

test('the parts of any bill add up, and every phone accepts them', () => {
  let s = 7;
  const int = (max) => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) % max;
  for (let run = 0; run < 3000; run++) {
    const items = Array.from({ length: 1 + int(12) }, (_, n) => {
      const who = [asha, ravi, meena].filter(() => int(2));
      return [`Item ${n}`, 1 + int(run % 3 ? 5000 : 4), who.length ? who : [ravi]];
    });
    const added = items.reduce((t, [, n]) => t + n, 0);
    const total = [added, added + int(900), Math.max(1, added - int(added)), 1][int(4)];
    const value = bill(total, items);
    assert.equal(sum(value.s.v), total);
    assert.ok(Object.values(value.s.v).every((n) => n > 0));
    assert.deepEqual(cleanEvent(event(value), 'INR')?.v, value);
    const balances = readBalances(readGroup([event(value)]));
    assert.equal([...balances.values()].reduce((a, b) => a + b, 0), 0);
  }
});

test('refuses items that do not come to the split', () => {
  const good = bill(110000, pizza);
  assert.ok(cleanEvent(event(good), 'INR'));
  const items = [
    [['Pizza', 61000, [asha, ravi]], ...pizza.slice(1)], pizza.slice(1), [], null, 'Pizza', [null], [['Pizza', 60000]], [['Pizza', 60000, []]],
    [['Pizza', 60000, [asha, asha]], ...pizza.slice(1)], [['Pizza', 0, [asha]], ...pizza], [['Pizza', 1.5, [asha]], ...pizza], [['x'.repeat(61), 60000, [asha, ravi]], ...pizza.slice(1)]
  ];
  for (const i of items) assert.equal(cleanEvent(event({ ...good, i }), 'INR'), null, JSON.stringify(i));
  assert.equal(cleanEvent(event({ ...good, r: 1 }), 'INR'), null);
  assert.equal(cleanEvent(event({ ...good, s: { m: 'eq', v: { [asha]: 1 } } }), 'INR'), null);
  assert.equal(cleanEvent(event({ l: [{ ...good, q: 'm1' }] }, 'r'), 'INR'), null);
});

test('a bill with items can be in another currency', () => {
  const v = splitItems(4400, [['Pizza', 3000, [asha, ravi]], ['Beer', 1000, [ravi]]], BILL);
  const o = fromOriginal({ c: 'EUR', a: 4400, r: '98.2' }, { id: BILL, currency: 'INR', paid: { [asha]: 4400 }, split: { m: 'ex', v } });
  const value = { n: 'Dinner', a: o.a, d: '2026-12-01', p: o.p, s: o.s, o: o.o, i: [['Pizza', 3000, [asha, ravi]], ['Beer', 1000, [ravi]]] };
  assert.deepEqual(cleanEvent(event(value), 'INR')?.v, value);
  assert.equal(cleanEvent(event({ ...value, i: [['Pizza', 3000, [asha]], ['Beer', 1000, [ravi]]] }), 'INR'), null);
});

test('only groups that use items or a chosen category need the new version', async () => {
  const plain = { ...bill(100000, pizza), i: undefined };
  const { i, ...old } = plain;
  assert.equal(await versionOf(group({ kind: 'x', id: BILL, value: old })), 1);
  assert.equal(await versionOf(group({ kind: 'x', id: BILL, value: bill(100000, pizza) })), 5);
  assert.equal(await versionOf(group({ kind: 'x', id: BILL, value: { ...old, c: 'fun' } })), 5);
  const rent = { n: 'Flat', a: 100, d: '2027-01-01', p: { [asha]: 100 }, s: { m: 'eq', v: { [asha]: 1 } }, q: 'm1' };
  assert.equal(await versionOf(group({ kind: 'r', id: BILL, value: { l: [rent] } })), 4);
  assert.equal(await versionOf(group({ kind: 'r', id: BILL, value: { l: [rent, { ...rent, d: '2027-02-01', c: 'home' }] } })), 5);
});

test('links and files keep items and categories', async () => {
  const g = group({ kind: 'x', id: BILL, value: bill(110000, pizza, { c: 'fun' }) });
  const [x] = readGroup((await fromLinkText(await toLinkText(g))).events).expenses;
  assert.deepEqual([x.items, x.category], [pizza, 'fun']);
  assert.deepEqual(fromFileText(toFileText([g])), [g]);
});

test('a category from a later version is kept and shown as other', async () => {
  const g = group({ kind: 'x', id: BILL, value: bill(110000, pizza, { c: 'pets' }) });
  const { events } = await fromLinkText(await toLinkText(g));
  assert.equal(events.at(-1).v.c, 'pets');
  const { expenses } = readGroup(events);
  assert.equal(categoryOf(expenses[0]), 'other');
  assert.equal(categoryName('pets'), 'Other');
  for (const c of ['', 'Fun', 5, null, 'x'.repeat(13)]) assert.equal(cleanEvent(event(bill(110000, pizza, { c })), 'INR'), null, String(c));
});

test('the title gives the category', () => {
  const expected = {
    'Dinner at the beach hotel': 'food', 'Hotel dinner': 'food', 'Hotel, two nights': 'stay', 'Taxi to the airport': 'travel', 'Train tickets': 'travel',
    'Rent': 'home', 'Rent for January': 'home', 'Car rent': 'travel', 'Movie tickets': 'fun', 'MILK': 'groceries', 'Café': 'food', 'Gift for Meena': 'shopping',
    'Tickets for the museum': 'fun', 'Stuff': 'other', '🍕': 'other', '': 'other', 'constructor': 'other', 'Teacher': 'other'
  };
  for (const [title, code] of Object.entries(expected)) assert.equal(guessCategory(title), code, title);
});

test('every word belongs to one category', () => {
  const words = CATEGORIES.flatMap(([, , list]) => list.split(/\s+/).filter(Boolean));
  assert.deepEqual(words.filter((w, n) => words.indexOf(w) !== n), []);
});

test('a choice counts only for its own expense, and is offered for the next one', () => {
  const x = (id, title, changed, category) => ({ id, title, changed, category });
  const list = [x('a', 'Dinner', 1, 'fun'), x('b', 'Dinner', 2), x('c', 'dinner ', 3, 'stay')];
  assert.deepEqual(list.map(categoryOf), ['fun', 'food', 'stay']);
  assert.equal(lastChoice(list, 'DINNER'), 'stay');
  assert.equal(lastChoice([...list].reverse().slice(1), 'Dinner'), 'fun');
  assert.equal(lastChoice(list, 'Lunch'), undefined);
});

test('totals leave out payments and add up in every direction', () => {
  const eq = { m: 'eq', v: { [asha]: 1, [ravi]: 1, [meena]: 1 } };
  const g = group(
    { kind: 'x', id: BILL, value: bill(110000, pizza) },
    { kind: 'x', id: 'yyyyyyyy', value: { n: 'Taxi', a: 1000, d: '2026-12-02', p: { [ravi]: 1000 }, s: eq } },
    { kind: 'x', id: 'zzzzzzzz', value: { n: 'Payment', a: 500, d: '2026-12-02', p: { [ravi]: 500 }, s: { m: 'ex', v: { [asha]: 500 } }, r: 1 } }
  );
  const { expenses } = readGroup(g.events);
  const { total, people: each, categories } = readTotals(expenses);
  assert.equal(total, 111000);
  assert.deepEqual(categories.map((c) => [c.code, c.total, c.expenses.length]), [['food', 110000, 1], ['travel', 1000, 1]]);
  assert.deepEqual([each.get(asha).paid, each.get(ravi).paid, each.get(meena)?.paid], [110000, 1000, 0]);
  assert.equal([...each.values()].reduce((t, p) => t + p.share, 0), total);
  for (const c of categories) assert.equal([...c.shares.values()].reduce((a, b) => a + b, 0), c.total);
});

test('a change to only the items or only the category is named', () => {
  const words = { nameOf: (id) => people[id], money: moneyIn('INR'), currency: 'INR' };
  const say = (before, v) => explain({ k: 'x', e: BILL, v }, before, words).details;
  const before = bill(110000, pizza);
  assert.ok(say(undefined, before).includes('items: Pizza ₹600 for Asha and Ravi; Beer ₹200 for Ravi; item 3 ₹200 for Meena'));
  const renamed = [['Pasta', 60000, [asha, ravi]], ...pizza.slice(1)];
  assert.deepEqual(say(before, bill(110000, renamed)).map((l) => l.slice(0, 25)), ['items: Pizza ₹600 for Ash']);
  assert.deepEqual(say(before, { ...before, c: 'fun' }), ['category Eating and drinking → Free time']);
  assert.deepEqual(say({ ...before, c: 'fun' }, before), ['category Free time → Eating and drinking']);
  assert.ok(say(undefined, { ...before, c: 'fun' }).includes('category Free time'));
  assert.deepEqual(say(before, before), []);
});

test('ten long bills still fit in a link', async () => {
  const items = Array.from({ length: 12 }, (_, n) => [`Dish number ${n} ${(n * 7919).toString(36)}`, 1000 + n * 137, [asha, ravi, meena].slice(n % 3)]);
  const bills = Array.from({ length: 10 }, (_, n) => {
    const id = `xxxxxxx${'abcdefghij'[n]}`;
    return { kind: 'x', id, value: { n: `Dinner ${n}`, a: 30000, d: '2026-12-01', p: { [asha]: 30000 }, s: { m: 'ex', v: splitItems(30000, items, id) }, i: items } };
  });
  const text = await toLinkText(group(...bills));
  assert.ok(text.length < 12000, `${text.length}`);
  assert.equal(readGroup((await fromLinkText(text)).events).expenses.length, 10);
});
