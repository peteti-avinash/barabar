import test from 'node:test';
import assert from 'node:assert/strict';
import { CURRENCIES, currencyNames, formatMoney, parseAmount, toPlain } from '../js/money.js';

test('reads amounts the way people type them', () => {
  const cases = [
    ['1250', 'INR', 125000], ['1250.5', 'INR', 125050], ['12,50', 'EUR', 1250], ['0.05', 'INR', 5],
    ['.5', 'INR', 50], ['1,250', 'INR', 125000], ['1,25,000', 'INR', 12500000],
    ['1,25,000.75', 'INR', 12500075], ['1.250,50', 'EUR', 125050], ['1 250,50', 'EUR', 125050],
    ['12.', 'INR', 1200], ['500', 'JPY', 500], ['1,500', 'JPY', 1500], ['1.250', 'KWD', 1250]
  ];
  for (const [text, currency, expected] of cases) {
    assert.equal(parseAmount(text, currency), expected, `${text} ${currency}`);
  }
});

test('refuses amounts that are wrong or could mean two things', () => {
  const cases = [
    ['', 'INR'], ['0', 'INR'], ['-5', 'INR'], ['abc', 'INR'], ['1.250', 'INR'], ['1.2345', 'INR'],
    ['1,2,3', 'INR'], ['1.2.3', 'INR'], ['1.5', 'JPY'], ['1,250', 'KWD'], ['1e5', 'INR'], [',', 'INR'],
    ['999999999999999', 'INR']
  ];
  for (const [text, currency] of cases) assert.equal(parseAmount(text, currency), null, `${text} ${currency}`);
});

test('writes amounts back exactly', () => {
  assert.equal(toPlain(12550, 'INR'), '125.50');
  assert.equal(toPlain(5, 'INR'), '0.05');
  assert.equal(toPlain(-5, 'INR'), '-0.05');
  assert.equal(toPlain(500, 'JPY'), '500');
  assert.equal(toPlain(1250, 'KWD'), '1.250');
  for (const n of [1, 99, 100, 12345, 9999999999999]) assert.equal(parseAmount(toPlain(n, 'INR'), 'INR'), n);
});

test('shows Indian grouping, and paise only when there are some', () => {
  assert.equal(formatMoney(12500000, 'INR', 'en-IN'), '₹1,25,000');
  assert.equal(formatMoney(12550, 'INR', 'en-IN'), '₹125.50');
});

test('every currency can be typed, shown and named', () => {
  assert.equal(new Set(CURRENCIES).size, CURRENCIES.length);
  const names = currencyNames();
  assert.deepEqual(names.slice(0, 4).map((c) => c.code), ['INR', 'USD', 'EUR', 'GBP']);
  assert.deepEqual(names.map((c) => c.code).sort(), [...CURRENCIES].sort());
  assert.equal(names.find((c) => c.code === 'PLN').name, 'Polish Zloty');
  for (const c of CURRENCIES) {
    for (const n of [1, 12345, 9999999999999]) assert.equal(parseAmount(toPlain(n, c), c), n, c);
    assert.match(formatMoney(123456, c, 'en'), /\d/, c);
  }
});

test('the smallest unit of a currency', () => {
  assert.equal(parseAmount('12.5', 'PLN'), 1250);
  assert.equal(parseAmount('1.250', 'TND'), 1250);
  assert.equal(parseAmount('12,500', 'CLP'), 12500);
  assert.equal(parseAmount('12.5', 'CLP'), null);
});
