// Money is always a whole number of the smallest unit (paise, cents), never a
// fraction, so nothing is lost to rounding.

export const CURRENCIES = [
  'INR', 'USD', 'EUR', 'GBP', 'AED', 'AUD', 'BDT', 'BRL', 'CAD', 'CHF', 'CNY',
  'IDR', 'JPY', 'KES', 'KRW', 'KWD', 'LKR', 'MXN', 'MYR', 'NGN', 'NPR', 'NZD',
  'PHP', 'PKR', 'SAR', 'SEK', 'SGD', 'THB', 'TRY', 'VND', 'ZAR'
];

// Fixed here rather than read from Intl, so that every phone agrees.
const DECIMALS = { JPY: 0, KRW: 0, VND: 0, KWD: 3 };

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

/** Plain digits for an input field or a payment link: 12550 -> "125.50". */
export function toPlain(amount, currency) {
  const decimals = decimalsOf(currency);
  const digits = String(Math.abs(amount)).padStart(decimals + 1, '0');
  const sign = amount < 0 ? '-' : '';
  if (!decimals) return sign + digits;
  return `${sign}${digits.slice(0, -decimals)}.${digits.slice(-decimals)}`;
}

export function formatMoney(amount, currency, locale) {
  const decimals = decimalsOf(currency);
  const whole = amount % 10 ** decimals === 0;
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency,
    currencyDisplay: 'narrowSymbol',
    minimumFractionDigits: whole ? 0 : decimals,
    maximumFractionDigits: decimals
  }).format(amount / 10 ** decimals);
}
