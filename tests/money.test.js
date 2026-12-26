import test from 'node:test';
import assert from 'node:assert/strict';
import { convert, CURRENCIES, currencyNames, formatMoney, isRate, parseAmount, parseRate, parseSum, toPlain, withCode } from '../js/money.js';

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

test('reads exchange rates the way people type them', () => {
  const cases = [
    ['98.2', '98.2'], ['98,2', '98.2'], ['098.20', '98.2'], ['100', '100'], ['.0115', '0.0115'], ['0,034', '0.034'],
    ['1.085', '1.085'], ['26,000', '26000'], ['26.000', '26'], ['1,25,000', '125000'], ['26,150.5', '26150.5'], ['26.150,5', '26150.5'], ['0.0000385', '0.0000385'], ['12.', '12']
  ];
  for (const [text, rate] of cases) assert.equal(parseRate(text), rate, text);
  for (const text of ['', '0', '0.0', '-5', 'abc', '1.2.3', '1,2,3', '1,250.5.5', '1e5', '1234567890', '0.0000000001']) assert.equal(parseRate(text), null, text);
  for (const rate of ['0', '01', '1.50', '1.', '.5', '1,5', 1.5, '1e3', '-1']) assert.equal(isRate(rate), false, String(rate));
});

test('converts with the decimals of both currencies and rounds once', () => {
  assert.equal(convert(4000, 'EUR', 'INR', '98.2'), 392800);
  assert.equal(convert(1000, 'JPY', 'INR', '0.585'), 58500);
  assert.equal(convert(52000000, 'VND', 'EUR', '26000', true), 200000);
  assert.equal(convert(1250, 'KWD', 'INR', '290'), 36250);
  assert.equal(convert(100, 'USD', 'EUR', '0.915'), 92);
  assert.equal(convert(1, 'VND', 'INR', '0.0034'), null);
  assert.equal(convert(1e13, 'KWD', 'VND', '85000'), null);
  assert.equal(withCode(4000, 'EUR').replace(/\s/g, ' ').replace('40 EUR', 'EUR 40'), 'EUR 40');
});

test('sums in the amount field', () => {
  const sums = [
    ['12+3.50', 1550], ['12 + 3,50', 1550], ['100-0.01', 9999], ['100 − 40 – 10', 5000], ['3×80', 24000], ['3 x 80 * 2', 48000],
    ['1,250.50 + 1,25,000', 12625050], ['100÷3', 3333], ['100/3*3', 10000], ['200/3', 6667], ['250 × 1.18', 29500], ['10 + 2×5 − 8÷4', 1800],
    ['0.1+0.2', 30], ['500', 50000], ['99.50', 9950], ['1÷3+1÷3+1÷3', 100]
  ];
  for (const [text, amount] of sums) assert.equal(parseSum(text, 'INR'), amount, text);
  assert.equal(parseSum('1000×3÷7', 'JPY'), 429);
  assert.equal(parseSum('1.250+0.001', 'KWD'), 1251);
  for (const text of ['', '+', '12+', '12++3', '-5', '--5', '5-5', '5-9', '12×', '×12', '5÷0', '1.250+3', '12+abc', '12+3)', '2^3', '1e3+1', '1e13×100', '5×-2', '12+0'])
    assert.equal(parseSum(text, 'INR'), null, text);
});
