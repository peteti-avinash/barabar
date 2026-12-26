// Opens the real app as two separate phones and checks what people do with it.
// Run: npm run test:browser   (uses the installed Chrome, or CHROME=/path)

import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname } from 'node:path';
import { chromium } from 'playwright-core';

const root = new URL('../', import.meta.url);
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
let release = '';
const server = createServer((req, res) => {
  const path = new URL(req.url, 'http://x').pathname.replace(/^\/barabar\//, '') || 'index.html';
  try {
    let body = readFileSync(new URL(path, root));
    if (path === 'sw.js' && release) body = body.toString().replace(/VERSION = '[^']+'/, `VERSION = '${release}'`);
    res.writeHead(200, { 'content-type': types[extname(path)] ?? 'text/plain' }).end(body);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}/barabar/`;
const shots = new URL('test-shots/', root);
mkdirSync(shots, { recursive: true });

const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: 'chrome' });
const errors = [];
async function phone(name, options = {}) {
  const context = await browser.newContext({ viewport: { width: 360, height: 740 }, locale: 'en-IN', hasTouch: true, reducedMotion: 'reduce', serviceWorkers: 'allow', ...options });
  const page = await context.newPage();
  page.setDefaultTimeout(6000);
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  page.on('console', (m) => ['error', 'warning'].includes(m.type()) && errors.push(`${name}: ${m.text()}`));
  page.on('request', (r) => !r.url().startsWith(base) && !/^(blob|data):/.test(r.url()) && errors.push(`${name} asked for ${r.url()}`));
  await page.goto(base);
  return page;
}
const click = (page, name) => page.getByRole('button', { name }).or(page.getByRole('link', { name })).first().click();
const text = (page) => page.locator('#app').innerText();
const has = (page, words) => page.getByText(words).first().waitFor();
const linkOf = (page) => page.evaluate(async () => {
  const { toLinkText } = await import('./js/codec.js');
  const { getGroup } = await import('./js/store.js');
  return `${location.origin}${location.pathname}#g=${await toLinkText(await getGroup(location.hash.split('/')[2]))}`;
});
const open = async (page, link) => { await page.goto('about:blank'); await page.goto(link); };
const fits = async (page, where) => {
  const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.ok(over <= 0, `${where} is ${over}px too wide`);
  await page.screenshot({ path: new URL(`${where}.png`, shots).pathname });
};
async function add(page, amount, title, payer) {
  await click(page, 'Add expense');
  await page.getByLabel('Amount').fill(amount);
  await page.getByLabel('What was it for?').fill(title);
  if (payer) await page.getByLabel('Who paid?').selectOption({ label: payer });
  await page.locator('form').getByRole('button', { name: 'Add expense' }).click();
  await page.getByRole('link', { name: 'Add expense' }).waitFor();
}

const steps = [];
const step = async (name, run) => {
  const start = Date.now();
  try {
    await run();
    steps.push(true);
    console.log(`ok   ${name} (${Date.now() - start} ms)`);
  } catch (error) {
    steps.push(false);
    console.log(`FAIL ${name}\n     ${String(error.message).split('\n').slice(0, 6).join('\n     ')}`);
  }
};

const asha = await phone('Asha');
const ravi = await phone('Ravi', { colorScheme: 'dark' });
let group;

await step('make a group and add an expense', async () => {
  await fits(asha, 'home-empty');
  await click(asha, 'New group');
  await asha.getByLabel('Group name').fill('Goa trip');
  await asha.getByLabel('Your name').fill('Asha');
  await asha.getByLabel('Friend').nth(0).fill('Ravi');
  await asha.getByLabel('Friend').nth(1).fill('Meena');
  await fits(asha, 'new-group');
  await click(asha, 'Create group');
  await add(asha, '900', 'Dinner at the beach');
  await has(asha, 'You get back ₹600');
  group = new URL(asha.url()).hash;
});

await step('a friend opens the link and sees the same group', async () => {
  await open(ravi, await linkOf(asha));
  await has(ravi, 'Which one are you?');
  await has(ravi, 'You need no account');
  await click(ravi, 'Add group to this phone');
  await has(ravi, 'Choose your name first.');
  await ravi.getByLabel('Ravi').check();
  await fits(ravi, 'incoming-dark');
  await click(ravi, 'Add group to this phone');
  await has(ravi, 'You owe ₹300');
});

await step('both add something while apart, then both phones match', async () => {
  await add(asha, '1,250.50', 'Hotel');
  await add(ravi, '90', 'Taxi');
  await open(ravi, await linkOf(asha));
  await has(ravi, 'New: Hotel, ₹1,250.50');
  await has(ravi, "They don't have 1 change that you have.");
  await click(ravi, 'Add this change');
  await ravi.getByRole('link', { name: 'Send 1 change' }).waitFor();
  await open(asha, await linkOf(ravi));
  await has(asha, 'New: Taxi, ₹90');
  await click(asha, 'Add this change');
  await click(asha, 'Settle up');
  await click(ravi, 'Settle up');
  for (const p of [asha, ravi]) await p.locator('.balances').waitFor();
  // The top of the screen shows each person's own total, so compare what is below it.
  const amounts = async (p) => (await p.locator('main').innerText()).match(/₹[\d,.]+/g).sort().join();
  assert.equal(await amounts(asha), await amounts(ravi));
  await fits(asha, 'settle');
});

await step('opening the same link again changes nothing', async () => {
  const link = await linkOf(ravi);
  await open(asha, link);
  await has(asha, 'You already have everything in this link.');
});

await step('an edit and a delete made apart end the same on both phones', async () => {
  for (const p of [asha, ravi]) await p.goto(`${base}${group}`);
  await asha.getByRole('link', { name: /Hotel/ }).click();
  await asha.getByLabel('Amount').fill('1500');
  await click(asha, 'Save changes');
  await ravi.getByRole('link', { name: /Hotel/ }).click();
  await click(ravi, 'Delete');
  await has(ravi, 'Deleted.');
  const [a, b] = [await linkOf(asha), await linkOf(ravi)];
  for (const [p, link] of [[asha, b], [ravi, a]]) {
    await open(p, link);
    const accept = p.getByRole('button', { name: /^Add (this|these) change/ });
    await accept.or(p.getByRole('link', { name: 'Open the group' })).first().waitFor();
    if (await accept.count()) await accept.click();
    await p.goto(`${base}${group}`);
    await p.getByRole('link', { name: 'Add expense' }).waitFor();
  }
  const rows = async (p) => (await p.locator('.ledger').innerText()).match(/₹[\d,.]+/g).length;
  assert.equal(/Hotel/.test(await text(asha)), /Hotel/.test(await text(ravi)));
  assert.equal(await rows(asha), await rows(ravi));
});

await step('undo brings a deleted expense back', async () => {
  await ravi.getByRole('link', { name: /Taxi/ }).click();
  await click(ravi, 'Delete');
  await click(ravi, 'Undo');
  await ravi.getByRole('link', { name: /Taxi/ }).waitFor();
});

await step('wrong input is refused with a reason', async () => {
  await asha.goto(`${base}${group}/add`);
  await asha.getByRole('button', { name: 'Add expense' }).click();
  await has(asha, 'Enter an amount');
  await asha.getByLabel('Amount').fill('1.250');
  await has(asha, 'Check this amount.');
  await asha.getByLabel('Amount').fill('100');
  await asha.getByLabel('What was it for?').fill('Tea');
  await asha.getByText('Exact', { exact: true }).click();
  await asha.locator('.split input:visible').first().fill('60');
  await asha.getByRole('button', { name: 'Add expense' }).click();
  await has(asha, '₹40 still to assign.');
  await fits(asha, 'add-exact');
});

await step('paying with UPI and marking it as paid', async () => {
  await ravi.goto(`${base}${group}/people`);
  await ravi.locator('summary', { hasText: 'Asha' }).click();
  const form = ravi.locator('li', { hasText: 'Asha' }).locator('form');
  await form.getByLabel('UPI ID').fill('asha@okbank');
  await form.getByRole('button', { name: 'Save' }).click();
  await has(ravi, 'Saved.');
  await fits(ravi, 'people-dark');
  await click(ravi, 'Settle up');
  const href = await ravi.getByRole('link', { name: 'Open UPI app' }).getAttribute('href');
  assert.match(href, /^upi:\/\/pay\?pa=asha@okbank&pn=Asha&am=\d+\.\d\d&cu=INR&tn=Goa%20trip$/);
  await ravi.getByText('Show a QR code instead').click();
  await ravi.waitForFunction(() => document.querySelector('.qr')?.naturalWidth > 50);
  await fits(ravi, 'settle-dark');
  while (await ravi.getByRole('button', { name: 'Mark as paid' }).count()) {
    const before = await ravi.locator('.payment').count();
    await ravi.getByRole('button', { name: 'Mark as paid' }).first().click();
    await ravi.waitForFunction((n) => document.querySelectorAll('.payment').length < n, before);
  }
  await has(ravi, 'Everyone is even');
});

await step('two open tabs of one phone come to rest', async () => {
  const context = ravi.context();
  const [one, two] = [await context.newPage(), await context.newPage()];
  for (const p of [one, two]) {
    await p.goto(`${base}${group}`);
    await has(p, 'Dinner at the beach');
  }
  const count = await two.evaluate(() => new Promise((done) => {
    let n = 0;
    new BroadcastChannel('barabar').onmessage = () => n++;
    setTimeout(() => done(n), 600);
  }));
  assert.ok(count < 3, `${count} messages in 0.6 s`);
  await one.goto(`${base}${group}/people`);
  await one.getByLabel('Group name').fill('Goa trip 2026');
  await click(one, 'Rename');
  await two.getByRole('heading', { name: 'Goa trip 2026' }).waitFor();
  await one.close();
  await two.close();
});

await step('a payment both people mark as paid counts once', async () => {
  const [lata, omar] = [await phone('Lata'), await phone('Omar')];
  await click(lata, 'New group');
  await lata.getByLabel('Group name').fill('Dinner');
  await lata.getByLabel('Your name').fill('Lata');
  await lata.getByLabel('Friend').first().fill('Omar');
  await click(lata, 'Create group');
  await add(lata, '500', 'Dinner');
  const home = new URL(lata.url()).hash;
  await open(omar, await linkOf(lata));
  await omar.getByLabel('Omar').check();
  await click(omar, 'Add group to this phone');
  for (const p of [lata, omar]) {
    await click(p, 'Settle up');
    await click(p, 'Mark as paid');
    await has(p, 'Everyone is even');
  }
  const [a, b] = [await linkOf(lata), await linkOf(omar)];
  for (const [p, link] of [[lata, b], [omar, a]]) {
    await open(p, link);
    const accept = p.getByRole('button', { name: /^Add (this|these) change/ });
    await accept.or(p.getByRole('link', { name: 'Open the group' })).first().waitFor();
    if (await accept.count()) await accept.click();
    else await click(p, 'Open the group');
    await p.getByRole('link', { name: 'Add expense' }).waitFor();
    assert.equal(await p.locator('.repaid').count(), 1);
    await click(p, 'Settle up');
    await has(p, 'Everyone is even');
  }
  await lata.context().close();
  await omar.context().close();
});

await step('a changed UPI ID, payer or split is shown before it is added', async () => {
  await asha.goto(`${base}${group}`);
  await has(asha, 'Dinner at the beach');
  const link = await asha.evaluate(async () => {
    const { toLinkText } = await import('./js/codec.js');
    const { getGroup } = await import('./js/store.js');
    const { makeEvent, readGroup } = await import('./js/core.js');
    const g = await getGroup(location.hash.split('/')[2]);
    const now = readGroup(g.events);
    const id = (name) => [...now.members.values()].find((m) => m.name === name).id;
    const x = now.expenses.find((e) => e.title === 'Dinner at the beach');
    g.events.push(makeEvent(g.events, { kind: 'm', id: id('Meena'), value: { n: 'Meena', u: 'thief@okbank' } }));
    g.events.push(makeEvent(g.events, { kind: 'x', id: x.id, value: { n: x.title, a: x.amount, d: x.date, p: { [id('Meena')]: x.amount }, s: { m: 'eq', v: { [id('Asha')]: 1 } } } }));
    return `${location.origin}${location.pathname}#g=${await toLinkText(g)}`;
  });
  await open(asha, link);
  await has(asha, 'thief@okbank');
  await has(asha, 'paid by Asha → Meena');
  await has(asha, 'equally between Asha, Meena, Ravi → only Asha');
  await fits(asha, 'review');
});

await step('rent that repeats comes by itself on both phones, and can be changed and stopped', async () => {
  const at = (p, day) => p.clock.setFixedTime(new Date(`${day}T10:00:00+05:30`));
  const [nila, omar] = [await phone('Nila', { timezoneId: 'Asia/Kolkata' }), await phone('Omar', { timezoneId: 'Asia/Kolkata', colorScheme: 'dark' })];
  for (const p of [nila, omar]) await at(p, '2027-01-31');
  await click(nila, 'New group');
  await nila.getByLabel('Group name').fill('Flat');
  await nila.getByLabel('Your name').fill('Nila');
  await nila.getByLabel('Friend').first().fill('Omar');
  await click(nila, 'Create group');
  await click(nila, 'Add expense');
  await nila.getByLabel('Amount').fill('20000');
  await nila.getByLabel('What was it for?').fill('Rent');
  await nila.getByLabel('Repeats').selectOption('Every month');
  await has(nila, 'The one after that is on 28 Feb.');
  assert.equal(await nila.getByRole('button', { name: 'Other currency' }).count(), 0);
  await fits(nila, 'add-repeating');
  await nila.locator('form').getByRole('button', { name: 'Add expense' }).click();
  await has(nila, 'You get back ₹10,000');
  const flat = new URL(nila.url()).hash;
  await open(omar, await linkOf(nila));
  await omar.getByLabel('Omar').check();
  await click(omar, 'Add group to this phone');
  await has(omar, 'You owe ₹10,000');

  // Two months later, without internet and without a new link.
  for (const p of [nila, omar]) {
    await at(p, '2027-03-31');
    await p.evaluate(() => navigator.serviceWorker.ready);
    await p.context().setOffline(true);
    await p.reload();
  }
  await has(nila, 'You get back ₹30,000');
  await has(omar, 'You owe ₹30,000');
  assert.equal(await omar.getByRole('link', { name: /Rent.*repeats/ }).count(), 3);
  await fits(omar, 'repeating-dark');
  for (const p of [nila, omar]) await p.context().setOffline(false);

  // Omar corrects one month. Nila makes it dearer from April and says so.
  await omar.getByRole('link', { name: /28 Feb/ }).click();
  await has(omar, 'Here you change only this one.');
  await fits(omar, 'edit-repeated-dark');
  await omar.getByLabel('Amount').fill('18000');
  await click(omar, 'Save changes');
  await has(omar, 'You owe ₹29,000');
  await click(nila, 'Repeating expenses');
  await has(nila, 'Every month, next on 30 Apr. You paid, for Nila, Omar.');
  await fits(nila, 'repeats');
  await click(nila, 'Change');
  assert.equal(await nila.getByLabel('Changes from').inputValue(), '2027-04-30');
  await nila.getByLabel('Changes from').fill('2027-03-31');
  await nila.getByLabel('Amount').fill('24000');
  await click(nila, 'Save changes');
  await has(nila, 'Choose a date after 31 Mar.');
  await nila.getByLabel('Changes from').fill('2027-05-05');
  await has(nila, 'It still comes on 30 Apr as before.');
  await nila.getByLabel('Changes from').fill('2027-04-30');
  assert.equal(await nila.getByText('It still comes').count(), 0);
  assert.equal(await nila.getByText('Choose a date after 31 Mar.').count(), 0);
  await fits(nila, 'change-repeating');
  await click(nila, 'Save changes');
  await has(nila, 'Rent changes on 30 Apr.');
  await has(nila, 'Rent, ₹24,000');
  await nila.goto(`${base}${flat}`);
  await has(nila, 'You get back ₹30,000');

  const swap = async () => {
    const links = [await linkOf(nila), await linkOf(omar)];
    for (const [p, link] of [[omar, links[0]], [nila, links[1]]]) {
      await open(p, link);
      await p.locator('.changes').waitFor();
      await fits(p, `review-repeating-${p === nila ? 'nila' : 'omar'}`);
      await p.getByRole('button', { name: /^Add (this|these) change/ }).click();
      await p.getByRole('link', { name: 'Add expense' }).waitFor();
    }
  };
  await open(omar, await linkOf(nila));
  await has(omar, 'Repeats: Rent, ₹20,000');
  await has(omar, 'from 2027-04-30: Rent, ₹24,000, every month, paid by Nila, split equally between Nila, Omar, on day 31 in longer months');
  await omar.goto(`${base}${flat}`);
  await open(nila, await linkOf(omar));
  await has(nila, 'amount ₹20,000 → ₹18,000');
  await nila.goto(`${base}${flat}`);
  await swap();
  for (const p of [nila, omar]) {
    await at(p, '2027-05-31');
    await p.reload();
    await p.locator('.ledger').waitFor();
    assert.deepEqual((await p.locator('.ledger').innerText()).match(/₹\d\d,000/g).filter((x) => !['₹10,000', '₹12,000'].includes(x)), ['₹24,000', '₹24,000', '₹20,000', '₹18,000', '₹20,000']);
  }

  // A phone that has the group but never heard of the rent.
  const pia = await phone('Pia', { timezoneId: 'Asia/Kolkata' });
  await at(pia, '2027-05-31');
  await open(pia, await omar.evaluate(async () => {
    const { toLinkText } = await import('./js/codec.js');
    const { getGroup } = await import('./js/store.js');
    const g = await getGroup(location.hash.split('/')[2]);
    return `${location.origin}${location.pathname}#g=${await toLinkText({ ...g, events: g.events.filter((e) => 'gm'.includes(e.k)) })}`;
  }));
  await pia.getByLabel('Omar').check();
  await click(pia, 'Add group to this phone');
  await has(pia, 'No expenses yet');
  await open(pia, await linkOf(omar));
  await has(pia, 'New, repeats: Rent, ₹24,000');
  await has(pia, 'amount ₹20,000 → ₹18,000');
  assert.equal(await pia.getByText('New: Rent').count(), 0);
  await pia.context().close();

  // One is deleted and brought back, then it is stopped.
  await omar.getByRole('link', { name: /31 May/ }).click();
  await click(omar, 'Delete');
  await has(omar, 'Only this one was deleted.');
  assert.equal(await omar.getByRole('link', { name: /Rent/ }).count(), 4);
  await omar.goto(`${base}${flat}/history`);
  await has(omar, 'Deleted: Rent, ₹24,000');
  await omar.getByRole('button', { name: 'Restore Rent, ₹24,000' }).click();
  await omar.goto(`${base}${flat}`);
  await omar.getByRole('link', { name: /31 May/ }).waitFor();
  await click(omar, 'Repeating expenses');
  await click(omar, 'Stop');
  await has(omar, 'Nothing repeats now.');
  await click(omar, 'Undo');
  await has(omar, 'Every month, next on 30 Jun.');
  await click(omar, 'Stop');
  await has(omar, 'Nothing repeats now.');
  await open(nila, await linkOf(omar));
  await has(nila, 'stopped, the last day is 2027-05-31');
  await click(nila, 'Add these changes');
  await nila.getByRole('link', { name: 'Add expense' }).waitFor();
  await at(nila, '2027-09-30');
  await nila.reload();
  await nila.locator('.ledger').waitFor();
  assert.equal(await nila.getByRole('link', { name: /Rent/ }).count(), 5);
  assert.equal(await nila.getByRole('link', { name: 'Repeating expenses' }).count(), 0);

  // Somebody who leaves is still in it: say so.
  await nila.goto(`${base}${flat}/add`);
  await nila.getByLabel('Amount').fill('500');
  await nila.getByLabel('What was it for?').fill('Internet');
  await nila.getByLabel('First date').or(nila.getByLabel('Date', { exact: true })).fill('2027-10-15');
  await nila.getByLabel('Repeats').selectOption('Every 2 weeks');
  await nila.locator('form').getByRole('button', { name: 'Add expense' }).click();
  await has(nila, 'Internet starts on 15 Oct.');
  assert.equal(await nila.getByRole('link', { name: /Internet/ }).count(), 0);
  await nila.goto(`${base}${flat}/people`);
  await nila.locator('summary', { hasText: 'Omar' }).click();
  await click(nila, 'Has left the group');
  await has(nila, 'Omar is still part of Internet, which repeats.');
  await nila.context().close();
  await omar.context().close();
});

await step('sums in the amount field, also with the keys on the screen', async () => {
  await asha.goto(`${base}${group}/add`);
  const amount = asha.getByLabel('Amount');
  await amount.pressSequentially('120');
  await asha.getByRole('button', { name: 'Plus' }).click();
  assert.equal(await amount.evaluate((el) => document.activeElement === el), true);
  assert.equal(await asha.locator('.cost .wrong').count(), 0);
  await asha.keyboard.type('35.50');
  await asha.getByRole('button', { name: 'Times' }).click();
  await asha.keyboard.type('2');
  await has(asha, '₹191');
  await fits(asha, 'add-sum');
  await amount.fill('5-9');
  await has(asha, 'Check this amount.');
  await amount.fill('3 x 80');
  await asha.getByLabel('What was it for?').fill('Tickets');
  await asha.locator('form').getByRole('button', { name: 'Add expense' }).click();
  await asha.getByRole('link', { name: /Tickets.*₹240/ }).waitFor();
  await asha.getByRole('link', { name: /Tickets/ }).click();
  assert.equal(await amount.inputValue(), '240.00');
  await click(asha, 'Delete');
  await has(asha, 'Deleted.');
});

await step('a bill with items, tax and a guest who shared one dish', async () => {
  const mia = await phone('Mia');
  await click(mia, 'New group');
  await mia.getByLabel('Group name').fill('Pune');
  await mia.getByLabel('Your name').fill('Mia');
  await mia.getByLabel('Friend').nth(0).fill('Dev');
  await mia.getByLabel('Friend').nth(1).fill('Anoushka Ramachandran');
  await click(mia, 'Create group');
  await mia.getByRole('link', { name: 'Add expense' }).waitFor();
  const pune = new URL(mia.url()).hash;
  await click(mia, 'Add expense');
  await mia.getByLabel('Repeats').waitFor();
  await mia.getByText('By items').click();
  assert.equal(await mia.getByLabel('Repeats').isVisible(), false);
  await mia.getByLabel('What was it for?').fill('Dinner at Shanti');
  assert.equal(await mia.getByLabel('Category').inputValue(), 'food');
  const save = () => mia.locator('form').getByRole('button', { name: /Add expense|Save changes/ }).click();
  await save();
  await has(mia, 'Enter an amount, such as 250 or 99.50.');
  await mia.getByLabel('Name of item 1').fill('Paneer tikka with extra butter naan');
  await mia.getByLabel('Price of item 1').fill('2×300');
  await has(mia, '₹600, the items added up');
  await save();
  await has(mia, 'Choose who had Paneer tikka with extra butter naan.');
  assert.equal(await mia.evaluate(() => document.activeElement.closest('.chips')?.getAttribute('aria-label')), 'Who had item 1?');
  await mia.getByRole('group', { name: 'Who had item 1?' }).getByText('Everyone').click();
  await click(mia, 'Add item');
  assert.equal(await mia.getByLabel('Name of item 2').evaluate((el) => document.activeElement === el), true);
  await mia.getByLabel('Name of item 2').fill('Beer');
  await mia.getByRole('group', { name: 'Who had item 2?' }).getByText('Dev').click();
  await save();
  await has(mia, 'Write the price of Beer.');
  assert.equal(await mia.getByLabel('Price of item 2').evaluate((el) => document.activeElement === el), true);
  await mia.getByLabel('Price of item 2').fill('200');
  const results = async () => (await mia.locator('.split .result').allInnerTexts()).join();
  assert.equal(await results(), '₹200,₹200,₹400');
  await click(mia, 'Add item');
  await mia.getByLabel('Amount').fill('880');
  await has(mia, '₹80 more than the items, such as tax or a tip.');
  assert.equal(await results(), '₹220,₹220,₹440');
  await mia.getByLabel('Amount').fill('400');
  await has(mia, '₹400 less than the items. This counts as a discount for everybody.');
  await mia.getByLabel('Amount').fill('880');
  await fits(mia, 'bill');
  await save();
  await has(mia, 'You get back ₹660');
  await mia.getByRole('link', { name: /Dinner at Shanti/ }).click();
  assert.equal(await mia.getByLabel('Amount').inputValue(), '880.00');
  assert.equal(await mia.getByLabel('Name of item 2').inputValue(), 'Beer');
  assert.equal(await results(), '₹220,₹220,₹440');
  await mia.getByLabel('What was it for?').fill('Dinner');
  await save();
  await mia.getByRole('link', { name: /Dinner/ }).click();
  await click(mia, 'Delete');
  await click(mia, 'Undo');
  await mia.getByRole('link', { name: /Dinner/ }).click();
  assert.equal(await mia.getByLabel('Price of item 1').inputValue(), '600.00');

  // The amount follows the items again once it is empty, also after saving.
  await mia.getByLabel('Amount').fill('');
  await has(mia, '₹800, the items added up');
  await save();
  await mia.getByRole('link', { name: /Dinner/ }).click();
  assert.equal(await mia.getByLabel('Amount').inputValue(), '');
  await click(mia, 'Remove item 2');
  await has(mia, '₹600, the items added up');
  await mia.getByText('Equally').click();
  assert.equal(await mia.getByLabel('Amount').inputValue(), '600.00');
  await mia.getByText('By items').click();
  await save();
  await has(mia, 'You get back ₹400');

  const dev = await phone('Dev', { colorScheme: 'dark' });
  await open(dev, await linkOf(mia));
  await dev.getByLabel('Dev').check();
  await click(dev, 'Add group to this phone');
  await has(dev, 'You owe ₹200');
  await dev.goto(`${base}${pune}/history`);
  await has(dev, 'items: Paneer tikka with extra butter naan ₹600 for Anoushka Ramachandran, Dev and Mia');

  await dev.goto(`${base}${pune}/add`);
  await dev.getByText('By items').click();
  await click(dev, 'Other currency');
  await dev.getByLabel('1 EUR in INR').fill('100');
  await dev.getByLabel('What was it for?').fill('Taxi and bags');
  await dev.getByLabel('Price of item 1').fill('30');
  await dev.getByRole('group', { name: 'Who had item 1?' }).getByText('Mia').click();
  assert.match(await dev.locator('.split .result').last().innerText(), /^EUR\s?30$/);
  await fits(dev, 'bill-abroad-dark');
  await dev.locator('form').getByRole('button', { name: 'Add expense' }).click();
  await has(dev, 'You get back ₹2,800');
  await open(mia, await linkOf(dev));
  await has(mia, /items: item 1 EUR\s?30 for Mia/);
  await click(mia, 'Add this change');
  await has(mia, 'You owe ₹2,600');
  await dev.context().close();
  await mia.context().close();
});

await step('categories follow the title until somebody chooses, and the totals add up', async () => {
  const zoe = await phone('Zoe');
  await click(zoe, 'New group');
  await zoe.getByLabel('Group name').fill('Flat 12');
  await zoe.getByLabel('Your name').fill('Zoe');
  await zoe.getByLabel('Friend').nth(0).fill('Kabir');
  await click(zoe, 'Create group');
  await zoe.getByRole('link', { name: 'Add expense' }).waitFor();
  const flat = new URL(zoe.url()).hash;
  assert.equal(await zoe.locator('.spent').count(), 0);
  const versionOf = async () => zoe.evaluate(async () => {
    const [{ toFileText }, { getGroup }] = [await import('./js/codec.js'), await import('./js/store.js')];
    return JSON.parse(toFileText([await getGroup(location.hash.split('/')[2])])).groups[0].v;
  });
  await add(zoe, '9000', 'Rent');
  await add(zoe, '500', 'Dmart');
  assert.equal(await versionOf(), 1);
  await click(zoe, 'Add expense');
  const category = zoe.getByLabel('Category');
  assert.equal(await category.inputValue(), 'other');
  await zoe.getByLabel('Amount').fill('300');
  await zoe.getByLabel('What was it for?').fill('Shanti');
  await category.selectOption({ label: 'Groceries' });
  await zoe.getByLabel('What was it for?').fill('Shanti Stores');
  assert.equal(await category.inputValue(), 'groceries');
  await zoe.getByLabel('Date').fill('2026-10-05');
  await zoe.locator('form').getByRole('button', { name: 'Add expense' }).click();
  await zoe.getByRole('link', { name: /Shanti Stores/ }).waitFor();
  assert.equal(await versionOf(), 5);
  await click(zoe, 'Add expense');
  await zoe.getByLabel('What was it for?').fill('shanti stores');
  assert.equal(await category.inputValue(), 'groceries');
  // Bills with items can't repeat, so only one of the two is offered.
  await zoe.getByLabel('Repeats').selectOption({ label: 'Every month' });
  assert.equal(await zoe.getByText('By items').isVisible(), false);
  await zoe.getByLabel('Repeats').selectOption({ label: 'Never' });
  await zoe.getByText('By items').click();
  await zoe.goto(`${base}${flat}`);

  await zoe.getByRole('link', { name: /Spent together/ }).click();
  await zoe.getByRole('heading', { name: 'Totals' }).waitFor();
  const summaries = async () => (await zoe.locator('.categories summary').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ')).join(' | ');
  assert.equal(await summaries(), 'Rent and bills ₹9,000 your share ₹4,500 | Groceries ₹800 your share ₹400');
  await has(zoe, /about ₹[\d,]+ a month/);
  assert.equal((await zoe.locator('tbody').innerText()).replace(/\s+/g, ' ').trim(), 'You ₹9,800 ₹4,900 Kabir ₹0 ₹4,900');
  await zoe.locator('.categories summary').nth(1).click();
  await fits(zoe, 'totals');
  await zoe.getByLabel('Time').selectOption({ label: 'October 2026' });
  assert.equal(await summaries(), 'Groceries ₹300 your share ₹150');
  await zoe.locator('.categories summary').click();
  await zoe.getByRole('link', { name: 'Shanti Stores' }).click();
  await has(zoe, 'Edit expense');
  assert.equal(await category.inputValue(), 'groceries');
  await category.selectOption({ label: 'Free time' });
  await click(zoe, 'Save changes');
  await zoe.getByRole('link', { name: /Shanti Stores/ }).click();
  assert.equal(await category.inputValue(), 'fun');
  await zoe.goto(`${base}${flat}/history`);
  await has(zoe, 'category Groceries → Free time');

  // A choice for one expense leaves others with the same name alone.
  await zoe.goto(`${base}${flat}`);
  await add(zoe, '30', 'Dinner');
  await add(zoe, '70', 'Dinner');
  await zoe.getByRole('link', { name: /Dinner.*₹30/ }).click();
  await category.selectOption({ label: 'Places to stay' });
  await click(zoe, 'Save changes');
  await zoe.getByRole('link', { name: /Dinner.*₹70/ }).click();
  assert.equal(await category.inputValue(), 'food');
  await zoe.getByLabel('What was it for?').fill('Dinner again');
  await click(zoe, 'Save changes');
  await zoe.getByRole('link', { name: /Spent together/ }).click();
  await zoe.getByRole('heading', { name: 'Totals' }).waitFor();
  assert.equal((await summaries()).replace(/ your share ₹\d+/g, '').includes('Eating and drinking ₹70 | Places to stay ₹30'), true, await summaries());
  await zoe.context().close();
});

await step('a backup file restores everything on an empty phone', async () => {
  await asha.goto(`${base}#/backup`);
  const [file] = await Promise.all([asha.waitForEvent('download'), click(asha, 'Save 1 group')]);
  const path = new URL('backup.txt', shots).pathname;
  await file.saveAs(path);
  const fresh = await phone('New phone');
  await fresh.goto(`${base}#/open`);
  await fresh.getByLabel('Or choose a file').setInputFiles(path);
  await fresh.getByLabel('Asha').check();
  await click(fresh, 'Add group to this phone');
  await has(fresh, 'Dinner at the beach');
  const other = new URL('other.txt', shots).pathname;
  writeFileSync(other, '{"hello":1}');
  await fresh.goto(`${base}#/open`);
  await fresh.getByLabel('Or choose a file').setInputFiles(other);
  await has(fresh, 'This is not a Barabar file or a Splitwise export.');
  await fresh.context().close();
});

await step('the app says where its source code is, and its link preview has a picture', async () => {
  const dev = await phone('Dev');
  const source = 'https://github.com/peteti-avinash/barabar';
  assert.equal(await dev.getByRole('link', { name: 'Source code' }).getAttribute('href'), source);
  await fits(dev, 'home-empty');
  await click(dev, 'About and privacy');
  assert.equal(await dev.getByRole('link', { name: 'Barabar on GitHub' }).getAttribute('href'), source);
  assert.equal(await dev.getByRole('link', { name: 'write it there' }).getAttribute('href'), `${source}/issues`);
  await fits(dev, 'about');
  const picture = await dev.locator('meta[property="og:image"]').getAttribute('content');
  const size = await dev.evaluate(async (path) => {
    const image = new Image();
    image.src = path;
    await image.decode();
    return [image.naturalWidth, image.naturalHeight];
  }, picture.replace('https://peteti-avinash.github.io/barabar/', ''));
  assert.deepEqual(size, [1200, 630]);
  await dev.context().close();
});

await step('leaving in the middle of reading blocks nothing, and a failed save is not silent', async () => {
  const uma = await phone('Uma');
  assert.equal(await uma.title(), 'Barabar: split group expenses offline');
  await click(uma, 'New group');
  await uma.getByLabel('Group name').fill('Hostel');
  await uma.getByLabel('Your name').fill('Uma');
  await uma.getByLabel('Friend').first().fill('Vik');
  await click(uma, 'Create group');
  await has(uma, 'No expenses yet');
  const result = await uma.evaluate(async () => {
    const { allGroups, changeGroup } = await import('./js/store.js');
    await allGroups();
    const read = allGroups().then(() => 'finished', () => 'cancelled');
    const write = changeGroup('aaaaaaaaaaaaaaaa', () => null).then(() => 'finished', () => 'cancelled');
    await Promise.resolve();
    await Promise.resolve();
    dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
    return [await read, await write, (await allGroups()).length];
  });
  assert.deepEqual(result, ['cancelled', 'finished', 1]);

  await click(uma, 'Add expense');
  await uma.getByLabel('Amount').fill('10');
  await uma.getByLabel('What was it for?').fill('Tea');
  await uma.evaluate(() => {
    const real = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function () {
      IDBDatabase.prototype.transaction = real;
      throw new Error('test: storage is broken');
    };
  });
  const save = () => uma.locator('form').getByRole('button', { name: 'Add expense' }).click();
  await save();
  await has(uma, 'That could not be saved.');
  await save();
  await has(uma, 'You get back ₹5');
  await uma.context().close();
  const others = errors.filter((e) => !e.includes('test: storage is broken'));
  assert.ok(others.length < errors.length);
  errors.splice(0, errors.length, ...others);
});

await step('several people can pay for one expense', async () => {
  const noor = await phone('Noor');
  await click(noor, 'New group');
  await noor.getByLabel('Group name').fill('Flat');
  await noor.getByLabel('Your name').fill('Noor');
  await noor.getByLabel('Friend').first().fill('Sam');
  await click(noor, 'Create group');
  await click(noor, 'Add expense');
  assert.equal(await noor.getByLabel('Noor (you) paid').isVisible(), false);
  await noor.getByLabel('Amount').fill('900');
  await noor.getByLabel('What was it for?').fill('Rent');
  await noor.getByLabel('Who paid?').selectOption({ label: 'Several people' });
  const save = () => noor.locator('form').getByRole('button', { name: /Add expense|Save changes/ }).click();
  await save();
  await has(noor, 'Write down what each person paid.');
  await noor.getByLabel('Noor (you) paid').fill('700');
  await has(noor, '₹200 still to assign.');
  await fits(noor, 'several-new');
  await save();
  await noor.getByLabel('Sam paid').fill('200');
  await save();
  await has(noor, 'You get back ₹250');
  await has(noor, '2 people paid');
  await noor.getByText('Rent').click();
  await noor.getByLabel('Amount').fill('1000');
  await save();
  await has(noor, '₹100 still to assign.');
  await noor.getByLabel('Who paid?').selectOption({ label: 'Sam' });
  await save();
  await has(noor, 'You owe ₹500');
  await noor.context().close();
});

await step('an expense can be paid in another currency', async () => {
  const tara = await phone('Tara');
  await click(tara, 'New group');
  await tara.getByLabel('Group name').fill('Paris');
  await tara.getByLabel('Your name').fill('Tara');
  await tara.getByLabel('Friend').first().fill('Jo');
  await click(tara, 'Create group');
  await click(tara, 'Add expense');
  const save = () => tara.locator('form').getByRole('button', { name: /Add expense|Save changes/ }).click();
  assert.equal(await tara.getByLabel('Currency').isVisible(), false);
  await tara.getByLabel('Amount').fill('40');
  await tara.getByLabel('What was it for?').fill('Museum');
  await click(tara, 'Other currency');
  assert.equal(await tara.getByLabel('Currency').inputValue(), 'EUR');
  await save();
  await has(tara, 'Enter the exchange rate, such as 98.5.');
  await tara.getByLabel('1 EUR in INR').fill('98.2');
  await has(tara, 'EUR 40 = ₹3,928');
  await tara.evaluate(() => scrollTo(0, 0));
  await fits(tara, 'currency');
  await save();
  await has(tara, 'You get back ₹1,964');
  await has(tara, 'You paid EUR 40');
  await fits(tara, 'currency-list');

  // The next one starts with the same currency and rate. Exact parts are typed in euros.
  await click(tara, 'Add expense');
  await tara.getByLabel('Amount').fill('10');
  await tara.getByLabel('What was it for?').fill('Coffee');
  await click(tara, 'Other currency');
  await has(tara, 'EUR 10 = ₹982');
  await tara.getByText('Exact').click();
  await tara.getByLabel('Jo', { exact: true }).fill('7.50');
  await has(tara, 'EUR 2.50 still to assign.');
  await tara.getByLabel('Tara (you)', { exact: true }).fill('2.50');
  await save();
  await has(tara, 'You get back ₹2,700.50');

  // A friend sees the same balances and what was typed.
  const jo = await phone('Jo');
  await open(jo, await linkOf(tara));
  await jo.getByLabel('Jo').check();
  await click(jo, 'Add group to this phone');
  await has(jo, 'You owe ₹2,700.50');
  await jo.getByRole('link', { name: /Coffee/ }).click();
  assert.equal(await jo.getByLabel('Amount').inputValue(), '10.00');
  assert.equal(await jo.getByLabel('1 EUR in INR').inputValue(), '98.2');
  assert.equal(await jo.getByLabel('Jo (you)', { exact: true }).inputValue(), '7.50');
  await click(jo, 'Type 1 INR in EUR instead');
  await jo.getByLabel('1 INR in EUR').fill('0.01');
  await has(jo, 'EUR 10 = ₹1,000');
  await jo.locator('form').getByRole('button', { name: 'Save changes' }).click();
  await has(jo, 'You owe ₹2,714');
  await open(tara, await linkOf(jo));
  await has(tara, '1 EUR = 98.2 INR → EUR 10 at 1 INR = 0.01 EUR');
  await click(tara, 'Add this change');
  await tara.getByRole('link', { name: /Coffee/ }).click();
  await click(tara, 'Back to INR');
  await tara.getByLabel('Amount').fill('900');
  await tara.getByText('Equally').click();
  await save();
  await has(tara, 'You get back ₹2,414');
  await tara.context().close();
  await jo.context().close();
});

await step('a Splitwise export becomes a group with the same balances', async () => {
  const sheet = (name, ...rows) => {
    const path = new URL(name, shots).pathname;
    writeFileSync(path, ['Date,Description,Category,Cost,Currency,Asha K.,Ravi,Meena', '', ...rows, ''].join('\n'));
    return path;
  };
  const good = sheet('goa-trip_2026-12-23_export.csv',
    '2026-12-01,"Hotel, two nights",Hotel,900.00,INR,600.00,-300.00,-300.00',
    '2026-12-02,Boat,Fun,100.00,INR,30.00,20.00,-50.00',
    '2026-12-02,Own coffee,Food,60.00,INR,0.00,0.00,0.00',
    '2026-12-03,Ravi paid Asha K.,Payment,280.00,INR,-280.00,280.00,0.00',
    '', '2026-12-05,Total balance, , ,INR,350.00,0.00,-350.00');
  const kiran = await phone('Splitwise user');
  await click(kiran, 'Bring a group from Splitwise');
  const input = kiran.getByLabel('Splitwise export');
  await input.waitFor();
  await fits(kiran, 'splitwise-start');
  await input.setInputFiles(sheet('broken.csv', '2026-12-01,Tea,Food,lots,INR,1.00,-1.00,0.00'));
  await has(kiran, 'Line 3 of this spreadsheet can\'t be read');
  await input.setInputFiles(good);
  assert.equal(await kiran.getByLabel('Group name').inputValue(), 'Goa trip');
  await has(kiran, 'gets back ₹350');
  await kiran.getByRole('link', { name: 'Back' }).click();
  await input.waitFor();
  await input.setInputFiles(good);
  await has(kiran, 'gets back ₹350');
  await has(kiran, '1 entry that changed nobody\'s balance is left out.');
  await fits(kiran, 'splitwise-review');
  await click(kiran, 'Create group');
  await has(kiran, 'Choose your name first.');
  await kiran.getByLabel('Asha K.').check();
  await click(kiran, 'Create group');
  await has(kiran, 'You get back ₹350');
  await has(kiran, 'Ravi paid you');
  await fits(kiran, 'splitwise-done');

  // Two people paid for the boat. Changing its title must not change that.
  await kiran.getByText('Boat').click();
  assert.equal(await kiran.getByLabel('Asha K. (you) paid').inputValue(), '55.00');
  assert.equal(await kiran.getByLabel('Ravi paid').inputValue(), '45.00');
  await fits(kiran, 'several-payers');
  await kiran.getByLabel('What was it for?').fill('Boat ride');
  await click(kiran, 'Save changes');
  await has(kiran, 'Boat ride');
  await has(kiran, 'You get back ₹350');

  await kiran.goto(`${base}#/open`);
  await kiran.getByLabel('Or choose a file').setInputFiles(sheet('two.csv', '2026-12-01,Tea,Food,90.00,INR,60.00,-30.00,-30.00', '2026-12-01,Sushi,Food,900,JPY,600,-300,-300', '2026-12-01,Soup,Food,90,HRK,60,-30,-30', '2026-12-05,Total balance, , ,INR,70.00,-40.00,-30.00'));
  await has(kiran, 'Entries in HRK are left out');
  await has(kiran, 'These totals are different: Asha K.');
  await fits(kiran, 'splitwise-two');
  await kiran.getByLabel('Ravi').check();
  await click(kiran, 'Create 2 groups');
  await has(kiran, 'Two (JPY)');
  await has(kiran, 'You owe ₹30');
  await kiran.context().close();
});

await step('names from a link are shown as plain text', async () => {
  const link = await asha.evaluate(async () => {
    const { toLinkText, newGroupId } = await import('./js/codec.js');
    const { makeEvent, newId } = await import('./js/core.js');
    const ev = [];
    const bad = '<img src=x onerror=document.title=1>';
    ev.push(makeEvent(ev, { kind: 'g', value: { n: bad } }));
    ev.push(makeEvent(ev, { kind: 'm', id: newId(8), value: { n: bad } }));
    return `${location.origin}${location.pathname}#g=${await toLinkText({ id: newGroupId(), currency: 'INR', events: ev })}`;
  });
  await open(asha, link);
  await has(asha, 'Which one are you?');
  assert.equal(await asha.getByText('You need no account').count(), 0, 'only for people who have no group yet');
  assert.equal(await asha.locator('main img').count(), 0);
  await open(asha, `${link.slice(0, -30)}`);
  await has(asha, 'damaged or was cut short');
});

await step('works with no internet', async () => {
  await asha.goto(base);
  await asha.evaluate(() => navigator.serviceWorker.ready);
  await asha.waitForFunction(async () => (await caches.keys()).some((k) => k.startsWith('barabar-')));
  await asha.reload();
  await asha.context().setOffline(true);
  await asha.reload();
  await has(asha, 'Goa trip');
  await asha.goto(`${base}${group}`);
  await add(asha, '55', 'Coconut water');
  await click(asha, /^Send/);
  await asha.getByText('Show a QR code').click();
  await asha.waitForFunction(() => document.querySelector('.qr')?.naturalWidth > 50);
  await fits(asha, 'share-offline');
  await asha.context().setOffline(false);
});

await step('a new release is offered and then used', async () => {
  release = '9.9.9';
  await asha.goto(base);
  await asha.evaluate(async () => (await navigator.serviceWorker.getRegistration()).update());
  // The page loads again by itself. Wait for that, or it interrupts the next step.
  await asha.evaluate(() => { window.beforeUpdate = true; });
  await asha.getByRole('button', { name: 'Update' }).click();
  await asha.waitForFunction(() => !window.beforeUpdate && document.readyState === 'complete');
  await asha.waitForFunction(async () => (await caches.keys()).join() === 'barabar-9.9.9');
  await has(asha, 'Goa trip');
});

await step('a group in another currency, which is offered again for the next group', async () => {
  const ola = await phone('Ola');
  await click(ola, 'New group');
  const currency = ola.getByLabel('Currency');
  assert.equal(await currency.inputValue(), 'INR');
  await currency.selectOption({ label: 'Polish Zloty (PLN)' });
  await ola.getByLabel('Group name').fill('Kraków');
  await ola.getByLabel('Your name').fill('Ola');
  await ola.getByLabel('Friend').nth(0).fill('Jan');
  await fits(ola, 'new-group-currency');
  await click(ola, 'Create group');
  await add(ola, '45,50', 'Pierogi');
  await has(ola, /You get back zł\s?22\.75/);
  await click(ola, 'Settle up');
  await has(ola, /gets? back zł\s?22\.75/);
  const jan = await phone('Jan');
  await open(jan, await linkOf(ola));
  await jan.getByLabel('Jan').check();
  await click(jan, 'Add group to this phone');
  await has(jan, /You owe zł\s?22\.75/);
  await jan.goto(`${base}#/new`);
  assert.equal(await jan.getByLabel('Currency').inputValue(), 'PLN');
  await ola.context().close();
  await jan.context().close();
});

await step('nothing overflows on a small phone with large text', async () => {
  const small = await phone('Small');
  await small.setViewportSize({ width: 320, height: 568 });
  await open(small, await (async () => { await asha.goto(`${base}${group}`); return linkOf(asha); })());
  await small.getByLabel('Asha').check();
  await click(small, 'Add group to this phone');
  await small.evaluate(() => (document.documentElement.style.fontSize = '125%'));
  for (const part of ['', '/settle', '/people', '/add', '/share', '/history', '/pay', '/totals']) {
    await small.goto(`${base}${group}${part}`);
    await small.locator('h1').waitFor();
    await small.waitForTimeout(80);
    await fits(small, `small${part.replace('/', '-')}`);
    if (part !== '/add') continue;
    await small.getByText('By items').click();
    await fits(small, 'small-bill');
  }
  await small.context().close();
});

await step('no errors, and no request left the site', async () => assert.deepEqual(errors, []));

await browser.close();
server.close();
console.log(`${steps.filter(Boolean).length} of ${steps.length} passed`);
process.exit(steps.every(Boolean) ? 0 : 1);
