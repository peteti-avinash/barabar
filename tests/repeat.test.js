import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cleanEvent, ID, isId, makeEvent, mergeEvents, newId, paymentId, readBalances, readGroup, repeated, repeatId, settleUp
} from '../js/core.js';
import { changeRule, dueDates, HOW_OFTEN, nextDue } from '../js/repeat.js';

const [asha, ravi] = ['aaaaaaaa', 'bbbbbbbb'];
const rent = (d, a = 10001, q = 'm1') => ({ n: 'Rent', a, d, p: { [asha]: a }, s: { m: 'eq', v: { [asha]: 1, [ravi]: 1 } }, q });
const dates = (rule, today) => dueDates(rule, today).map((x) => x.date);
const RULE = 'cccccccc';

function flat(value = { l: [rent('2027-01-01')] }) {
  const events = [];
  events.push(makeEvent(events, { kind: 'g', value: { n: 'Flat' } }));
  for (const id of [asha, ravi]) events.push(makeEvent(events, { kind: 'm', id, value: { n: id } }));
  events.push(makeEvent(events, { kind: 'r', id: RULE, value }));
  return events;
}
const change = (events, kind, id, value) => [...events, makeEvent(events, { kind, id, value })];
const both = (a, b, today) => {
  const [one, two] = [readGroup(mergeEvents(a, b).events, today), readGroup(mergeEvents(b, a).events, today)];
  assert.deepEqual(one, two);
  return one;
};
const amounts = (group) => group.expenses.filter((x) => !x.repayment).map((x) => [x.date, x.amount]);

test('counts from the first date, also at the end of short months', () => {
  assert.deepEqual(dates({ l: [rent('2027-01-31')] }, '2027-05-31'), ['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30', '2027-05-31']);
  assert.deepEqual(dates({ l: [rent('2028-02-29', 1, 'm12')] }, '2032-12-31'), ['2028-02-29', '2029-02-28', '2030-02-28', '2031-02-28', '2032-02-29']);
  assert.deepEqual(dates({ l: [rent('2027-12-24', 1, 'w1')] }, '2028-01-10'), ['2027-12-24', '2027-12-31', '2028-01-07']);
  assert.deepEqual(dates({ l: [rent('2027-11-30', 1, 'm3')] }, '2028-06-01'), ['2027-11-30', '2028-02-29', '2028-05-30']);
  assert.deepEqual(dates({ l: [rent('2027-01-31')] }, '2027-01-30'), []);
  assert.deepEqual(dates({ l: [rent('2027-01-01')], u: '2027-02-10' }, '2027-06-01'), ['2027-01-01', '2027-02-01']);
});

test('the date shown as next is the one that comes next', () => {
  for (const [q] of HOW_OFTEN) {
    for (const first of ['2027-01-31', '2028-02-29', '2027-12-30']) {
      const rule = { l: [rent(first, 1, q)] };
      const all = dates(rule, '2036-01-01');
      for (let i = 1; i < all.length; i++) assert.equal(nextDue(rule, all[i - 1]).date, all[i]);
      assert.equal(nextDue(rule, '2026-12-31').date, first);
    }
  }
  assert.equal(nextDue({ l: [rent('2027-01-01')], u: '2027-03-05' }, '2027-03-05'), null);
});

test('a change counts from its own date and leaves earlier ones alone', () => {
  const rule = changeRule({ l: [rent('2027-01-31')] }, rent('2027-03-31', 12000));
  assert.deepEqual(dueDates(rule, '2027-04-30').map((x) => [x.date, x.version.a]), [['2027-01-31', 10001], ['2027-02-28', 10001], ['2027-03-31', 12000], ['2027-04-30', 12000]]);
  assert.equal(nextDue(rule, '2027-02-01').version.a, 10001);
  // Changing it from 28 February on, which was meant for the 31st.
  const short = changeRule({ l: [rent('2027-01-31')] }, rent('2027-02-28', 12000));
  assert.deepEqual(dates(short, '2027-04-30'), ['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30']);
  assert.deepEqual(dates(changeRule(short, rent('2027-04-30', 13000)), '2027-05-31').at(-1), '2027-05-31');
  // A day that somebody chose stays that day.
  assert.deepEqual(dates(changeRule({ l: [rent('2027-01-31')] }, rent('2027-02-20')), '2027-03-31'), ['2027-01-31', '2027-02-20', '2027-03-20']);
  assert.deepEqual(changeRule(rule, rent('2027-03-31', 13000)).l.map((v) => v.a), [10001, 13000]);
  // A later change is replaced by one that starts before it.
  const later = changeRule({ l: [rent('2027-01-31')] }, rent('2027-04-30', 12000));
  assert.deepEqual(changeRule(later, rent('2027-02-28', 13000)).l.map((v) => [v.d, v.a, v.j]), [['2027-01-31', 10001, undefined], ['2027-02-28', 13000, 31]]);
  const moved = changeRule({ l: [rent('2027-01-31')] }, rent('2027-04-15', 12000));
  assert.deepEqual(dates(changeRule(moved, rent('2027-02-28', 13000)), '2027-04-30'), ['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30']);
});

test('expenses that repeat count in the balances, up to today', () => {
  const events = flat();
  assert.deepEqual(amounts(readGroup(events)), []);
  const group = readGroup(events, '2027-03-15');
  assert.deepEqual(amounts(group), [['2027-03-01', 10001], ['2027-02-01', 10001], ['2027-01-01', 10001]]);
  assert.ok(group.expenses.every((x) => isId(x.id, ID.item) && x.rule === RULE));
  const balances = readBalances(group);
  assert.equal(balances.get(asha) + balances.get(ravi), 0);
  assert.ok(Math.abs(balances.get(asha) - 15001) <= 1);
});

test('an edit or a deletion made while the other phone is behind wins on both', () => {
  const start = flat();
  const february = repeatId(RULE, '2027-02-01');
  const edited = change(start, 'x', february, { ...rent('2027-02-03', 9000), q: undefined });
  const behind = change(start, 'x', newId(ID.item), { ...rent('2027-02-10', 500), n: 'Milk' });
  assert.deepEqual(amounts(both(edited, behind, '2027-03-01')), [['2027-03-01', 10001], ['2027-02-10', 500], ['2027-02-03', 9000], ['2027-01-01', 10001]]);
  const deleted = change(start, 'x', february, null);
  assert.deepEqual(amounts(both(deleted, start, '2027-03-01')), [['2027-03-01', 10001], ['2027-01-01', 10001]]);
});

test('stopping or changing it reaches a phone that was behind, without anything counted twice', () => {
  const start = flat();
  const [rule] = start.slice(-1);
  const stopped = change(start, 'r', RULE, { ...rule.v, u: '2027-02-15' });
  const behind = change(start, 'x', newId(ID.item), { ...rent('2027-04-10', 500), n: 'Milk' });
  assert.equal(amounts(readGroup(behind, '2027-04-10')).length, 5);
  assert.deepEqual(amounts(both(stopped, behind, '2027-04-10')).map(([d]) => d), ['2027-04-10', '2027-02-01', '2027-01-01']);

  const dearer = change(start, 'r', RULE, changeRule(rule.v, rent('2027-03-01', 12000)));
  const march = change(start, 'x', repeatId(RULE, '2027-03-01'), { ...rent('2027-03-01', 11000), q: undefined });
  assert.deepEqual(amounts(both(dearer, march, '2027-04-01')), [['2027-04-01', 12000], ['2027-03-01', 11000], ['2027-02-01', 10001], ['2027-01-01', 10001]]);
});

test('a stop and a price change made apart: one is kept, the same on both phones', () => {
  const start = flat();
  const rule = start.at(-1).v;
  const stopped = change(start, 'r', RULE, { ...rule, u: '2027-02-15' });
  const dearer = change(start, 'r', RULE, changeRule(rule, rent('2027-03-01', 12000)));
  const group = both(stopped, dearer, '2027-04-05');
  assert.ok([2, 4].includes(group.expenses.length));
});

test('settling up every month, marked as paid on both phones, counts once a month', () => {
  let [one, two] = [flat(), flat()];
  two = mergeEvents(one, []).events;
  for (const month of ['01', '02', '03', '04']) {
    const today = `2027-${month}-05`;
    const ids = [one, two].map((events) => {
      const [due] = settleUp(readBalances(readGroup(events, today)));
      assert.ok(due, month);
      const id = paymentId(events, due);
      return { id, due };
    });
    assert.equal(ids[0].id, ids[1].id);
    const pay = (events, { id, due: { from, to, amount } }) => change(events, 'x', id, { n: 'Payment', a: amount, d: today, p: { [from]: amount }, s: { m: 'ex', v: { [to]: amount } }, r: 1 });
    [one, two] = [pay(one, ids[0]), pay(two, ids[1])];
    one = mergeEvents(one, two).events;
    two = mergeEvents(two, one).events;
    const group = readGroup(one, today);
    assert.equal(group.expenses.filter((x) => x.repayment).length, Number(month));
    assert.deepEqual([...readBalances(group).values()], [0, 0]);
  }
});

test('ids never clash, over 500 rules and ten years of weeks', () => {
  const ids = new Set();
  const weeks = dates({ l: [rent('2027-01-01', 1, 'w1')] }, '2036-12-31');
  for (let i = 0; i < 500; i++) {
    const rule = newId(ID.item);
    for (const date of weeks) ids.add(repeatId(rule, date));
  }
  assert.ok(ids.size >= 500 * weeks.length - 1, `${500 * weeks.length - ids.size} clashes`);
  // Never change how ids are made: phones would count an edited expense twice.
  assert.deepEqual([repeatId('cccccccc', '2027-01-01'), repeatId('a2b3c4d5', '2031-12-31')], ['5tbwfdza', '32y5ju2s']);
});

test('only valid rules are accepted', () => {
  const event = (value) => ({ i: 'a'.repeat(10), t: 5, w: 5, b: '', k: 'r', e: RULE, v: value });
  const good = rent('2027-01-31');
  const accepts = [{ l: [good] }, { l: [good], u: '2027-05-05' }, { l: [good, rent('2027-02-28')] }, { l: [{ ...rent('2027-02-28'), j: 31 }] }];
  for (const v of accepts) assert.deepEqual(cleanEvent(event(v), 'INR').v, v);
  assert.deepEqual(cleanEvent(event({ l: [{ ...good, extra: 1 }], more: 2 }), 'INR').v, { l: [good] });
  const refuses = [
    null, {}, { l: [] }, { l: [null] }, { l: good }, { l: [good], u: 'soon' }, { l: [good], u: null },
    { l: [rent('2027-02-01'), rent('2027-02-01')] }, { l: [rent('2027-03-01'), rent('2027-02-01')] },
    { l: [rent('0001-01-01', 5, 'w1')] }, { l: [{ ...good, r: 1 }] }, { l: [{ ...good, a: 5 }] }, { l: Array(501).fill(good) },
    { l: [{ ...good, o: { c: 'EUR', a: 100, r: '90' } }] },
    ...[undefined, '', 'd1', 'm0', 'w0', 'w53', 'm61', 'm-1', 'm1.5', 'm01', 1, ['m1'], 'm1 '].map((q) => ({ l: [{ ...good, q }] })),
    ...[31, 28, 32, 30.5, '31', null].map((j) => ({ l: [{ ...rent('2027-02-20'), j }] })),
    { l: [{ ...rent('2027-02-28', 5, 'w1'), j: 31 }] }, { l: [{ ...rent('2027-02-28'), j: 28 }] }
  ];
  for (const v of refuses) assert.equal(cleanEvent(event(v), 'INR'), null, JSON.stringify(v));
});

test('a file made to freeze the app is read in reasonable time', () => {
  let events = flat();
  for (let i = 0; i < 300; i++) events.push({ ...events.at(-1), i: newId(ID.event), e: newId(ID.item), v: { l: [rent('2020-01-01', 7, 'w1')] } });
  const start = Date.now();
  const found = repeated(events, '2027-01-01');
  assert.ok(found.size > 100000);
  assert.ok(Date.now() - start < 3000, `${Date.now() - start} ms`);
});
