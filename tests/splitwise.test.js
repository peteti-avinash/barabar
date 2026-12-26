import test from 'node:test';
import assert from 'node:assert/strict';
import { fromFileText, fromLinkText, toFileText, toLinkText, newGroupId } from '../js/codec.js';
import { readBalances, readGroup } from '../js/core.js';
import { OUTSIDER, readSplitwise, toEvents } from '../js/splitwise.js';

const HEAD = 'Date,Description,Category,Cost,Currency,Asha,Ravi,Meena';
const read = (...lines) => readSplitwise([HEAD, '', ...lines, ''].join('\n'));
const build = (part) => {
  const { events, ids } = toEvents(part, 'Trip', 0);
  const group = readGroup(events);
  const balances = readBalances(group);
  return { events, ids, group, balances: ids.map((id) => balances.get(id)), names: new Map(ids.map((id, n) => [id, part.people[n]])) };
};
const only = (line) => {
  const { group, names, balances } = build(read(line).parts[0]);
  const named = (record) => Object.fromEntries(Object.entries(record).map(([id, n]) => [names.get(id), n]).sort());
  const [x] = group.expenses;
  return { ...x, paid: named(x.paid), split: { m: x.split.m, v: named(x.split.v) }, balances };
};

test('one person paid and everyone shares alike', () => {
  const x = only('2026-12-01,Hotel,Hotel,900.00,INR,600.00,-300.00,-300.00');
  assert.deepEqual([x.title, x.date, x.amount, x.paid], ['Hotel', '2026-12-01', 90000, { Asha: 90000 }]);
  assert.deepEqual(x.split, { m: 'eq', v: { Asha: 1, Ravi: 1, Meena: 1 } });
  assert.deepEqual(x.balances, [60000, -30000, -30000]);
});

test('uneven parts, a payer who used nothing, and several payers', () => {
  assert.deepEqual(only('2026-12-01,Taxi,Taxi,100.00,INR,-20.00,70.00,-50.00').split, { m: 'ex', v: { Asha: 2000, Ravi: 3000, Meena: 5000 } });
  assert.deepEqual(only('2026-12-01,Gift,Gifts,100.00,INR,100.00,-50.00,-50.00').split, { m: 'eq', v: { Ravi: 1, Meena: 1 } });
  const x = only('2026-12-01,Food,Food,100.00,INR,30.00,20.00,-50.00');
  assert.deepEqual([x.paid, x.split.v], [{ Asha: 5500, Ravi: 4500 }, { Asha: 2500, Meena: 5000, Ravi: 2500 }]);
  assert.deepEqual(x.balances, [3000, 2000, -5000]);
});

test('an equal split with a spare paisa stays an equal split', () => {
  for (const nets of ['66.66,-33.33,-33.33', '66.67,-33.34,-33.33', '66.67,-33.33,-33.34']) {
    for (let i = 0; i < 20; i++) {
      const x = only(`2026-12-01,Tea,Food,100.00,INR,${nets}`);
      assert.equal(x.split.m, 'eq', nets);
      assert.deepEqual(x.balances, nets.split(',').map((n) => Math.round(n * 100)));
    }
  }
  assert.equal(only('2026-12-01,Tea,Food,100.00,INR,66.65,-33.35,-33.30').split.m, 'ex');
});

test('a payment is a payment, and a refund turns the balances around', () => {
  const paid = only('2026-12-02,Ravi paid Asha,Payment,300.00,INR,-300.00,300.00,0.00');
  assert.deepEqual([paid.repayment, paid.paid, paid.split.v], [true, { Ravi: 30000 }, { Asha: 30000 }]);
  assert.equal(only('2026-12-02,Lunch for Asha,Food,300.00,INR,-300.00,300.00,0.00').repayment, false);
  assert.deepEqual(only('2026-12-03,Refund,General,-9.00,INR,-6.00,3.00,3.00').balances, [-600, 300, 300]);
});

test('quotes, commas, line breaks, emoji and Windows line ends in a file', () => {
  const text = `\ufeff${HEAD}\r\n\r\n2026-12-01,"Fish, ""fried""\nand rice 🍛",Food,"1,200.00",INR,800.00,-400.00,-400.00\r\n`;
  const { group } = build(readSplitwise(text).parts[0]);
  assert.deepEqual([group.expenses[0].title, group.expenses[0].amount], ['Fish, "fried" and rice 🍛', 120000]);
  const other = text.replaceAll('"1,200.00"', '1200.00').replace('"Fish, ""fried""\nand rice 🍛"', 'Fish').replaceAll(',', ';');
  assert.equal(build(readSplitwise(other).parts[0]).group.expenses[0].amount, 120000);
});

test('the total row is only a check', () => {
  const row = '2026-12-01,Hotel,Hotel,900.00,INR,600.00,-300.00,-300.00';
  const good = read(row, '', '2026-12-05,Total balance, , ,INR,600.00,-300.00,-300.00').parts[0];
  assert.deepEqual([good.entries.length, good.differs], [1, []]);
  const bad = read(row, '2026-12-05,Total balance, , ,INR,700.00,-400.00,-300.00').parts[0];
  assert.deepEqual(bad.differs.map((d) => d.name), ['Asha', 'Ravi']);
});

test('decimal commas, headings in another language and a total without a currency', () => {
  const text = 'Datum,Beschreibung,Kategorie,Kosten,Währung,Asha,Ravi\n2026-12-01,Brot,Allgemein,"7,2",EUR,"3,60","-3,60"\n2026-12-02,Ausgleich,Zahlung,"3,60",EUR,"-3,60","3,60"\n,,,,,"0,00","0,00"\n';
  const { group, balances } = build(readSplitwise(text).parts[0]);
  assert.deepEqual(group.expenses.map((x) => [x.amount, x.repayment]), [[360, true], [720, false]]);
  assert.deepEqual(balances, [0, 0]);
});

test('rounding goes to the payer, and a missing person is added', () => {
  const near = read('2026-12-01,Tea,Food,10.00,INR,6.67,-3.33,-3.33').parts[0];
  assert.deepEqual([near.people.length, near.balances], [3, [666, -333, -333]]);
  const gone = read('2026-12-01,Tea,Food,100.00,INR,75.00,-25.00,-25.00').parts[0];
  assert.deepEqual([gone.people.at(-1), gone.balances], [OUTSIDER, [7500, -2500, -2500, -2500]]);
  assert.deepEqual(build(gone).balances, gone.balances);
});

test('each currency becomes its own group, and an unknown one is named', () => {
  const sheet = read('2026-12-01,Tea,Food,90.00,INR,60.00,-30.00,-30.00', '2026-12-01,Sushi,Food,900,JPY,600.0,-300.00,-300', '2026-12-01,Soup,Food,90.00,HRK,60.00,-30.00,-30.00',
    '2026-12-02,Own coffee,Food,5.00,INR,0.00,0.00,0.00');
  assert.deepEqual(sheet.parts.map((p) => [p.currency, p.balances, p.skipped]), [['INR', [6000, -3000, -3000], 1], ['JPY', [600, -300, -300], 0]]);
  assert.deepEqual(sheet.unknown, ['HRK']);
});

test('parts of a unit are rounded where a currency has none', () => {
  const [part] = read('2026-12-01,Cena,Food,1000.00,CLP,666.67,-333.33,-333.34', '2026-12-02,Taxi,Fun,500.5,CLP,-250.25,250.25,0.00').parts;
  assert.deepEqual([part.people.length, part.balances, part.differs], [3, [416, -83, -333], []]);
  assert.deepEqual(build(part).balances, part.balances);
});

test('amounts with a decimal comma, also where a currency has no or three decimals', () => {
  const sheet = read('2026-12-01,Cena,Food,"1000,00",CLP,"666,67","-333,33","-333,34"', '2026-12-01,Hotel,Food,"1.200,50",CLP,"1.200,50","-1.200,50","0,00"',
    '2026-12-01,Dates,Food,"9,000",TND,"3,605","-3,605","0,000"', '2026-12-01,Tea,Food,"90,00",INR,"60,00","-30,00","-30,00"');
  assert.deepEqual(sheet.parts.map((p) => [p.currency, p.balances]), [['CLP', [1867, -1534, -333]], ['TND', [3605, -3605, 0]], ['INR', [6000, -3000, -3000]]]);
  assert.deepEqual(read('2026-12-01,Cena,Food,"2,500",CLP,"1,250","-1,250",0').parts[0].balances, [1250, -1250, 0]);
});

test('three digits after a dot are refused where a currency has no decimals', () => {
  assert.throws(() => read('2026-12-01,Sushi,Food,1.250,JPY,1.250,-1.250,0'), { message: 'line' });
  assert.throws(() => read('2026-12-01,Sushi,Food,900,JPY,lots,-300,0'), { message: 'line' });
});

test('rounding alone is not reported as a missing entry', () => {
  const rows = Array.from({ length: 3 }, () => '2026-12-01,Cena,Food,200.80,CLP,100.40,-100.40,0.00');
  assert.deepEqual(read(...rows, '2026-12-05,Total balance, , ,CLP,301.20,-301.20,0.00').parts[0].differs, []);
  assert.deepEqual(read(...rows, '2026-12-05,Total balance, , ,CLP,401.20,-401.20,0.00').parts[0].differs.map((d) => d.name), ['Asha', 'Ravi']);
});

test('names that Barabar could not keep apart are changed', () => {
  const text = `Date,Description,Category,Cost,Currency,Asha,asha,,${'x'.repeat(80)}\n2026-12-01,Tea,Food,4.00,INR,3.00,-1.00,-1.00,-1.00`;
  const { people } = readSplitwise(text).parts[0];
  assert.deepEqual(people.slice(0, 3), ['Asha', 'asha 2', 'Person 3']);
  assert.equal(people[3].length, 36);
});

test('says which line is wrong, and refuses other files', () => {
  const good = '2026-12-01,Tea,Food,90.00,INR,60.00,-30.00,-30.00';
  for (const bad of ['2026-02-30,Tea,Food,90.00,INR,60.00,-30.00,-30.00', '2026-12-01,Tea,Food,lots,INR,60.00,-30.00,-30.00', '2026-12-01,Tea,Food,90.00,INR,60.005,-30.00,-30.00', '2026-12-01,Tea,Food,90.00,INR,60.00']) {
    assert.throws(() => read(good, bad), { message: 'line', line: 4 }, bad);
  }
  for (const other of ['', 'hello', '{"app":"barabar"}', 'a,b,c,d,e,f,g\n1,2,3,4,5,6,7', HEAD]) assert.throws(() => readSplitwise(other), { message: 'notours' });
});

test('200 random groups keep every balance, also after a link and a file', async () => {
  let seed = 7;
  const random = (n) => (seed = (seed * 48271) % 2147483647) % n;
  for (let round = 0; round < 200; round++) {
    const size = 2 + random(6);
    const lines = Array.from({ length: 1 + random(12) }, (_, n) => {
      const nets = Array.from({ length: size - 1 }, () => random(3) ? random(20001) - 10000 : 0);
      nets.push(-nets.reduce((a, b) => a + b, 0));
      const lent = nets.reduce((a, b) => a + Math.max(0, b), 0);
      return `2026-12-0${1 + (n % 9)},Entry ${n},General,${((lent + random(5000)) / 100).toFixed(2)},INR,${nets.map((c) => (c / 100).toFixed(2)).join()}`;
    });
    const [part] = readSplitwise(`${HEAD.split(',').slice(0, 5)},${Array.from({ length: size }, (_, n) => `P${n}`)}\n${lines.join('\n')}`).parts;
    if (!part) continue;
    const { events, ids, balances } = build(part);
    assert.deepEqual(balances, part.balances);
    if (round % 20) continue;
    const group = { id: newGroupId(), currency: 'INR', events };
    for (const back of [await fromLinkText(await toLinkText(group)), fromFileText(toFileText([group]))[0]]) {
      const again = readBalances(readGroup(back.events));
      assert.deepEqual(ids.map((id) => again.get(id)), part.balances);
    }
  }
});

test('entries of one day stay in the order of the file', () => {
  const rows = ['One', 'Two', 'Three'].map((t) => `2026-12-01,${t},Food,90.00,INR,60.00,-30.00,-30.00`);
  assert.deepEqual(build(read(...rows).parts[0]).group.expenses.map((x) => x.title), ['Three', 'Two', 'One']);
});

test('the category comes along when the title does not already say it', () => {
  assert.equal(only('2026-12-01,Lunch,Dining out,900.00,INR,600.00,-300.00,-300.00').category, undefined);
  assert.equal(only('2026-12-01,Shanti,Dining out,900.00,INR,600.00,-300.00,-300.00').category, 'food');
  assert.equal(only('2026-12-01,January,TV/Phone/Internet,900.00,INR,600.00,-300.00,-300.00').category, 'home');
  assert.equal(only('2026-12-01,Shanti,General,900.00,INR,600.00,-300.00,-300.00').category, undefined);
  assert.equal(only('2026-12-01,Ravi paid Asha,Payment,300.00,INR,-300.00,300.00,0.00').category, undefined);
});
