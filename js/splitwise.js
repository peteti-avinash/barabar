// Reads the spreadsheet Splitwise saves for a group ("Export as spreadsheet"):
//
//   Date,Description,Category,Cost,Currency,Asha,Ravi
//   2026-12-01,Dinner,Dining out,900.00,INR,450.00,-450.00
//   2026-12-05,Total balance, , ,INR,450.00,-450.00
//
// The numbers under the names are not what each person paid. They are how much
// the row changed that person's balance. Who paid is worked out from them, so
// that every balance ends up the same as in Splitwise.

import { guessCategory } from './categories.js';
import { ReadError } from './codec.js';
import { cleanEvent, ID, isDate, makeEvent, newId, splitAmount } from './core.js';
import { CURRENCIES, decimalsOf, MAX_AMOUNT, parseAmount } from './money.js';

const FIXED = 5;
const MAX_ROWS = 10000;
const MAX_PEOPLE = 100;
// Splitwise writes the category in the language of the account. A payment in
// another language comes in as an ordinary entry, with the same balances.
const PAYMENT = ['payment', 'zahlung'];
// Only the clear ones, in English. The others are worked out from the title.
const CATEGORY = new Map(Object.entries({
  food: 'Dining out,Food and drink,Liquor',
  groceries: 'Groceries',
  home: 'Rent,Mortgage,Utilities,Cleaning,Electricity,Heat/gas,Trash,TV/Phone/Internet,Water,Household supplies,Furniture,Maintenance,Services',
  travel: 'Transportation,Bicycle,Bus/train,Car,Gas/fuel,Parking,Plane,Taxi',
  stay: 'Hotel',
  fun: 'Entertainment,Games,Movies,Music,Sports',
  shopping: 'Clothing,Electronics,Gifts',
  health: 'Medical expenses'
}).flatMap(([code, names]) => names.toLowerCase().split(',').map((name) => [name, code])));
export const OUTSIDER = 'Not in the file';

const sum = (numbers) => numbers.reduce((a, b) => a + b, 0);
const badLine = (line) => Object.assign(new ReadError('line'), { line });

/** Rows of a CSV file, each with the line it starts on. Skips blank rows. */
function readRows(text, separator) {
  const rows = [];
  let [cells, cell, quoted, line, start] = [[], '', false, 1, 1];
  const endRow = () => {
    cells.push(cell);
    if (cells.some((c) => c.trim())) rows.push({ line: start, cells });
    [cells, cell] = [[], ''];
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '\n') line++;
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') cell += text[++i];
      else quoted = false;
    } else if (c === '"' && !cell.trim()) [quoted, cell] = [true, ''];
    else if (c === separator) [cells, cell] = [[...cells, cell], ''];
    else if (c === '\n') {
      endRow();
      start = line;
    } else if (c !== '\r') cell += c;
  }
  endRow();
  return rows;
}

/**
 * Like parseAmount, but zero and minus are fine, and a dot is always the
 * decimal point. `comma` says that this file uses a comma for it. Currencies
 * without decimals are rounded.
 */
function readAmount(text, currency, comma) {
  const s = text.replace(/\s/g, '');
  const digits = s.replace(/^[-+]/, '');
  if (/^0*([.,]0*)?$/.test(digits)) return 0;
  const decimals = decimalsOf(currency);
  const plain = /^(\d+)\.(\d+)$/.exec(comma && decimals === 3 ? digits.replace(/^(\d+),(\d{3})$/, '$1.$2') : digits);
  let amount;
  if (!decimals) {
    amount = parseAmount(digits, currency);
    // Not 1.250, which could be one or a thousand.
    const hundredths = amount === null && !(plain?.[2].length > 2) ? parseAmount(digits, 'INR') : null;
    if (hundredths !== null) amount = Math.round(hundredths / 100);
  } else if (plain) {
    const part = plain[2].replace(/0+$/, '');
    amount = part.length > decimals ? null : Number(plain[1] + part.padEnd(decimals, '0'));
  } else amount = parseAmount(digits, currency);
  if (amount === null || amount > MAX_AMOUNT) return null;
  return s[0] === '-' ? -amount : amount;
}

const shorten = (text, max) => text.replace(/\s+/g, ' ').trim().slice(0, max).replace(/[\ud800-\udbff]$/, '');

/** Names as Barabar needs them: not empty, not too long, no two the same. */
function cleanNames(cells) {
  const taken = new Set([OUTSIDER.toLowerCase()]);
  return cells.map((cell, n) => {
    const name = shorten(cell, 36) || `Person ${n + 1}`;
    let unique = name;
    for (let i = 2; taken.has(unique.toLowerCase()); i++) unique = `${name} ${i}`;
    taken.add(unique.toLowerCase());
    return unique;
  });
}

/**
 * One part for each currency, because a group here has only one.
 * `balances` follow the order of `people`. `differs` lists the people whose
 * total in the file is not what the rows add up to.
 */
export function readSplitwise(text) {
  const content = text.replace(/^\ufeff/, '');
  const rows = [',', ';', '\t'].map((s) => readRows(content, s)).find((r) => r[0]?.cells.length >= FIXED + 2);
  if (!rows) throw new ReadError('notours');
  const head = rows.shift().cells;
  while (head.length > FIXED + 2 && !head.at(-1).trim()) head.pop();
  const looksRight = ({ cells }) => /^\d{4}-\d\d-\d\d/.test(cells[0].trim()) && /^[A-Z]{3}$/.test(cells[4]?.trim());
  if (!rows.some(looksRight)) throw new ReadError('notours');
  if (rows.length > MAX_ROWS || head.length - FIXED > MAX_PEOPLE) throw new ReadError('toobig');

  const names = cleanNames(head.slice(FIXED));
  const amounts = rows.flatMap(({ cells }) => cells.slice(FIXED).map((c) => c.trim()));
  const comma = amounts.some((c) => /,\d{1,2}$/.test(c)) || !amounts.some((c) => c.includes('.'));
  const parts = new Map();
  const unknown = new Set();
  for (const { line, cells } of rows) {
    const currency = cells[4]?.trim();
    // Some exports end in a total without a currency, which can't be checked.
    if (cells.slice(0, FIXED).every((c) => !c.trim())) continue;
    if (!/^[A-Z]{3}$/.test(currency) || cells.length < head.length) throw badLine(line);
    if (!CURRENCIES.includes(currency)) {
      unknown.add(currency);
      continue;
    }
    if (!parts.has(currency)) parts.set(currency, { currency, people: [...names], entries: [], skipped: 0, slack: 0, total: null });
    const part = parts.get(currency);
    const nets = names.map((_, n) => readAmount(cells[FIXED + n], currency, comma));
    if (nets.includes(null)) throw badLine(line);
    // Each rounded line can be one off from the total that Splitwise shows.
    if (!decimalsOf(currency) && cells.slice(FIXED).some((c) => /[.,](?!0+$)\d+$/.test(c.trim()))) part.slack++;
    if (!cells[3].trim()) {
      part.total = nets;
      continue;
    }
    const cost = readAmount(cells[3], currency, comma);
    const date = cells[0].trim().slice(0, 10);
    if (cost === null || !isDate(date)) throw badLine(line);

    const off = sum(nets);
    if (Math.abs(off) > names.length) {
      if (part.people.length === names.length) part.people.push(OUTSIDER);
      nets.push(-off);
    } else if (off) {
      nets[nets.indexOf(Math.max(...nets))] -= off;
      part.slack += Math.abs(off);
    }
    if (nets.every((n) => !n)) part.skipped++;
    else part.entries.push({ line, date, cost, nets, title: shorten(cells[1], 120) || 'Expense', category: CATEGORY.get(cells[2].trim().toLowerCase()), payment: PAYMENT.includes(cells[2].trim().toLowerCase()) });
  }

  return {
    unknown: [...unknown],
    parts: [...parts.values()].filter((p) => p.entries.length).map(({ slack, total, ...part }) => {
      const balances = part.people.map((_, n) => sum(part.entries.map((e) => e.nets[n] ?? 0)));
      const differs = (total ?? []).flatMap((theirs, n) => (Math.abs(theirs - balances[n]) > slack ? [{ name: names[n], theirs, ours: balances[n] }] : []));
      return { ...part, balances, differs };
    })
  };
}

/** The entry that changes everybody's balance by exactly `nets`. */
function toValue({ title, date, cost, nets, category, payment }, ids, id) {
  const gave = ids.filter((_, n) => nets[n] > 0);
  const lent = sum(nets.filter((n) => n > 0));
  // What the cost leaves after the others' parts is what the payers used
  // themselves. A refund has a cost below zero and leaves nothing.
  const amount = Math.max(cost, lent);
  const own = splitAmount(amount - lent, { m: 'eq', v: Object.fromEntries(gave.map((p) => [p, 1])) }, id);
  const [paid, shares] = [{}, {}];
  ids.forEach((p, n) => {
    const part = own.get(p) ?? 0;
    if (nets[n] > 0) paid[p] = nets[n] + part;
    if (nets[n] < 0) shares[p] = -nets[n];
    else if (part) shares[p] = part;
  });
  const users = Object.keys(shares);
  const value = { n: title, a: amount, d: date, p: paid };
  if (payment && gave.length === 1 && users.length === 1) return { ...value, s: { m: 'ex', v: shares }, r: 1 };
  if (category && category !== guessCategory(title)) value.c = category;
  const alike = { m: 'eq', v: Object.fromEntries(users.map((p) => [p, 1])) };
  return { ...value, s: isSplit(amount, alike, id, shares) ? alike : { m: 'ex', v: shares } };
}

const isSplit = (amount, split, id, shares) => [...splitAmount(amount, split, id)].every(([p, n]) => shares[p] === n);

/**
 * Who gets the spare paisa of an equal split depends on the id of the entry.
 * So look for an id that gives it to the same person as Splitwise did. Then
 * the entry stays "equally" and is easy to edit later.
 */
function makeEntry(entry, ids) {
  let first;
  for (let i = 0; i < 60; i++) {
    const id = newId(ID.item);
    const value = toValue(entry, ids, id);
    first ??= { id, value };
    if (value.r || value.s.m === 'eq') return { id, value };
    const parts = Object.values(value.s.v);
    if (Math.max(...parts) - Math.min(...parts) > 1) break;
  }
  return first;
}

/** Everything needed to save one part as a group. `me` is a place in `people`. */
export function toEvents(part, name, me, now = Date.now()) {
  const events = [];
  const ids = part.people.map(() => newId(ID.item));
  // Each event is made a second after the one before, so that entries of the
  // same day stay in the order they have in the file.
  const total = part.entries.length + ids.length + 1;
  const push = (change, line) => {
    const event = cleanEvent(makeEvent(events.slice(-1), { ...change, by: ids[me], now: now - (total - events.length) * 1000 }));
    if (!event) throw badLine(line);
    events.push(event);
  };
  push({ kind: 'g', value: { n: name } }, 1);
  part.people.forEach((n, i) => push({ kind: 'm', id: ids[i], value: { n } }, 1));
  for (const entry of part.entries) {
    push({ kind: 'x', ...makeEntry(entry, ids) }, entry.line);
  }
  return { events, ids };
}
