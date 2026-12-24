# Barabar

Split group expenses offline. No account, no server, no ads, no daily limit.

**Open it: https://peteti-avinash.github.io/barabar/** (then use "Add to Home screen" to keep it like an app)

<p>
  <img src="docs/expenses.png" width="240" alt="A list of a trip's expenses, with who paid and what you lent or owe">
  <img src="docs/settle.png" width="240" alt="Everyone's balance as a bar, and the payments that make it even">
  <img src="docs/add-dark.png" width="240" alt="Adding an expense in dark mode, split equally between three people">
</p>

*Barabar* (बराबर) means "equal" in Hindi.

## What it does

- Splits equally, by shares, or by exact amounts. Every paisa is accounted for. Several people can pay for one expense.
- Knows about 150 currencies. An expense can be in another currency than the group's: type the exchange rate you got, and Barabar converts it, also without internet.
- Shows who owes whom, and a short list of payments that settles everything.
- For groups in rupees, a button that opens your UPI app with the amount filled in. This is new and not yet tried with every UPI app. Some may refuse it, and then the UPI ID is there to type in.
- Keeps every change your phone has seen, so a deleted or wrongly edited expense can be brought back.
- Brings a group over from Splitwise with the same balances (see below).
- Works with no internet. Made for phones first. Tested in Chrome, Firefox and WebKitGTK (the engine Safari is built on) on a computer. Reports from real phones are welcome.

## How sharing works

There is no server that keeps your group. You send the group to your friends as a link, a QR code or a file, for example in your group chat. When they add something, they send it back. Barabar joins both sides, and every phone that has seen the same changes shows the same balances.

The expenses are inside the link, after the `#`. Browsers don't send that part to the website.

**What this means for you**

- Phones don't sync by themselves. Send the group again after you change something.
- Anyone who has the link can read that group and can send back changes. You see all changes before you add them.
- Your groups are only on your phone. Save a backup now and then (Backup, on the first screen). iPhones can erase the data of websites that aren't opened for a while.
- If two people change the same expense while apart, one version is kept, the same one on every phone.

If you want phones to sync automatically, try [Spliit](https://github.com/spliit-app/spliit) or [SplitPro](https://github.com/oss-apps/split-pro). Both are open source and use a server.

## Coming from Splitwise

1. On the Splitwise website, open the group and choose "Export as spreadsheet". In the app, look in the settings of the group.
2. In Barabar, choose "Bring a group from Splitwise" and pick that file. It is read on your phone and not sent anywhere.
3. Compare the balances, choose your name and create the group. Then share it, so that only one of you has to do this.

The file says how much each entry changed everybody's balance, not who paid what. Barabar works out the payer from that. Balances match, but when several people paid for one entry, the amounts they paid may differ from what was typed in Splitwise. In a currency without decimals, such as the Chilean peso, parts of a unit are rounded. Categories, notes and receipts are not brought over.

The import was written from sample files. If yours doesn't open or a balance is different, please open an issue (without your real names).

## Not done yet

- Languages other than English

Help is welcome. Please open an issue first for bigger changes.

## Working on it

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
| `js/money.js` | Reading and writing amounts |
| `js/codec.js` | Links and files, and checking what comes in |
| `js/splitwise.js` | Reading a Splitwise export |
| `js/explain.js` | Putting changes into words |
| `js/store.js` | Saving on the phone |
| `js/screens.js`, `js/app.js` | What you see |
| `sw.js` | Offline copy. Raise `VERSION` here and in `package.json` for every release |

Phones must keep agreeing with each other, so don't change how `core.js` merges or splits without raising the format version in `codec.js`.

## Licence

[MIT](LICENSE). QR codes are made with [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) by Kazuhiko Arase, also MIT.
