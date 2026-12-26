// Money is always a whole number of the smallest unit (paise, cents), never a
// fraction, so nothing is lost to rounding.

// Phones with version 0.3 or older know only these.
export const FIRST_CURRENCIES = [
  'INR', 'USD', 'EUR', 'GBP', 'AED', 'AUD', 'BDT', 'BRL', 'CAD', 'CHF', 'CNY',
  'IDR', 'JPY', 'KES', 'KRW', 'KWD', 'LKR', 'MXN', 'MYR', 'NGN', 'NPR', 'NZD',
  'PHP', 'PKR', 'SAR', 'SEK', 'SGD', 'THB', 'TRY', 'VND', 'ZAR'
];

export const CURRENCIES = [...FIRST_CURRENCIES, ...`
  AFN ALL AMD AOA ARS AWG AZN BAM BBD BGN BHD BIF BMD BND BOB BSD BTN BWP BYN
  BZD CDF CLP COP CRC CUP CVE CZK DJF DKK DOP DZD EGP ERN ETB FJD FKP GEL GHS
  GIP GMD GNF GTQ GYD HKD HNL HTG HUF ILS IQD IRR ISK JMD JOD KGS KHR KMF KPW
  KYD KZT LAK LBP LRD LSL LYD MAD MDL MGA MKD MMK MNT MOP MRU MUR MVR MWK MZN
  NAD NIO NOK OMR PAB PEN PGK PLN PYG QAR RON RSD RUB RWF SBD SCR SDG SHP SLE
  SOS SRD SSP STN SVC SYP SZL TJS TMT TND TOP TTD TWD TZS UAH UGX UYU UZS VES
  VUV WST XAF XCD XCG XOF XPF YER ZMW
`.trim().split(/\s+/)];

// Fixed here rather than read from Intl, so that every phone agrees. Never
// change one that was released: it would change the amounts of old groups.
const DECIMALS = {
  BIF: 0, CLP: 0, DJF: 0, GNF: 0, ISK: 0, JPY: 0, KMF: 0, KRW: 0, PYG: 0,
  RWF: 0, UGX: 0, VND: 0, VUV: 0, XAF: 0, XOF: 0, XPF: 0,
  BHD: 3, JOD: 3, KWD: 3, LYD: 3, OMR: 3, TND: 3
};

/** Code and name of every currency, the most used first, then by name. */
export function currencyNames() {
  const names = new Intl.DisplayNames('en', { type: 'currency' });
  const all = CURRENCIES.map((code) => ({ code, name: names.of(code) }));
  return [...all.slice(0, 4), ...all.slice(4).sort((a, b) => a.name.localeCompare(b.name, 'en'))];
}

export const decimalsOf = (currency) => DECIMALS[currency] ?? 2;

export const MAX_AMOUNT = 1e13;

/**
 * Reads what a person typed as an amount. Returns null when it isn't a
 * positive amount or could mean two different things, such as "1.250" rupees.
 */
export function parseAmount(text, currency) {
  const decimals = decimalsOf(currency);
  const s = String(text).replace(/[\s\u00a0\u202f']/g, '');
  if (!/^\d[\d.,]*$|^[.,]\d+$/.test(s)) return null;

  const dots = s.split('.').length - 1;
  const commas = s.split(',').length - 1;
  let point = -1;
  if (dots && commas) {
    point = Math.max(s.lastIndexOf('.'), s.lastIndexOf(','));
    if (s.split(s[point]).length > 2) return null;
  } else if (dots + commas === 1) {
    const at = Math.max(s.indexOf('.'), s.indexOf(','));
    const after = s.length - at - 1;
    if (after <= decimals && !(after === 3 && s[at] === ',')) point = at;
    else if (after !== 3 || s[at] === '.' || decimals === 3) return null;
  }

  const whole = (point < 0 ? s : s.slice(0, point)).replace(/[.,]/g, '');
  const part = point < 0 ? '' : s.slice(point + 1);
  if (part.length > decimals) return null;
  // Separators before the decimal point must look like 1,250 or 1,25,000.
  const grouped = point < 0 ? s : s.slice(0, point);
  if (/[.,]/.test(grouped) && !/^\d{1,3}([.,]\d{2,3})*[.,]\d{3}$/.test(grouped)) {
    return null;
  }

  const amount = Number(whole + part.padEnd(decimals, '0'));
  return amount > 0 && amount <= MAX_AMOUNT ? amount : null;
}

/**
 * Reads an amount that may be a sum, such as "12 + 3.50" or "3 × 80 - 20".
 * Every number has to be clear by itself, and only the result is rounded.
 */
export function parseSum(text, currency) {
  const s = String(text).replace(/[\u2212\u2013]/g, '-').replace(/[*xX]/g, '×').replace(/\//g, '÷');
  if (!/[-+×÷]/.test(s)) return parseAmount(s, currency);
  let [top, bottom] = [0n, 1n];
  for (const [, sign, term] of s.matchAll(/([-+]?)([^-+]*)/g)) {
    if (!sign && !term) continue;
    const [first, ...rest] = term.split(/(?=[×÷])/);
    const money = parseAmount(first, currency);
    if (!money) return null;
    let [n, d] = [BigInt(money), 1n];
    for (const part of rest) {
      const number = parseRate(part.slice(1));
      if (!number) return null;
      const [whole, decimals = ''] = number.split('.');
      const [value, scale] = [BigInt(whole + decimals), 10n ** BigInt(decimals.length)];
      [n, d] = part[0] === '×' ? [n * value, d * scale] : [n * scale, d * value];
    }
    top = top * d + (sign === '-' ? -n : n) * bottom;
    bottom *= d;
  }
  if (top <= 0n) return null;
  const amount = (2n * top + bottom) / (2n * bottom);
  return amount > 0n && amount <= BigInt(MAX_AMOUNT) ? Number(amount) : null;
}

/** A rate as it is kept: plain digits, no needless zeros, such as "98.2". */
export const isRate = (v) =>
  typeof v === 'string' && v !== '0' && /^(0|[1-9]\d{0,8})(\.\d{0,8}[1-9])?$/.test(v);

/**
 * Reads a typed exchange rate. Here "1.085" has three decimals, because rates
 * often do. The form shows what the amount comes to, so a mix-up is visible.
 */
export function parseRate(text) {
  const s = String(text).replace(/[\s\u00a0\u202f']/g, '');
  if (!/^\d[\d.,]*$|^[.,]\d+$/.test(s)) return null;
  const marks = s.match(/[.,]/g) ?? [];
  const last = marks.at(-1);
  const at = s.lastIndexOf(last);
  const thousands = marks.length > 1
    ? marks.every((m) => m === last)
    : last === ',' && /^[1-9]\d{0,2},\d{3}$/.test(s);
  const grouped = !marks.length || thousands ? s : s.slice(0, at);
  if (/[.,]/.test(grouped) && !/^\d{1,3}([.,]\d{2,3})*[.,]\d{3}$/.test(grouped)) return null;
  const whole = grouped.replace(/[.,]/g, '').replace(/^0+(?=\d)/, '') || '0';
  const part = grouped === s ? '' : s.slice(at + 1).replace(/0+$/, '');
  const rate = part ? `${whole}.${part}` : whole;
  return isRate(rate) ? rate : null;
}

/**
 * What an amount is worth in another currency, rounded to the smallest unit.
 * `rate` is how much one `from` is in `to`, or the other way round when
 * `inverse` is set. Null when it comes to nothing or to far too much.
 */
export function convert(amount, from, to, rate, inverse = false) {
  const [whole, part = ''] = rate.split('.');
  const [digits, scale] = [BigInt(whole + part), 10n ** BigInt(part.length)];
  const top = BigInt(amount) * (inverse ? scale : digits) * 10n ** BigInt(decimalsOf(to));
  const bottom = (inverse ? digits : scale) * 10n ** BigInt(decimalsOf(from));
  const worth = (2n * top + bottom) / (2n * bottom);
  return worth > 0n && worth <= BigInt(MAX_AMOUNT) ? Number(worth) : null;
}

/** Plain digits for an input field or a payment link: 12550 -> "125.50". */
export function toPlain(amount, currency) {
  const decimals = decimalsOf(currency);
  const digits = String(Math.abs(amount)).padStart(decimals + 1, '0');
  const sign = amount < 0 ? '-' : '';
  if (!decimals) return sign + digits;
  return `${sign}${digits.slice(0, -decimals)}.${digits.slice(-decimals)}`;
}

/** "EUR 40": for amounts that stand next to another currency. */
export const withCode = (amount, currency) => formatMoney(amount, currency, undefined, 'code');

export function formatMoney(amount, currency, locale, currencyDisplay = 'narrowSymbol') {
  const decimals = decimalsOf(currency);
  const whole = amount % 10 ** decimals === 0;
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency,
    currencyDisplay,
    minimumFractionDigits: whole ? 0 : decimals,
    maximumFractionDigits: decimals
  }).format(amount / 10 ** decimals);
}
