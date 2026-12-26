// Turns a group into text for a link, a QR code or a file, and back again.
// Everything read here may have been changed by a stranger, so all of it is
// checked before it is used.

import { cleanEvent, ID, isId, latestEvents, newId } from './core.js';
import { CURRENCIES, FIRST_CURRENCIES } from './money.js';

const VERSION = 5;
// Version 2 added currencies, version 3 expenses paid in another currency,
// version 4 expenses that repeat, version 5 bills with items and chosen
// categories.
// Groups that don't need these are still written as 1, so that phones without
// the update can open them.
const isNew = ({ v }) => !!(v?.i || v?.c || v?.l?.some((version) => version.c));
const versionFor = (currency, events) =>
  events.some(isNew) ? 5 : events.some((e) => e.k === 'r') ? 4 : events.some((e) => e.v?.o) ? 3 : FIRST_CURRENCIES.includes(currency) ? 1 : 2;
const MAX_BYTES = 8 * 1024 * 1024;
const MAX_EVENTS = 20000;
// Each one can make hundreds of expenses, which would freeze a phone.
const MAX_RULES = 1000;

export class ReadError extends Error {}

const toRow = (e) => [e.i, e.t, e.w, e.b, e.k, e.e, e.v];
const fromRow = ([i, t, w, b, k, e, v]) => ({ i, t, w, b, k, e, v });

function toPayload(group, events) {
  return { v: versionFor(group.currency, events), id: group.id, c: group.currency, ev: events.map(toRow) };
}

function fromPayload(p) {
  if (typeof p !== 'object' || p === null) throw new ReadError('damaged');
  if (Number.isInteger(p.v) && p.v > VERSION) throw new ReadError('newer');
  if (![1, 2, 3, 4, 5].includes(p.v) || !isId(p.id, ID.group) || !CURRENCIES.includes(p.c)) {
    throw new ReadError('damaged');
  }
  if (!Array.isArray(p.ev) || p.ev.length > MAX_EVENTS) throw new ReadError('damaged');
  const events = p.ev.map((row) => (Array.isArray(row) ? cleanEvent(fromRow(row), p.c) : null));
  if (new Set(events.filter((e) => e?.k === 'r').map((e) => e.e)).size > MAX_RULES) throw new ReadError('damaged');
  // Dropping only the bad parts would show wrong balances without saying so.
  if (events.includes(null) || !events.some((e) => e.k === 'g')) throw new ReadError('damaged');
  return { id: p.id, currency: p.c, events };
}

async function pipe(bytes, stream, limit = Infinity) {
  const reader = new Blob([bytes]).stream().pipeThrough(stream).getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) {
      reader.cancel().catch(() => {});
      throw new ReadError('damaged');
    }
    chunks.push(value);
  }
  return new Uint8Array(await new Blob(chunks).arrayBuffer());
}

function toBase64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 4096) s += String.fromCharCode(...bytes.subarray(i, i + 4096));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
const fromBase64 = (s) =>
  Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

/** Browsers from before 2023 can't pack links. Files work everywhere. */
export const canUseLinks = () => 'CompressionStream' in globalThis;

/** The text after "#g=" in a link. Leaves out older versions of each entry. */
export async function toLinkText(group) {
  const json = JSON.stringify(toPayload(group, latestEvents(group.events)));
  const bytes = await pipe(new TextEncoder().encode(json), new CompressionStream('deflate-raw'));
  return toBase64(bytes);
}

export async function fromLinkText(text) {
  if (!canUseLinks()) throw new ReadError('oldbrowser');
  try {
    const bytes = await pipe(fromBase64(text), new DecompressionStream('deflate-raw'), MAX_BYTES);
    return fromPayload(JSON.parse(new TextDecoder().decode(bytes)));
  } catch (error) {
    throw error instanceof ReadError ? error : new ReadError('damaged');
  }
}

/** Finds the group inside a pasted message, whatever is written around it. */
export function findLinkText(message) {
  return /#g=([A-Za-z0-9_-]+)/.exec(message)?.[1] ?? null;
}

/** One group to share, or all of them as a backup. Keeps the full history. */
export function toFileText(groups) {
  return JSON.stringify({ app: 'barabar', groups: groups.map((g) => toPayload(g, g.events)) });
}

export function fromFileText(text) {
  if (text.length > MAX_BYTES * 4) throw new ReadError('damaged');
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new ReadError('notours');
  }
  if (data?.app !== 'barabar' || !Array.isArray(data.groups)) throw new ReadError('notours');
  if (!data.groups.length || data.groups.length > 1000) throw new ReadError('damaged');
  return data.groups.map(fromPayload);
}

export const newGroupId = () => newId(ID.group);
