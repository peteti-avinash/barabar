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

- Works with no internet. Your groups stay on your phone.
- Splits equally, by shares or by exact amounts. Several people can pay for one expense.
- Rent and other costs that repeat are added by themselves, on every phone in the group.
- You can type sums like `120+35.50×2` as the amount.
- Knows about 150 currencies. One expense can be in another currency, at the rate you type.
- Shows the few payments that settle everything. In rupee groups a button opens your UPI app with the amount filled in.
- Brings your groups over from Splitwise with the same balances.
- Keeps old versions, so you can bring back a deleted expense.

## Sharing a group

Send the group to your friends as a link, a QR code or a file. When they add something, they send it back, and Barabar joins both sides. If two people change the same expense, every phone keeps the same version.

- Phones don't sync by themselves. Send the group again after you change something.
- The expenses are inside the link, after the `#`, and browsers don't send that part to the website. But anyone who has the link can read the group.
- Save a backup now and then. iPhones can erase the data of websites that aren't opened for a while.

If you want automatic sync, try [Spliit](https://github.com/spliit-app/spliit) or [SplitPro](https://github.com/oss-apps/split-pro). Both are open source and use a server.

## Coming from Splitwise

1. On the Splitwise website, open the group and choose "Export as spreadsheet". In the app, look in the settings of the group.
2. In Barabar, choose "Bring a group from Splitwise" and pick that file. It is read on your phone and not sent anywhere.
3. Compare the balances, choose your name and create the group.

The file doesn't say who paid when several people paid for one entry, so those amounts can differ. The balances stay the same. Categories, notes and receipts are not brought over.

## Good to know

I tested it in Chrome, Firefox and WebKitGTK (close to Safari) on a computer, but not yet on a real phone or with a real UPI app. If something doesn't work, please [open an issue](https://github.com/peteti-avinash/barabar/issues), without your group's real names.

It is only in English so far. To help with the code, see [CONTRIBUTING.md](CONTRIBUTING.md).

## Licence

[MIT](LICENSE). QR codes are made with [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) by Kazuhiko Arase, also MIT.
