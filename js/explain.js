// Puts a change into words. It names everything that is different, because
// this is what people read before they accept changes from somebody else.

import { categoryName, guessCategory } from './categories.js';
import { formatMoney, withCode } from './money.js';
import { HOW_OFTEN } from './repeat.js';

const list = (names) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);

/** The rate the way it was typed: "1 EUR = 98.2 INR". */
export const rateText = ({ c, r, i }, currency) => (i ? `1 ${currency} = ${r} ${c}` : `1 ${c} = ${r} ${currency}`);

/** "Every month", also for a rhythm that this version doesn't offer. */
export const howOften = (q) =>
  HOW_OFTEN.find(([value]) => value === q)?.[1] ?? `Every ${q.slice(1)} ${q[0] === 'w' ? 'weeks' : 'months'}`;

/** `nameOf` gives a person's name for an id, `money` shows an amount. */
function words({ nameOf, money, currency }) {
  const names = (record) => Object.keys(record).map(nameOf).sort();
  const parts = (record, show) => Object.entries(record).map(([id, n]) => `${nameOf(id)} ${show(n)}`).sort().join(', ');
  const payers = (v) => (Object.keys(v.p).length > 1 ? parts(v.p, money) : names(v.p).join());
  const split = ({ m, v }) => {
    const who = names(v);
    if (who.length === 1) return `only ${who[0]}`;
    return m === 'eq' ? `equally between ${who.join(', ')}` : m === 'sh' ? `by shares: ${parts(v, String)}` : parts(v, money);
  };
  const title = (v) => (v.r ? `${list(names(v.p))} paid ${list(names(v.s.v))} ${money(v.a)}` : `${v.n}, ${money(v.a)}`);
  const original = ({ o }) => o && `${withCode(o.a, o.c)} at ${rateText(o, currency)}`;
  const items = (v) => v.i?.map(([name, n, who], at) =>
    `${name || `item ${at + 1}`} ${v.o ? withCode(n, v.o.c) : money(n)} for ${list(who.map(nameOf).sort())}`).join('; ');
  // Without a choice it follows the title, which has a line of its own.
  const category = (v, other) => (v.c || other?.c) && categoryName(v.c ?? guessCategory(v.n));
  return { payers, split, title, original, items, category };
}

const arrow = (label, before, after) => (before === after ? null : `${label}${before || 'none'} → ${after || 'none'}`);

/**
 * `before` is what this phone has now, or undefined. Returns the headline and
 * a line for each difference.
 */
export function explain(event, before, options) {
  const { k, v } = event;
  const say = words(options);

  if (k === 'g') return { headline: before ? 'Group name' : `Group name: ${v.n}`, details: before ? [arrow('', before.n, v.n)].filter(Boolean) : [] };

  if (k === 'm') {
    if (!before) return { headline: `New person: ${v.n}`, details: v.u ? [`UPI ID ${v.u}`] : [] };
    const details = [
      arrow('name ', before.n, v.n),
      arrow('UPI ID ', before.u, v.u),
      !before.h && v.h && 'has left the group',
      before.h && !v.h && 'is back in the group'
    ].filter(Boolean);
    if (v.u && v.u !== before.u) details.push(`Ask ${v.n} if this UPI ID is right before anyone pays it.`);
    return { headline: before.n, details };
  }

  if (k === 'r') {
    const line = (x) => `from ${x.d}: ${say.title(x)}, ${howOften(x.q).toLowerCase()}, paid by ${say.payers(x)}, split ${say.split(x.s)}${x.j ? `, on day ${x.j} in longer months` : ''}${x.c ? `, category ${categoryName(x.c)}` : ''}`;
    const lines = (rule) => rule.l.map(line);
    const now = lines(v);
    const old = before ? lines(before) : [];
    return {
      headline: before ? `Repeats: ${say.title(before.l.at(-1))}` : `New, repeats: ${say.title(v.l.at(-1))}`,
      details: [
        ...old.filter((x) => !now.includes(x)).map((x) => `no longer ${x}`),
        ...now.filter((x) => !old.includes(x)),
        v.u !== before?.u && (v.u ? `stopped, the last day is ${v.u}` : 'goes on again')
      ].filter(Boolean)
    };
  }

  if (!v) return { headline: `Deleted: ${before ? say.title(before) : 'an entry'}`, details: [] };
  if (!before) {
    return { headline: `New: ${say.title(v)}`, details: v.r ? [v.d] : [`paid by ${say.payers(v)}, split ${say.split(v.s)}, ${v.d}`, v.i && `items: ${say.items(v)}`, say.original(v), v.c && `category ${say.category(v)}`].filter(Boolean) };
  }
  const details = v.r && before.r
    ? [arrow('', say.title(before), say.title(v))]
    : [
        arrow('', before.n, v.n),
        arrow('amount ', options.money(before.a), options.money(v.a)),
        arrow('other currency ', say.original(before), say.original(v)),
        arrow('paid by ', say.payers(before), say.payers(v)),
        arrow('split ', say.split(before.s), say.split(v.s)),
        arrow('items: ', say.items(before), say.items(v)),
        arrow('category ', say.category(before, v), say.category(v, before))
      ];
  details.push(arrow('date ', before.d, v.d));
  return { headline: say.title(before), details: details.filter(Boolean) };
}

export const moneyIn = (currency) => (amount) => formatMoney(amount, currency, currency === 'INR' ? 'en-IN' : undefined);
