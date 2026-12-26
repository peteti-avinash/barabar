# Working on Barabar

Please open an issue first for bigger changes.

There is no build step: the files in this repository are the app.

```sh
npm install            # only needed for the browser tests
npm start              # http://localhost:8080
npm test               # merging, money and link checks
npm run test:browser   # two phones in a real Chrome
```

| File | What it holds |
| --- | --- |
| `js/core.js` | Changes, merging, splitting, balances, settling up |
| `js/repeat.js` | Dates of expenses that repeat |
| `js/categories.js` | Categories and totals |
| `js/money.js` | Reading and writing amounts |
| `js/codec.js` | Links and files, and checking what comes in |
| `js/splitwise.js` | Reading a Splitwise export |
| `js/explain.js` | Putting changes into words |
| `js/store.js` | Saving on the phone |
| `js/screens.js`, `js/app.js` | What you see |
| `sw.js` | Offline copy. Raise `VERSION` here and in `package.json` for every release |

Phones must keep agreeing with each other. Don't change how `core.js` and `repeat.js` merge, split or make ids without raising the format version in `codec.js`.

A Splitwise file says how much each entry changed everybody's balance, not who paid what. `splitwise.js` works out the payer from that. In a currency without decimals, parts of a unit are rounded.
