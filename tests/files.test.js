import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const sw = read('sw.js');
const listed = [...sw.match(/FILES = \[([^\]]*)\]/)[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);

test('the offline copy holds every file of the app', () => {
  const files = ['js', 'vendor', 'icons'].flatMap((dir) => readdirSync(new URL(`../${dir}`, import.meta.url)).map((f) => `${dir}/${f}`));
  assert.deepEqual([...listed].sort(), ['./', 'app.css', 'manifest.webmanifest', ...files].sort());
  for (const f of listed) assert.ok(existsSync(new URL(`../${f}`, import.meta.url)), f);
});

test('the version is the same everywhere', () => {
  assert.equal(sw.match(/VERSION = '([^']+)'/)[1], JSON.parse(read('package.json')).version);
});

test('nothing in the app talks to another website or writes HTML', () => {
  assert.match(read('index.html'), /default-src 'none'/);
  for (const f of readdirSync(new URL('../js', import.meta.url))) {
    // The one address in the code: a link that people can tap.
    const code = read(`js/${f}`).replace("const SOURCE = 'https://github.com/peteti-avinash/barabar';", '');
    assert.doesNotMatch(code, /innerHTML|insertAdjacentHTML|document\.write|\beval\(|https?:\/\//, f);
    assert.doesNotMatch(code, /\bfetch\(|XMLHttpRequest|sendBeacon|WebSocket/, f);
  }
});
