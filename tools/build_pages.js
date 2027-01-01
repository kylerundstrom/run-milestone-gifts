/* Builds the gift landing pages (parkrun-mug.html and friends), their pictures (img/) and sitemap.xml.
   The shop itself is one page that swaps views with #links, which search engines treat as a single page.
   These give each kind of gift an address of its own. Names and prices come from index.html, so run this
   again after changing a price, a design or the copy below:

     node tools/build_pages.js            (needs Playwright; add --no-images to rebuild the words only) */
'use strict';
const fs = require('fs'), path = require('path'), http = require('http');
const { chromium } = require('playwright');
const ROOT = path.join(__dirname, '..'), SITE = 'https://runmilestonegifts.co.uk/';

/* Pictures: file name -> [product id, colour, view, year] */
const PICS = {
  'parkrun-mug-stats': ['mug', 'dark', 'stats', 0], 'parkrun-mug-map': ['mug', 'dark', 'map', 0], 'parkrun-mug-number': ['mug', 'light', 'number', 0],
  'parkrun-t-shirt-tour': ['tee-map', 'dark', 'front', 0], 'parkrun-t-shirt-key-stats': ['tee-stats', 'light', 'front', 0], 'parkrun-t-shirt-varsity': ['tee-number', 'dark', 'front', 0],
  'parkrun-poster': ['poster', 'light', 'full', 0], 'parkrun-poster-map': ['poster', 'dark', 'map', 0], 'parkrun-poster-framed': ['framed-a4', 'dark', 'framed', 0], 'parkrun-challenge-poster': ['challenge', 'light', 'full', 0],
  'parkrun-milestone-card': ['card', 'light', 'number', 0], 'parkrun-gift-voucher': ['voucher-30', 'light', 'voucher', 0],
  '2026-parkruns-t-shirt': ['tee-map', 'dark', 'front', 2026], '2026-parkruns-mug': ['mug', 'light', 'stats', 2026], '2026-parkruns-poster': ['poster', 'dark', 'full', 2026]
};
const SAME = 'Just the runner’s name and their home parkrun. You don’t need their barcode number. If two people there share a name, we email you before making anything.';
const WHEN = 'Usually within a week. We build the design within a day of your order, send it to print and email you a picture of it. UK delivery is free.';
const OFFICIAL = 'No. Run Milestone Gifts is an unofficial fan project, not affiliated with or endorsed by parkrun.';

/* One entry per page. items: [product id, link, picture, heading, words] */
const PAGES = [
  { file: 'parkrun-mug.html', nav: 'Mugs', title: 'Personalised parkrun Mug, Made From Their Results', h1: 'Personalised parkrun mug',
    desc: 'A parkrun mug with their own numbers on it: total finishes, fastest time and a map of everywhere they’ve run. Just give us a name and home parkrun. {mug}, free UK delivery.',
    lede: 'Most parkrun mugs say the same thing for everyone. This one is printed with one runner’s own record: their key numbers, a map of everywhere they’ve run, and their finish count on a race number.',
    product: 'mug',
    items: [
      ['mug', '#p/mug', 'parkrun-mug-stats', 'Their numbers on one side', 'Places run, countries, kilometres and fastest time, worked out from their results.'],
      ['mug', '#p/mug', 'parkrun-mug-map', 'A map in the middle', 'A dot for every parkrun they’ve been to, whether that’s one or fifty.'],
      ['mug', '#p/mug', 'parkrun-mug-number', 'Their finish count on the other', 'Set on a race number, so the milestone is the first thing anyone sees. Comes in light or dark.']],
    faq: [['What size is the mug?', '11oz, ceramic, printed all the way round.'], ['What do you need from me?', SAME], ['Can I get a poster to match?', 'Yes. The <a href="./#p/both">poster and mug set</a> is {both}, £4.99 less than buying them separately. They’re made in different places, so they arrive separately.'], ['When will it arrive?', WHEN], ['Is it an official parkrun mug?', OFFICIAL]] },
  { file: 'parkrun-t-shirt.html', nav: 'T-shirts', title: 'Personalised parkrun T-Shirt With Their Own Results', h1: 'Personalised parkrun t-shirts',
    desc: 'A parkrun t-shirt made from their real results: a tour shirt listing every venue, a varsity number or their key stats. {tee-map}, S to XXL, free UK delivery.',
    lede: 'Three designs, each made from one runner’s own results. Pick the one that suits them, choose a size and colour, and tell us their name and home parkrun.',
    product: 'tee-map',
    items: [
      ['tee-map', '#p/tee-map', 'parkrun-t-shirt-tour', 'Tour t-shirt', 'Like a band’s tour shirt: their name up top, a map of everywhere they’ve run, and the venues listed like tour dates.'],
      ['tee-number', '#p/tee-number', 'parkrun-t-shirt-varsity', 'Varsity t-shirt', 'Their finish count in big outlined numbers, with their home parkrun and the year they started.'],
      ['tee-stats', '#p/tee-stats', 'parkrun-t-shirt-key-stats', 'Key stats t-shirt', 'Their four biggest numbers, over a barcode with a bar for every week they ran.']],
    faq: [['What sizes and colours are there?', 'S, M, L, XL and XXL. Black with lime, or white with orange. The back is plain.'], ['Can it show just this year’s parkruns?', 'Yes. Choose “Just 2026” on the t-shirt’s page and it lists the dates and venues of that one year. See <a href="2026-parkruns.html">2026 in parkruns</a>.'], ['What do you need from me?', SAME], ['When will it arrive?', WHEN], ['Is this an official milestone t-shirt?', OFFICIAL + ' The official milestone shirts come from parkrun’s own shop.']] },
  { file: 'parkrun-poster.html', nav: 'Posters', title: 'Personalised parkrun Poster: Every Finish and a Map', h1: 'Personalised parkrun poster',
    desc: 'Their whole parkrun career on one poster: total finishes, every finish time and a map of everywhere they’ve run. A3 print {poster}, framed from {framed-a4}. Free UK delivery.',
    lede: 'Every parkrun they’ve done on one print: total finishes, every week they ran, every finish time, and a map of everywhere they’ve been. We look the results up, so there’s nothing to copy or paste.',
    product: 'poster',
    items: [
      ['poster', '#p/poster', 'parkrun-poster', 'A3 poster', 'Matte art paper, in light or dark. Fits any standard A3 frame.'],
      ['framed-a4', '#p/framed-a4', 'parkrun-poster-framed', 'Framed poster', 'In a wooden frame with a white mount, ready to hang. A4, or A3 for {framed}.'],
      ['challenge', '#p/challenge', 'parkrun-challenge-poster', 'Challenge poster', 'For the parkrun tourist: the alphabet challenge, stopwatch bingo, Cowell Club and more, ticked or counted.']],
    faq: [['What if they’ve only been to one parkrun?', 'It still works. Every week they ran and every finish time is on there, and the design adjusts when there are only a few places to map.'], ['What if they keep running after I order?', 'The poster uses their results up to the day we make it, and the date range is printed on it.'], ['What do you need from me?', SAME], ['When will it arrive?', WHEN], ['Is it made by parkrun?', OFFICIAL]] },
  { file: 'parkrun-milestone-gifts.html', nav: 'Milestones', title: 'parkrun Milestone Gifts for 25, 50, 100 or 250 Runs', h1: 'Gifts for a parkrun milestone',
    desc: 'Gifts for a 25th, 50th, 100th or 250th parkrun, made from the runner’s own results. Cards from {card}, mugs {mug}, t-shirts and posters. Free UK delivery.',
    lede: 'For a 25th, 50th, 100th, 250th or 500th parkrun. Every gift carries their own finish count and the runs that got them there, not just a number anyone could have.',
    items: [
      ['card', '#p/card', 'parkrun-milestone-card', 'A card', 'Their finish count, tour map or key stats on the front. Blank inside, with an envelope.'],
      ['mug', '#p/mug', 'parkrun-mug-number', 'A mug', 'The finish count on a race number, with their stats and map round the rest.'],
      ['tee-number', '#p/tee-number', 'parkrun-t-shirt-varsity', 'A varsity t-shirt', 'The milestone in big outlined numbers, with their name arched over it.'],
      ['poster', '#p/poster', 'parkrun-poster', 'A poster', 'Every finish up to the milestone, every time, and a map of where they ran.']],
    faq: [['When should I order?', 'The design counts the results published on the day we make it, usually within a day of your order. For a gift that says 100, order once the 100th result is up. To have something on the day itself, a <a href="parkrun-gift-voucher.html">gift voucher</a> works better.'], ['Does it have to be a round number?', 'No. It prints whatever their count is.'], ['What do you need from me?', SAME], ['When will it arrive?', WHEN], ['Are these official parkrun milestone items?', OFFICIAL]] },
  { file: '2026-parkruns.html', nav: '2026', title: 'Their 2026 in parkruns: T-Shirt, Mug or Poster', h1: 'Their 2026 in parkruns',
    desc: 'One year of parkruns on a t-shirt, mug or poster: every date and venue from 2026, made from the runner’s own results. From {mug}, free UK delivery.',
    lede: 'The year is finished, so put it on something. We take only their 2026 parkruns and build the gift from those: how many, where, and how fast.',
    items: [
      ['tee-map', '#p/tee-map/2026', '2026-parkruns-t-shirt', '2026 tour t-shirt', 'Every date and venue of their year, listed like tour dates.'],
      ['mug', '#p/mug/2026', '2026-parkruns-mug', '2026 mug', 'The year’s numbers, map and finish count, printed all the way round.'],
      ['poster', '#p/poster/2026', '2026-parkruns-poster', '2026 poster', 'An A3 print of the year: every week they ran and every finish time.']],
    faq: [['Is it only for people who ran every week?', 'No. It works for one parkrun or fifty-three.'], ['Can it cover their whole career instead?', 'Yes. Each gift’s page has a “Covers” choice: whole career, or just 2026. The challenge poster is always the whole career.'], ['What do you need from me?', SAME], ['When will it arrive?', WHEN], ['Is this made by parkrun?', OFFICIAL]] },
  { file: 'parkrun-gift-voucher.html', nav: 'Vouchers', title: 'parkrun Gift Voucher: £30 or £50, Emailed to You', h1: 'Gift voucher for a parkrunner',
    desc: 'A gift voucher for a parkrunner: £30 or £50 to spend on a mug, t-shirt or poster made from their own results. Emailed to print or forward, usually by the next morning.',
    lede: 'Good when you need something quickly, or don’t know their home parkrun. They choose the gift, and we make it from their own results.',
    product: 'voucher-30',
    items: [['voucher-30', '#p/voucher-30', 'parkrun-gift-voucher', '£30 or £50', 'Their name is printed on it with a one-use code. £30 covers a mug, a t-shirt or the A3 poster; £50 covers the A4 framed poster or the poster and mug set.']],
    faq: [['How does it reach me?', 'By email, usually by the next morning, as a printable A5 voucher. Print it or forward it. Nothing is posted.'], ['How long does it last?', '12 months. It’s spent in one order on anything in the shop.'], ['Can I get a refund?', 'Yes, within 14 days of buying it if it hasn’t been used. See the <a href="terms.html#vouchers">voucher terms</a>.'], ['Can it be spent in parkrun’s own shop?', 'No. It’s for Run Milestone Gifts only. We’re an unofficial fan project, not affiliated with or endorsed by parkrun.']] }
];

const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const plain = s => s.replace(/<[^>]+>/g, '');
const LOGO = '<svg width="30" height="30" viewBox="0 0 34 34" aria-hidden="true"><rect x="1" y="5" width="32" height="24" rx="5" fill="var(--hi)" stroke="var(--ink)" stroke-width="2"/><path d="M8 11v12M11.5 11v12M14 11v12M18.5 11v12M21 11v12M25.5 11v12" stroke="var(--on-hi)" stroke-width="1.6"/></svg>';
const CSS = `:root { --ground: #F1F4EE; --panel: #FFFFFF; --ink: #12211B; --ink-2: #4B5B53; --line: #D3D9D0; --hi: #DDF235; --on-hi: #12211B; --link: #0A6B49;
  --display: 'Barlow Condensed', 'Arial Narrow', 'Helvetica Neue', sans-serif; --body: 'Barlow', 'Helvetica Neue', Arial, sans-serif; color-scheme: light; }
@media (prefers-color-scheme: dark) { :root { --ground: #0E1713; --panel: #16221C; --ink: #EEF2EA; --ink-2: #A7B4AB; --line: #2B3A33; --link: #7FD9AE; color-scheme: dark; } }
* { box-sizing: border-box; }
body { margin: 0; background: var(--ground); color: var(--ink); font: 17px/1.5 var(--body); -webkit-text-size-adjust: 100%; }
.wrap { max-width: 1120px; margin: 0 auto; padding: 0 18px; }
.top { border-bottom: 1px solid var(--line); }
.bar { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 60px; }
.brand { display: flex; align-items: center; gap: 10px; text-decoration: none; color: var(--ink); font: 700 22px/1 var(--display); text-transform: uppercase; letter-spacing: .02em; }
a { color: var(--link); }
h1, h2, h3 { font-family: var(--display); line-height: 1.05; margin: 0 0 10px; }
h1, h2 { text-transform: uppercase; }
h1 { font-size: clamp(38px, 8vw, 60px); }
h2 { font-size: clamp(28px, 5vw, 38px); margin-top: 40px; }
h3 { font-size: 26px; }
p { margin: 0 0 10px; }
.intro { padding-top: 30px; padding-bottom: 24px; }
.lede { font-size: 19px; max-width: 38em; }
.sub { color: var(--ink-2); font-size: 15px; }
.btn { font: 600 18px/1 var(--body); color: var(--on-hi); background: var(--hi); border: 2px solid var(--ink); border-radius: 10px; padding: 12px 18px; text-decoration: none; display: inline-flex; align-items: center; min-height: 46px; }
.btn:focus-visible, a.item:focus-visible { outline: 3px solid var(--link); outline-offset: 2px; }
.grid { display: grid; gap: 14px; grid-template-columns: repeat(auto-fit, minmax(min(100%, 250px), 1fr)); }
.grid.one { max-width: 520px; }
a.item { background: var(--panel); border: 1px solid var(--line); border-radius: 14px; overflow: hidden; text-decoration: none; color: var(--ink); display: flex; flex-direction: column; }
a.item:hover { border-color: var(--ink); }
.item img { width: 100%; height: auto; display: block; }
.item div { padding: 14px 16px 16px; display: flex; flex-direction: column; flex: 1; }
.item p { color: var(--ink-2); font-size: 16px; }
.item .go { margin: auto 0 0; color: var(--ink); font-weight: 600; }
.steps { padding-left: 22px; max-width: 42em; }
.steps li { margin: 6px 0; }
.faq h3 { font: 600 18px/1.3 var(--body); margin: 20px 0 4px; }
.faq p { max-width: 42em; color: var(--ink-2); }
.more { display: flex; flex-wrap: wrap; gap: 8px; padding: 0; list-style: none; }
.more a { display: block; text-decoration: none; color: var(--ink); font-weight: 600; font-size: 15px; padding: 9px 14px; border-radius: 999px; border: 1px solid var(--line); background: var(--panel); }
footer { margin-top: 44px; padding-top: 16px; padding-bottom: 40px; border-top: 1px solid var(--line); font-size: 15px; color: var(--ink-2); }`;

/* Keeps "came from Google / an advert" attached when someone clicks through to the shop page. Stores nothing. */
const CARRY = `(function () {
  var q = new URLSearchParams(location.search), h = '';
  try { h = document.referrer ? new URL(document.referrer).hostname.replace(/^www\\./, '') : ''; } catch (e) {}
  if (!q.get('utm_source') && !/clid|rdt_cid/.test(location.search) && h && h !== location.hostname.replace(/^www\\./, '')) {
    var s = (h.match(/google|bing|duckduckgo|instagram|facebook|reddit|etsy|tiktok|strava/) || [h])[0];
    q.set('utm_source', s); q.set('utm_medium', /google|bing|duckduckgo/.test(s) ? 'search' : 'referral');
  }
  if (!q.get('utm_source') && !q.toString()) return;
  if (!q.get('utm_campaign')) q.set('utm_campaign', 'PAGE');
  document.querySelectorAll('a[href^="./#p/"], a[href="./#gifts"]').forEach(function (a) { a.href = './?' + q + a.hash; });
})();`;

function build(P, pages) {
  const gbp = id => { const p = P[id]; if (!p) throw new Error('No product ' + id); return '£' + (p.price / 100).toFixed(2).replace(/\.00$/, ''); };
  const fill = s => s.replace(/\{([a-z0-9-]+)\}/g, (_, id) => gbp(id));
  for (const pg of pages) {
    const url = SITE + pg.file, img = f => SITE + 'img/' + f + '.jpg';
    const graph = [{ '@type': 'BreadcrumbList', itemListElement: [{ '@type': 'ListItem', position: 1, name: 'Run Milestone Gifts', item: SITE }, { '@type': 'ListItem', position: 2, name: pg.h1, item: url }] }];
    if (pg.product) {
      const offer = { '@type': 'Offer', price: (P[pg.product].price / 100).toFixed(2), priceCurrency: 'GBP', availability: 'https://schema.org/InStock', itemCondition: 'https://schema.org/NewCondition', url,
        hasMerchantReturnPolicy: { '@type': 'MerchantReturnPolicy', applicableCountry: 'GB', returnPolicyCategory: 'https://schema.org/MerchantReturnNotPermitted', merchantReturnLink: SITE + 'terms.html' } };
      if (P[pg.product].kind !== 'voucher') offer.shippingDetails = { '@type': 'OfferShippingDetails', shippingRate: { '@type': 'MonetaryAmount', value: '0', currency: 'GBP' }, shippingDestination: { '@type': 'DefinedRegion', addressCountry: 'GB' },
        deliveryTime: { '@type': 'ShippingDeliveryTime', handlingTime: { '@type': 'QuantitativeValue', minValue: 1, maxValue: 3, unitCode: 'DAY' }, transitTime: { '@type': 'QuantitativeValue', minValue: 2, maxValue: 5, unitCode: 'DAY' } } };
      else delete offer.hasMerchantReturnPolicy; // vouchers can be refunded within 14 days
      graph.push({ '@type': 'Product', name: pg.h1, sku: pg.product, description: fill(pg.desc), image: pg.items.filter(i => P[i[0]].kind === P[pg.product].kind && P[i[0]].price === P[pg.product].price).map(i => img(i[2])), brand: { '@type': 'Brand', name: 'Run Milestone Gifts' }, offers: offer });
    }
    const first = pg.items[0];
    fs.writeFileSync(path.join(ROOT, pg.file), `<!DOCTYPE html>
<!-- Made by tools/build_pages.js. Change the words there, not here. -->
<html lang="en-GB">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(pg.title)}</title>
<meta name="description" content="${esc(fill(pg.desc))}">
<link rel="canonical" href="${url}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Run Milestone Gifts">
<meta property="og:title" content="${esc(pg.title)}">
<meta property="og:description" content="${esc(fill(pg.desc))}">
<meta property="og:url" content="${url}">
<meta property="og:image" content="${img(first[2])}">
<meta name="twitter:card" content="summary_large_image">
<link href="https://fonts.googleapis.com/css2?family=Barlow+Condensed:wght@600;700;800&family=Barlow:wght@400;500;600&display=swap" rel="stylesheet">
<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@graph': graph }).replace(/</g, '\\u003c')}</script>
<style>
${CSS}
</style>
</head>
<body>
<header class="top"><div class="wrap bar"><a class="brand" href="./">${LOGO}<span>Run Milestone Gifts</span></a><a href="./#gifts">All gifts</a></div></header>
<main>
  <section class="wrap intro">
    <h1>${esc(pg.h1)}</h1>
    <p class="lede">${fill(pg.lede)}</p>
    <p><a class="btn" href="./${first[1]}">${pg.product && P[pg.product].kind !== 'voucher' ? 'Choose yours, ' + gbp(pg.product) : pg.product ? 'Choose a voucher' : 'Start with the ' + esc(first[3].replace(/^An? /, ''))}</a></p>
    <p class="sub">${pg.product && P[pg.product].kind === 'voucher' ? 'Emailed to you. Nothing is posted.' : 'Made to order in the UK. Free UK delivery.'}</p>
  </section>
  <section class="wrap">
    <div class="grid${pg.items.length === 1 ? ' one' : ''}">
${pg.items.map((i, n) => `      <a class="item" href="./${i[1]}"><img src="img/${i[2]}.jpg" width="800" height="800" alt="${esc(i[3] + ': example ' + P[i[0]].name.toLowerCase() + (P[i[0]].kind === 'voucher' ? '' : ' made from a made-up runner’s parkrun results'))}"${n ? ' loading="lazy"' : ''}><div><h3>${esc(i[3])}</h3><p>${fill(i[4])}</p><p class="go">${P[i[0]].fromPrice ? 'From ' : ''}${gbp(i[0])} →</p></div></a>`).join('\n')}
    </div>
    <p class="sub" style="margin-top:12px">${pg.product && P[pg.product].kind === 'voucher' ? 'Example voucher. Yours has their name and a real code.' : 'Pictures show a made-up runner. Yours is built from the real results.'}</p>
  </section>
  <section class="wrap faq">
    <h2>Questions</h2>
${pg.faq.map(f => `    <h3>${esc(f[0])}</h3>\n    <p>${fill(f[1])}</p>`).join('\n')}
  </section>
  <section class="wrap">
    <h2>More gifts for parkrunners</h2>
    <ul class="more">
${pages.filter(o => o !== pg).map(o => `      <li><a href="${o.file}">${esc(o.h1)}</a></li>`).join('\n')}
      <li><a href="./#gifts">Everything in the shop</a></li>
    </ul>
  </section>
</main>
<footer class="wrap">
  <p><strong>Run Milestone Gifts</strong> is an unofficial fan project, not affiliated with or endorsed by parkrun.</p>
  <p><a href="terms.html">Terms, returns and privacy</a> · <a href="mailto:kyle.rundstrom@gmail.com">kyle.rundstrom@gmail.com</a></p>
</footer>
<script>${CARRY.replace('PAGE', pg.file.replace('.html', ''))}</script>
<!-- Cloudflare Web Analytics --><script type="module" src="https://static.cloudflareinsights.com/beacon.min.js" data-cf-beacon='{"token": "fcc89a5ea78d45009370f6b307a01034"}'></script>
</body>
</html>
`);
  }
  const today = new Date().toISOString().slice(0, 10);
  fs.writeFileSync(path.join(ROOT, 'sitemap.xml'), '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    ['', ...pages.map(p => p.file), 'terms.html'].map(f => `  <url><loc>${SITE}${f}</loc><lastmod>${today}</lastmod></url>`).join('\n') + '\n</urlset>\n');
}

(async () => {
  const types = { '.html': 'text/html', '.json': 'application/json', '.jpg': 'image/jpeg', '.png': 'image/png' };
  const srv = http.createServer((q, r) => { const f = path.join(ROOT, path.normalize(decodeURIComponent(q.url.split('?')[0])).replace(/^[\\/]+/, '') || 'index.html');
    fs.readFile(f, (e, d) => { r.writeHead(e ? 404 : 200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); r.end(e ? '' : d); }); });
  await new Promise(ok => srv.listen(0, '127.0.0.1', ok));
  const browser = await chromium.launch();
  try {
    const page = await (await browser.newContext({ ignoreHTTPSErrors: false })).newPage();
    await page.addInitScript(() => { try { localStorage.setItem('rmg-notrack', '1'); } catch (e) {} }); // don't count this as a visit
    await page.goto('http://127.0.0.1:' + srv.address().port + '/', { waitUntil: 'load' });
    await page.waitForFunction(() => typeof state !== 'undefined' && state.geo, null, { timeout: 20000 });
    const fonts = await page.evaluate(async () => { const f = ['800 100px', '700 100px', '600 100px'].map(x => x + ' "Barlow Condensed"').concat(['500 40px "Barlow"', '600 40px "Barlow"']); const r = await Promise.all(f.map(x => document.fonts.load(x))); return r.every(x => x.length); });
    if (!fonts) throw new Error('The Barlow fonts did not load, so the pictures would be drawn in the wrong type.');
    const P = await page.evaluate(() => Object.fromEntries(PRODUCTS.map(p => [p.id, { name: p.name, price: p.price, kind: p.kind || p.id, fromPrice: !!p.fromPrice }])));
    if (!process.argv.includes('--no-images')) {
      fs.mkdirSync(path.join(ROOT, 'img'), { recursive: true });
      for (const [name, a] of Object.entries(PICS)) {
        const data = await page.evaluate(([id, skin, view, year]) => {
          const c = document.createElement('canvas'); drawProduct(c, byId(id), skin, view, year);
          const o = document.createElement('canvas'); o.width = o.height = 800; const g = o.getContext('2d');
          g.fillStyle = tileBack(skin); g.fillRect(0, 0, 800, 800); const s = Math.min(800 / c.width, 800 / c.height);
          g.imageSmoothingQuality = 'high'; g.drawImage(c, (800 - c.width * s) / 2, (800 - c.height * s) / 2, c.width * s, c.height * s);
          return o.toDataURL('image/jpeg', 0.86);
        }, a);
        fs.writeFileSync(path.join(ROOT, 'img', name + '.jpg'), Buffer.from(data.split(',')[1], 'base64'));
      }
    }
    build(P, PAGES);
    for (const pg of PAGES) if (plain(pg.title).length > 60) console.warn('Long title (' + pg.title.length + '): ' + pg.title);
    console.log('Built ' + PAGES.length + ' pages.');
  } finally { await browser.close(); srv.close(); }
})().catch(e => { console.error(e.message); process.exit(1); });
