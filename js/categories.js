// What an expense was for. Most people never choose this, so it is worked out
// from the title when it is shown. Only a choice that differs is stored.
//
// The codes are part of shared groups: never rename one that was released. New
// ones can be added, older versions show them as "Other".
import { splitAmount } from './core.js';

export const CATEGORIES = [
  ['food', 'Eating and drinking', `dinner lunch breakfast brunch supper meal food snack snacks tea chai coffee cafe café
    restaurant pizza burger sandwich biryani dosa thali momos kebab sushi ice dessert cake bakery beer wine drinks bar pub swiggy zomato`],
  ['groceries', 'Groceries', `grocery groceries supermarket vegetable vegetables veggies fruit fruits milk bread eggs rice atta
    kirana bigbasket blinkit zepto dmart aldi lidl tesco`],
  ['home', 'Rent and bills', `rent electricity power internet wifi broadband heating utilities maid cook cleaner cleaning
    furniture deposit repair repairs plumber laundry`],
  ['travel', 'Travel', `taxi cab auto rickshaw uber ola lyft rapido bus train metro tram flight flights plane ferry boat
    petrol diesel fuel parking toll tolls car scooter bike airport`],
  ['stay', 'Places to stay', 'hotel hostel airbnb resort homestay lodge camping campsite'],
  ['fun', 'Free time', 'movie movies cinema museum concert party netflix spotify game games bowling zoo trek safari karaoke'],
  ['shopping', 'Shopping', 'clothes shoes gift gifts present presents souvenir souvenirs amazon flipkart ikea'],
  ['health', 'Health', 'doctor medicine medicines pharmacy hospital dentist chemist gym'],
  ['other', 'Other', '']
];

const LABELS = new Map(CATEGORIES.map(([code, label]) => [code, label]));
const WORDS = new Map(CATEGORIES.flatMap(([code, , words]) => words.split(/\s+/).filter(Boolean).map((w) => [w, code])));

export const categoryName = (code) => LABELS.get(code) ?? LABELS.get('other');

/** The category a title sounds like. The main word is the last one before "at", "to" and so on. */
export function guessCategory(title) {
  const [main, ...rest] = title.toLowerCase().split(/\s(?:at|in|for|from|to|on|with|near|by)\s/);
  const wordsOf = (text) => text.match(/[\p{L}\p{M}]+/gu) ?? [];
  const found = [...wordsOf(main).reverse(), ...wordsOf(rest.join(' '))].filter((w) => WORDS.has(w));
  // "Car rent" is about the car.
  return WORDS.get(found.find((w) => w !== 'rent') ?? found[0]) ?? 'other';
}

/** What an expense counts as: what somebody chose for it, else what its title sounds like. */
export function categoryOf({ title, category }) {
  const code = category ?? guessCategory(title);
  return LABELS.has(code) ? code : 'other';
}

/** The last choice for an expense with this title, to start a new one with. */
export function lastChoice(expenses, title) {
  const key = (text) => text.trim().toLowerCase();
  const same = expenses.filter((x) => x.category && key(x.title) === key(title));
  return same.sort((a, b) => b.changed - a.changed || (a.id < b.id ? -1 : 1))[0]?.category;
}

/** What was spent, without repayments: in all, by category (the most first) and by person. */
export function readTotals(expenses) {
  const [categories, people] = [new Map(), new Map()];
  const at = (map, id, empty) => map.get(id) ?? map.set(id, empty()).get(id);
  const add = (map, id, n) => map.set(id, (map.get(id) ?? 0) + n);
  let total = 0;
  for (const x of expenses.filter((e) => !e.repayment)) {
    const category = at(categories, categoryOf(x), () => ({ total: 0, shares: new Map(), expenses: [] }));
    total += x.amount;
    category.total += x.amount;
    category.expenses.push(x);
    for (const [id, n] of Object.entries(x.paid)) at(people, id, () => ({ paid: 0, share: 0 })).paid += n;
    for (const [id, n] of splitAmount(x.amount, x.split, x.id)) {
      at(people, id, () => ({ paid: 0, share: 0 })).share += n;
      add(category.shares, id, n);
    }
  }
  return { total, people, categories: [...categories].map(([code, c]) => ({ code, ...c })).sort((a, b) => b.total - a.total || (a.code < b.code ? -1 : 1)) };
}
