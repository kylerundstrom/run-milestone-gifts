# Run Milestone Gifts

Personalised gifts for runners, made from their own 5k results: posters, framed prints, mugs, t-shirts, tote bags, coasters and cards.

Unofficial fan project. Not affiliated with or endorsed by parkrun.

- `index.html` is the whole site. Shop settings (prices, Stripe links, contact email) are in the `SHOP` block near the top of its script.
- `worker/checkout.js` is the checkout service (a Cloudflare Worker, deployed by hand): payments, gift voucher codes, print orders and the funnel counts. Its tests: `cd worker/test && npm install && npm test`.
- `thanks.html` shows a buyer their gift voucher (drawn by `voucher.js`). `orders.html` is where print orders are approved; `tools/orders.py` hands it the files `tools/make_print.py` makes. Both orders and funnel pages need a secret key.
- `geo.json` holds venue locations and the map outline.
