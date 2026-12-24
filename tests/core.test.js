import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cleanEvent, fromOriginal, ID, isId, isTooFarAhead, latestEvents, makeEvent, mergeEvents, newId, paymentId,
  readBalances, readGroup, settleUp, splitAmount
} from '../js/core.js';

// Repeatable random numbers, so that a failure can be reproduced.
function random(seed) {
  let s = seed;
  const next = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
  return {
    int: (max) => Math.floor(next() * max),
    pick: (list) => list[Math.floor(next() * list.length)],
    shuffle: (list) => {
      const a = [...list];
      for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(next() * (i + 1));
        [a[i], a[j]] = [a[j], a[i]];
      }
      return a;
    }
  };
}

const people = ['aaaaaaaa', 'bbbbbbbb', 'cccccccc', 'dddddddd'];
const total = (map) => [...map.values()].reduce((a, b) => a + b, 0);

function randomExpense(r) {
  const amount = 1 + r.int(1e6);
  const who = r.shuffle(people).slice(0, 1 + r.int(people.length));
  const mode = r.pick(['eq', 'sh', 'ex']);
  let v = Object.fromEntries(who.map((id) => [id, mode === 'eq' ? 1 : 1 + r.int(9)]));
  if (mode === 'ex') v = { [who[0]]: amount };
  return { n: 'Food', a: amount, d: '2026-12-01', p: { [r.pick(people)]: amount }, s: { m: mode, v } };
}

/** Several phones that each make changes and sometimes hear from another. */
function randomPhones(seed) {
  const r = random(seed);
  let start = [];
  start.push(makeEvent(start, { kind: 'g', value: { n: 'Trip' } }));
  for (const id of people) start.push(makeEvent(start, { kind: 'm', id, value: { n: id } }));
  const phones = [start, start, start].map((e) => [...e]);
  const ids = Array.from({ length: 5 }, () => newId(ID.item));
  for (let step = 0; step < 40; step++) {
    const p = r.int(3);
    if (r.int(4) === 0) phones[p] = mergeEvents(phones[p], phones[r.int(3)]).events;
    else {
      const value = r.int(5) === 0 ? null : randomExpense(r);
      phones[p].push(makeEvent(phones[p], { kind: 'x', id: r.pick(ids), value }));
    }
  }
  return { r, phones };
}

test('phones that saw the same changes in any order show the same group', () => {
  for (let seed = 1; seed <= 200; seed++) {
    const { r, phones } = randomPhones(seed);
    const all = phones.flat();
    const views = [0, 1, 2].map(() => {
      let events = [];
      for (const e of r.shuffle(all)) events = mergeEvents(events, [e]).events;
      return readGroup(events);
    });
    assert.deepEqual(views[1], views[0]);
    assert.deepEqual(views[2], views[0]);
    assert.equal(total(readBalances(views[0])), 0);
  }
});

test('opening the same link twice changes nothing', () => {
  const { phones } = randomPhones(7);
  const once = mergeEvents(phones[0], phones[1]);
  const twice = mergeEvents(once.events, phones[1]);
  assert.deepEqual(twice.events, once.events);
  assert.equal(twice.added.length, 0);
});

test('a link without older versions gives the same group', () => {
  for (let seed = 1; seed <= 50; seed++) {
    const { phones } = randomPhones(seed);
    const short = latestEvents(phones[1]);
    assert.deepEqual(readGroup(short), readGroup(phones[1]));
    assert.deepEqual(
      readGroup(mergeEvents(phones[0], short).events),
      readGroup(mergeEvents(phones[0], phones[1]).events)
    );
  }
});

test('the same event id with other content is settled the same way on every phone', () => {
  const a = makeEvent([], { kind: 'g', value: { n: 'One' } });
  const b = { ...a, v: { n: 'Two' } };
  assert.deepEqual(mergeEvents([a], [b]).events, mergeEvents([b], [a]).events);
});

test('an edit made after a delete brings the expense back, and the other way round', () => {
  const r = random(3);
  const id = newId(ID.item);
  let ev = [makeEvent([], { kind: 'x', id, value: randomExpense(r) })];
  ev = [...ev, makeEvent(ev, { kind: 'x', id, value: null })];
  assert.equal(readGroup(ev).expenses.length, 0);
  ev = [...ev, makeEvent(ev, { kind: 'x', id, value: randomExpense(r) })];
  assert.equal(readGroup(ev).expenses.length, 1);
});

test('shares always add up to the amount and differ by at most one paisa', () => {
  const r = random(11);
  for (let i = 0; i < 2000; i++) {
    const amount = 1 + r.int(1e9);
    const v = Object.fromEntries(people.slice(0, 1 + r.int(4)).map((id) => [id, 1]));
    const parts = splitAmount(amount, { m: 'eq', v }, String(i));
    assert.equal(total(parts), amount);
    assert.ok(Math.max(...parts.values()) - Math.min(...parts.values()) <= 1);
  }
});

test('weighted shares stay exact for very large amounts', () => {
  const parts = splitAmount(9999999999999, { m: 'sh', v: { aaaaaaaa: 9999, bbbbbbbb: 10000, cccccccc: 1 } });
  assert.equal(total(parts), 9999999999999);
  assert.equal(parts.get('cccccccc'), Math.round(9999999999999 / 20000));
});

test('the odd paisa does not always fall on the same person', () => {
  const v = { aaaaaaaa: 1, bbbbbbbb: 1, cccccccc: 1 };
  const extra = new Set();
  for (let i = 0; i < 50; i++) {
    for (const [id, n] of splitAmount(100, { m: 'eq', v }, `seed${i}`)) if (n === 34) extra.add(id);
  }
  assert.equal(extra.size, 3);
});

test('settling up clears every balance with fewer payments than people', () => {
  const r = random(5);
  for (let i = 0; i < 500; i++) {
    const n = 2 + r.int(8);
    const list = Array.from({ length: n - 1 }, () => r.int(20001) - 10000);
    list.push(-list.reduce((a, b) => a + b, 0));
    const balances = new Map(list.map((b, k) => [`p${k}`, b]));
    const payments = settleUp(balances);
    assert.ok(payments.length < n);
    for (const { from, to, amount } of payments) {
      assert.ok(amount > 0);
      balances.set(from, balances.get(from) + amount);
      balances.set(to, balances.get(to) - amount);
    }
    assert.ok([...balances.values()].every((b) => b === 0));
  }
});

test('hiding a person keeps their expenses and balance', () => {
  let ev = [];
  for (const id of people.slice(0, 2)) ev.push(makeEvent(ev, { kind: 'm', id, value: { n: id } }));
  const value = { n: 'Hotel', a: 1000, d: '2026-12-01', p: { bbbbbbbb: 1000 }, s: { m: 'eq', v: { aaaaaaaa: 1, bbbbbbbb: 1 } } };
  ev.push(makeEvent(ev, { kind: 'x', id: newId(ID.item), value }));
  ev.push(makeEvent(ev, { kind: 'm', id: 'bbbbbbbb', value: { n: 'Bob', h: 1 } }));
  const group = readGroup(ev);
  assert.equal(group.expenses.length, 1);
  assert.equal(readBalances(group).get('bbbbbbbb'), 500);
});

test('refuses events that are not valid', () => {
  const x = { n: 'Tea', a: 100, d: '2026-12-01', p: { aaaaaaaa: 100 }, s: { m: 'eq', v: { aaaaaaaa: 1 } } };
  const good = makeEvent([], { kind: 'x', id: newId(ID.item), value: x });
  assert.deepEqual(cleanEvent(good), good);
  const bad = [
    { ...x, a: 0 }, { ...x, a: 1.5 }, { ...x, a: -100 }, { ...x, a: '100' }, { ...x, a: 1e15 },
    { ...x, n: '   ' }, { ...x, n: 'x'.repeat(121) }, { ...x, d: '2026-02-31' }, { ...x, d: 'today' },
    { ...x, p: { aaaaaaaa: 99 } }, { ...x, p: {} }, { ...x, p: [100] },
    { ...x, s: { m: 'ex', v: { aaaaaaaa: 99 } } }, { ...x, s: { m: 'eq', v: { aaaaaaaa: 2 } } },
    { ...x, s: { m: 'eq', v: {} } }, { ...x, s: { m: 'eq', v: { constructor: 1 } } }, { ...x, s: { m: 'zz', v: { aaaaaaaa: 1 } } }
  ];
  for (const v of bad) assert.equal(cleanEvent({ ...good, v }), null, JSON.stringify(v));
  assert.equal(cleanEvent({ ...good, i: '<img src=x>' }), null);
  assert.equal(cleanEvent({ ...good, t: 0 }), null);
  assert.equal(cleanEvent({ ...good, k: 'm', v: null }), null);
  assert.ok(cleanEvent({ ...good, v: null }));
});

test('two phones give a suggested payment the same id, and a repeat gets a new one', () => {
  const value = { n: 'Hotel', a: 1000, d: '2026-12-01', p: { aaaaaaaa: 1000 }, s: { m: 'eq', v: { aaaaaaaa: 1, bbbbbbbb: 1 } } };
  const start = [makeEvent([], { kind: 'x', id: newId(ID.item), value })];
  const due = { from: 'bbbbbbbb', to: 'aaaaaaaa', amount: 500 };
  const id = paymentId(start, due);
  assert.ok(isId(id, ID.item));
  const pay = (from, to) => ({ n: 'Payment', a: 500, d: '2026-12-02', p: { [from]: 500 }, s: { m: 'ex', v: { [to]: 500 } }, r: 1 });
  // Somebody else's payment on one of the phones makes no difference.
  const other = [...start, makeEvent(start, { kind: 'x', id: newId(ID.item), value: pay('cccccccc', 'dddddddd') })];
  assert.equal(paymentId(other, due), id);
  // Paid, given back, and due again: that is a second payment.
  let ev = [...start, makeEvent(start, { kind: 'x', id, value: pay('bbbbbbbb', 'aaaaaaaa') })];
  ev = [...ev, makeEvent(ev, { kind: 'x', id: newId(ID.item), value: pay('aaaaaaaa', 'bbbbbbbb') })];
  assert.notEqual(paymentId(ev, due), id);
  assert.notEqual(paymentId(start, { ...due, amount: 501 }), id);
});

const abroad = (original, paid, split, id = 'xxxxxxxx') => fromOriginal(original, { id, currency: 'INR', paid, split });

test('an expense in another currency is converted once and adds up on every phone', () => {
  const eur = { c: 'EUR', a: 4000, r: '98.2' };
  const three = { aaaaaaaa: 1, bbbbbbbb: 1, cccccccc: 1 };
  assert.deepEqual(abroad(eur, { aaaaaaaa: 4000 }, { m: 'eq', v: three }), { a: 392800, p: { aaaaaaaa: 392800 }, s: { m: 'eq', v: three }, o: eur });
  assert.equal(abroad({ c: 'VND', a: 1, r: '0.0034' }, { aaaaaaaa: 1 }, { m: 'eq', v: three }), null);

  const r = random(11);
  for (let n = 0; n < 500; n++) {
    const parts = () => Object.fromEntries(r.shuffle(people).slice(0, 1 + r.int(4)).map((id) => [id, 1 + r.int(5000)]));
    const v = parts();
    const a = total(new Map(Object.entries(v)));
    const [payer, other] = r.shuffle(people);
    const paid = a > 1 && r.int(2) ? { [payer]: a - 1, [other]: 1 } : { [payer]: a };
    const o = { c: r.pick(['EUR', 'JPY', 'KWD']), a, r: r.pick(['98.2', '0.58', '3.333333', '1200']), ...(r.int(2) && { i: 1 }) };
    const id = newId(ID.item);
    const value = abroad(o, paid, { m: 'ex', v }, id);
    if (!value) continue;
    assert.equal(total(new Map(Object.entries(value.p))), value.a);
    assert.equal(total(new Map(Object.entries(value.s.v))), value.a);
    // What one phone wrote is accepted by the next one, unchanged.
    const event = makeEvent([], { kind: 'x', id, value: { n: 'Food', d: '2026-12-01', ...value } });
    assert.deepEqual(cleanEvent(event, 'INR'), event);
    assert.equal(total(readBalances(readGroup([event]))), 0);
  }
});

test('parts of the largest amounts still add up after converting', () => {
  const paid = { aaaaaaaa: 3333333333333, bbbbbbbb: 3333333333333, cccccccc: 3333333333333 };
  const value = abroad({ c: 'EUR', a: 9999999999999, r: '0.987654321' }, paid, { m: 'ex', v: { aaaaaaaa: 9999999999998, dddddddd: 1 } });
  assert.equal(total(new Map(Object.entries(value.p))), value.a);
  assert.equal(total(new Map(Object.entries(value.s.v))), value.a);
});

test('refuses an amount in another currency that does not match the expense', () => {
  const split = { m: 'ex', v: { aaaaaaaa: 1000, bbbbbbbb: 3000 } };
  const value = { n: 'Food', d: '2026-12-01', ...abroad({ c: 'EUR', a: 4000, r: '98.2' }, { aaaaaaaa: 3000, bbbbbbbb: 1000 }, split) };
  const good = makeEvent([], { kind: 'x', id: 'xxxxxxxx', value });
  assert.deepEqual(cleanEvent(good, 'INR'), good);
  const { o } = value;
  const bad = [
    { ...o, r: '98.3' }, { ...o, r: '98.20' }, { ...o, r: 98.2 }, { ...o, i: 1 }, { ...o, a: 4001 }, { ...o, c: 'INR' }, { ...o, c: 'XXX' },
    { ...o, p: undefined }, { ...o, v: undefined }, { ...o, p: { aaaaaaaa: 1000, bbbbbbbb: 3000 } }, { ...o, v: { aaaaaaaa: 3000, bbbbbbbb: 1000 } }, null, 'EUR'
  ];
  for (const other of bad) assert.equal(cleanEvent({ ...good, v: { ...value, o: other } }, 'INR'), null, JSON.stringify(other));
  assert.equal(cleanEvent({ ...good, v: { ...value, a: value.a + 1 } }, 'INR'), null);
  assert.equal(cleanEvent(good, 'EUR'), null);
  assert.equal(cleanEvent(good), null);
});

test('refuses changes whose clock has run far ahead', () => {
  const mine = [makeEvent([], { kind: 'g', value: { n: 'Trip' } })];
  assert.equal(isTooFarAhead(mine, [{ ...mine[0], t: 5000 }]), false);
  assert.equal(isTooFarAhead(mine, [{ ...mine[0], t: 1e12 }]), true);
});
