// Expenses that repeat, such as rent. Only the rule is shared:
//
//   rule = {
//     l: [{ n, a, p, s: as in an expense, d: first date, q: how often, j? }]
//     u: last date, when it was stopped
//   }
//
// Changing it adds a version to `l`, which counts from its own first date, so
// earlier expenses stay as they were. Every phone works out the expenses
// itself, with the same ids, up to today. An expense that somebody edited or
// deleted is stored like any other and replaces the one worked out here.

export const EARLIEST = '2020-01-01';
export const MAX_VERSIONS = 500;
export const HOW_OFTEN = [['w1', 'Every week'], ['w2', 'Every 2 weeks'], ['m1', 'Every month'], ['m3', 'Every 3 months'], ['m12', 'Every year']];

const split = (date) => date.split('-').map(Number);
const join = (y, m, d) => [String(y).padStart(4, '0'), String(m).padStart(2, '0'), String(d).padStart(2, '0')].join('-');
const daysIn = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const isLastDay = ([y, m, d]) => d === daysIn(y, m);

/** The day of the month it is meant for. In short months it moves to the last day. */
const monthDay = ({ d, j }) => j ?? split(d)[2];

/** The date number `n`, counted from the first one, so that the 31st stays the 31st. */
function dateAt(version, n) {
  const [y, m, d] = split(version.d);
  const steps = n * Number(version.q.slice(1));
  if (version.q[0] === 'w') return new Date(Date.UTC(y, m - 1, d + 7 * steps)).toISOString().slice(0, 10);
  const months = y * 12 + m - 1 + steps;
  const [year, month] = [Math.floor(months / 12), (months % 12) + 1];
  return join(year, month, Math.min(monthDay(version), daysIn(year, month)));
}

const dayBefore = (date) => {
  const [y, m, d] = split(date);
  return new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
};
const earlier = (a, b) => (a < b ? a : b);

/** Every date up to `today`, with the version that counts on it. */
export function dueDates({ l, u }, today) {
  const due = [];
  l.forEach((version, i) => {
    const next = l[i + 1];
    const end = [u, next && dayBefore(next.d)].filter(Boolean).reduce(earlier, today);
    for (let n = 0, date = version.d; date <= end; date = dateAt(version, ++n)) due.push({ date, version });
  });
  return due;
}

/** The first date after today and its version, or null when it was stopped before that. */
export function nextDue({ l, u }, today) {
  const at = l.findLastIndex((v) => v.d <= today);
  let next = l[at + 1] && { date: l[at + 1].d, version: l[at + 1] };
  if (at >= 0) {
    let n = 1;
    while (dateAt(l[at], n) <= today) n++;
    const date = dateAt(l[at], n);
    if (!next || date < next.date) next = { date, version: l[at] };
  }
  return u && next.date > u ? null : next;
}

/** The rule with a new version that counts from `value.d`. */
export function changeRule({ l }, value) {
  const now = l.findLast((v) => v.d <= value.d) ?? l[0];
  // On 28 February only because the month is short: it is still meant for the 31st.
  const short = value.q[0] === 'm' && now.q[0] === 'm' && split(value.d)[2] < monthDay(now)
    && dueDates({ l: [now] }, value.d).at(-1)?.date === value.d;
  return { l: [...l.filter((v) => v.d < value.d), { ...value, ...(short && { j: monthDay(now) }) }] };
}

/** How often and from when, or null if it isn't valid. */
export function cleanTiming({ d, q, j }) {
  if (d < EARLIEST || typeof q !== 'string' || !/^(w([1-9]|[1-4]\d|5[0-2])|m([1-9]|[1-5]\d|60))$/.test(q)) return null;
  if (j === undefined) return { q };
  const fits = q[0] === 'm' && Number.isInteger(j) && j <= 31 && j > split(d)[2] && isLastDay(split(d));
  return fits ? { q, j } : null;
}
