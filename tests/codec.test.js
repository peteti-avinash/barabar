import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import { findLinkText, fromFileText, fromLinkText, newGroupId, ReadError, toFileText, toLinkText } from '../js/codec.js';
import { fromOriginal, ID, latestEvents, makeEvent, newId, readGroup } from '../js/core.js';

function trip(expenses = 3) {
  const events = [];
  const add = (e) => events.push(makeEvent(events, e));
  add({ kind: 'g', value: { n: 'Goa 🏖️ यात्रा' } });
  const who = ['Asha', 'Ravi', 'Meena', 'John'].map((n) => {
    const id = newId(ID.item);
    add({ kind: 'm', id, value: n === 'Asha' ? { n, u: 'asha@okbank' } : { n } });
    return id;
  });
  const titles = ['Dinner at the beach', 'Taxi', 'Hotel, two nights', 'Breakfast', 'Petrol'];
  for (let i = 0; i < expenses; i++) {
    const a = 1000 + i * 137;
    const s = { m: 'eq', v: Object.fromEntries(who.map((w) => [w, 1])) };
    add({ kind: 'x', id: newId(ID.item), by: who[0], value: { n: titles[i % 5], a, d: '2026-12-01', p: { [who[i % 4]]: a }, s } });
  }
  return { id: newGroupId(), currency: 'INR', events };
}
const pack = (value) => deflateRawSync(JSON.stringify(value)).toString('base64url');
const refuses = (promise, reason) =>
  assert.rejects(promise, (e) => e instanceof ReadError && e.message === reason);

test('a link gives back the same group', async () => {
  const group = trip();
  const back = await fromLinkText(await toLinkText(group));
  assert.equal(back.id, group.id);
  assert.equal(back.currency, 'INR');
  assert.deepEqual(readGroup(back.events), readGroup(group.events));
});

test('a file gives back every group with its history', () => {
  const groups = [trip(), trip(10)];
  assert.deepEqual(fromFileText(toFileText(groups)), groups);
});

test('finds the link inside a forwarded message', async () => {
  const text = await toLinkText(trip());
  assert.equal(findLinkText(`Goa trip, open this:\nhttps://x.example/barabar/#g=${text}\nSent by Asha`), text);
  assert.equal(findLinkText('hello'), null);
});

test('refuses links that are cut short, changed or not ours', async () => {
  const text = await toLinkText(trip());
  for (const bad of ['', 'abc', text.slice(0, -20), text.slice(5), '%%%', pack(null), pack([]), pack({ v: 1 })]) {
    await refuses(fromLinkText(bad), 'damaged');
  }
});

test('refuses the whole link when one entry is not valid', async () => {
  const g = trip();
  const row = (e) => [e.i, e.t, e.w, e.b, e.k, e.e, e.v];
  const payload = { v: 1, id: g.id, c: 'INR', ev: g.events.map(row) };
  await fromLinkText(pack(payload));
  payload.ev.at(-1)[6].a += 1;
  await refuses(fromLinkText(pack(payload)), 'damaged');
});

test('asks for an update when the link comes from a newer version', async () => {
  await refuses(fromLinkText(pack({ v: 6 })), 'newer');
});

test('groups in an older currency still open on phones without the update', async () => {
  const versionOf = async (currency) => {
    const text = await toLinkText({ ...trip(), currency });
    assert.equal((await fromLinkText(text)).currency, currency);
    return JSON.parse(inflateRawSync(Buffer.from(text, 'base64url'))).v;
  };
  for (const currency of ['INR', 'KWD', 'ZAR']) assert.equal(await versionOf(currency), 1, currency);
  // They answer "made with a newer version" to 2, instead of "damaged".
  for (const currency of ['PLN', 'CLP']) assert.equal(await versionOf(currency), 2, currency);
  await refuses(fromLinkText(pack({ v: 2, id: newGroupId(), c: 'XXX', ev: [] })), 'damaged');
});

test('only a group with an expense in another currency needs the newest version', async () => {
  const group = trip(1);
  const versionOf = async (g) => JSON.parse(inflateRawSync(Buffer.from(await toLinkText(g), 'base64url'))).v;
  const id = latestEvents(group.events).find((e) => e.k === 'x').e;
  const [payer] = readGroup(group.events).members.keys();
  const costs = fromOriginal({ c: 'EUR', a: 4000, r: '98.2' }, { id, currency: 'INR', paid: { [payer]: 4000 }, split: { m: 'eq', v: { [payer]: 1 } } });
  assert.equal(await versionOf(group), 1);
  group.events.push(makeEvent(group.events, { kind: 'x', id, value: { n: 'Dinner', d: '2026-12-01', ...costs } }));
  assert.equal(await versionOf(group), 3);
  const back = await fromLinkText(await toLinkText(group));
  assert.deepEqual(readGroup(back.events), readGroup(group.events));
  assert.deepEqual(fromFileText(toFileText([group])), [group]);
  // Deleted again: a link leaves older versions out, a file keeps them.
  group.events.push(makeEvent(group.events, { kind: 'x', id, value: null }));
  assert.equal(await versionOf(group), 1);
  assert.equal(JSON.parse(toFileText([group])).groups[0].v, 3);
});

test('stops unpacking a link that would fill the memory', async () => {
  const bomb = deflateRawSync(Buffer.alloc(64 * 1024 * 1024)).toString('base64url');
  await refuses(fromLinkText(bomb), 'damaged');
});

test('refuses files from other apps', () => {
  for (const [text, reason] of [['hello', 'notours'], ['{}', 'notours'], ['null', 'notours'], ['{"app":"barabar","groups":[]}', 'damaged']]) {
    assert.throws(() => fromFileText(text), (e) => e instanceof ReadError && e.message === reason);
  }
});

test('link length for real group sizes', async (t) => {
  for (const n of [5, 20, 50, 100, 200]) t.diagnostic(`${n} expenses: ${(await toLinkText(trip(n))).length} characters`);
});

test('only a group with something that repeats needs version 4', async () => {
  const group = trip(2);
  const versionOf = async (g) => JSON.parse(inflateRawSync(Buffer.from(await toLinkText(g), 'base64url'))).v;
  const [payer] = readGroup(group.events).members.keys();
  assert.equal(await versionOf(group), 1);
  const value = { l: [{ n: 'Rent', a: 500, d: '2027-01-31', p: { [payer]: 500 }, s: { m: 'eq', v: { [payer]: 1 } }, q: 'm1' }] };
  const id = newId(ID.item);
  group.events.push(makeEvent(group.events, { kind: 'r', id, value }));
  assert.equal(await versionOf(group), 4);
  for (let i = 0; i < 1005; i++) group.events.push(makeEvent(group.events, { kind: 'r', id, value: { ...value, u: '2027-05-01' } }));
  assert.deepEqual(readGroup((await fromLinkText(await toLinkText(group))).events, '2027-04-01'), readGroup(group.events, '2027-04-01'));
  assert.deepEqual(fromFileText(toFileText([group])), [group]);
  for (let i = 0; i < 1000; i++) group.events.push(makeEvent(group.events, { kind: 'r', id: newId(ID.item), value }));
  await refuses(fromLinkText(await toLinkText(group)), 'damaged');
});
