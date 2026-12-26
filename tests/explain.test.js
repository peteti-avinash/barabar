import test from 'node:test';
import assert from 'node:assert/strict';
import { explain, moneyIn } from '../js/explain.js';

const names = { a: 'Asha', b: 'Ravi', c: 'Meena' };
const words = { nameOf: (id) => names[id], money: moneyIn('INR'), currency: 'INR' };
const say = (k, before, v) => explain({ k, e: 'x', v }, before, words);
const hotel = { n: 'Hotel', a: 90000, d: '2026-12-01', p: { a: 90000 }, s: { m: 'eq', v: { a: 1, b: 1, c: 1 } } };
const paid = { n: 'Payment', a: 24000, d: '2026-12-02', p: { b: 24000 }, s: { m: 'ex', v: { a: 24000 } }, r: 1 };

test('every part of an expense that changed is named', () => {
  const changes = [
    [{ n: 'Hostel' }, 'Hotel → Hostel'],
    [{ a: 80000, p: { a: 80000 } }, 'amount ₹900 → ₹800'],
    [{ p: { b: 90000 } }, 'paid by Asha → Ravi'],
    [{ d: '2026-12-05' }, 'date 2026-12-01 → 2026-12-05'],
    [{ s: { m: 'eq', v: { a: 1, b: 1 } } }, 'split equally between Asha, Meena, Ravi → equally between Asha, Ravi'],
    [{ s: { m: 'sh', v: { a: 2, b: 1 } } }, 'split equally between Asha, Meena, Ravi → by shares: Asha 2, Ravi 1'],
    [{ s: { m: 'ex', v: { b: 90000 } } }, 'split equally between Asha, Meena, Ravi → only Ravi']
  ];
  for (const [change, line] of changes) assert.deepEqual(say('x', hotel, { ...hotel, ...change }).details, [line]);
  assert.deepEqual(say('x', hotel, hotel).details, []);
});

test('a payment says who paid whom', () => {
  assert.equal(say('x', undefined, paid).headline, 'New: Ravi paid Asha ₹240');
  assert.equal(say('x', paid, null).headline, 'Deleted: Ravi paid Asha ₹240');
  const other = { ...paid, s: { m: 'ex', v: { c: 24000 } } };
  assert.deepEqual(say('x', paid, other).details, ['Ravi paid Asha ₹240 → Ravi paid Meena ₹240']);
});

test('a changed UPI ID is shown, old and new, with a warning', () => {
  const { details } = say('m', { n: 'Ravi', u: 'ravi@okbank' }, { n: 'Ravi', u: 'thief@okbank' });
  assert.deepEqual(details, ['UPI ID ravi@okbank → thief@okbank', 'Ask Ravi if this UPI ID is right before anyone pays it.']);
  assert.deepEqual(say('m', { n: 'Ravi' }, { n: 'Ravi', h: 1 }).details, ['has left the group']);
});

test('an amount in another currency is named, with its rate', () => {
  const plain = (lines) => lines.map((l) => l.replace(/\u00a0/g, ' '));
  const abroad = { ...hotel, a: 392800, p: { a: 392800 }, o: { c: 'EUR', a: 4000, r: '98.2' } };
  assert.deepEqual(plain(say('x', undefined, abroad).details), ['paid by Asha, split equally between Asha, Meena, Ravi, 2026-12-01', 'EUR 40 at 1 EUR = 98.2 INR']);
  const turned = { ...abroad, o: { c: 'EUR', a: 4000, r: '0.01', i: 1 }, a: 400000, p: { a: 400000 } };
  assert.deepEqual(plain(say('x', abroad, turned).details), ['amount ₹3,928 → ₹4,000', 'other currency EUR 40 at 1 EUR = 98.2 INR → EUR 40 at 1 INR = 0.01 EUR']);
  assert.deepEqual(plain(say('x', abroad, { ...hotel, a: 392800, p: { a: 392800 } }).details), ['other currency EUR 40 at 1 EUR = 98.2 INR → none']);
});

test('an expense that repeats says how often, from when, and what changed', () => {
  const rent = { ...hotel, n: 'Rent', d: '2027-01-31', q: 'm1' };
  const more = { ...rent, a: 100000, p: { a: 100000 }, d: '2027-02-28', j: 31 };
  const line = 'from 2027-01-31: Rent, ₹900, every month, paid by Asha, split equally between Asha, Meena, Ravi';
  const next = 'from 2027-02-28: Rent, ₹1,000, every month, paid by Asha, split equally between Asha, Meena, Ravi, on day 31 in longer months';
  assert.deepEqual(say('r', undefined, { l: [rent] }), { headline: 'New, repeats: Rent, ₹900', details: [line] });
  assert.deepEqual(say('r', { l: [rent] }, { l: [rent, more] }), { headline: 'Repeats: Rent, ₹900', details: [next] });
  assert.deepEqual(say('r', { l: [rent] }, { l: [more] }).details, [`no longer ${line}`, next]);
  assert.deepEqual(say('r', { l: [rent] }, { l: [rent], u: '2027-03-01' }).details, ['stopped, the last day is 2027-03-01']);
  assert.deepEqual(say('r', { l: [rent], u: '2027-03-01' }, { l: [rent] }).details, ['goes on again']);
  assert.match(say('r', undefined, { l: [{ ...rent, q: 'w3' }] }).details[0], /, every 3 weeks,/);
});
