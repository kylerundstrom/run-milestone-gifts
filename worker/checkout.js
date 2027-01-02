/* Run Milestone Gifts checkout service (Cloudflare Worker).
   The shop posts its basket here; this creates a Stripe Checkout Session and returns its address.
   Secret needed: STRIPE_KEY = a Stripe restricted key with Checkout Sessions: Write and Promotion Codes: Read.
   Prices are fixed here, never taken from the browser.

   Funnel counts (optional). With a D1 database bound as DB, the Worker also keeps anonymous step counts for the
   funnel page (funnel.html): POST /e logs a step, GET /funnel returns the totals to whoever has the secret FUNNEL_KEY.
   No cookies, no IP addresses, no names: a visit is a random id that lives only in the open page. Without DB the shop
   works exactly as before and /e does nothing. */

const PRICES = {                       // product id on the site -> Stripe price
  poster: 'price_1UhZcjFGaO8lBEMrZfFeekFW',
  mug: 'price_1UhZdUFGaO8lBEMrssJrXSXA',
  both: 'price_1UhZeEFGaO8lBEMriEJIsAIy',
  framed: 'price_1UhZeyFGaO8lBEMr2xPFOXge',
  'framed-a4': 'price_1Uha69FGaO8lBEMrc93VO2LU',
  'tee-stats': 'price_1UhZfyFGaO8lBEMrtMSPU8Dh', 'tee-map': 'price_1UhZfyFGaO8lBEMrtMSPU8Dh', 'tee-number': 'price_1UhZfyFGaO8lBEMrtMSPU8Dh',
  'tote-stats': 'price_1UhZgpFGaO8lBEMrs5n8TT9X', 'tote-map': 'price_1UhZgpFGaO8lBEMrs5n8TT9X', 'tote-number': 'price_1UhZgpFGaO8lBEMrs5n8TT9X',
  coaster: 'price_1UhZhfFGaO8lBEMrHbUHpxM0',
  card: 'price_1UhZiSFGaO8lBEMrQQ5OW8M3',
  'voucher-30': 'price_1Uhd0CFGaO8lBEMrmCDOdsYA',
  'voucher-50': 'price_1Uhd0xFGaO8lBEMrXYOalGOs',
  challenge: 'price_1Uhd9RFGaO8lBEMrl8rmedpM'
};
const SITE = 'https://runmilestonegifts.co.uk';
const ORIGINS = [SITE, 'https://www.runmilestonegifts.co.uk', 'https://kylerundstrom.github.io'];
// route_runner_product[-design][-size]_colour_year_Name
const REF = /^(id|me)_[A-Za-z0-9-]{1,60}_[a-z]+(-[A-Za-z0-9]+){0,2}_(light|dark)_(all|\d{4})_[A-Za-z0-9-]{0,60}$/;

const STEPS = ['visit', 'product', 'add', 'checkout_click', 'checkout', 'paid', 'paid_item'];
const tidy = (v, n) => String(v == null ? '' : v).toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, n || 40);
const cleanVid = v => (/^[a-z0-9]{6,24}$/.test(String(v || '')) ? String(v) : '');
const cleanName = v => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);

let tableReady = false;
async function table(env) {
  if (tableReady) return;
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS events (uniq TEXT PRIMARY KEY, ts INTEGER NOT NULL, day TEXT NOT NULL, vid TEXT, step TEXT NOT NULL, src TEXT, medium TEXT, campaign TEXT, product TEXT, value INTEGER, device TEXT, country TEXT)').run();
  tableReady = true;
}
const isBot = req => /bot|crawl|spider|headless|lighthouse|preview|monitor|curl|python/i.test(req.headers.get('User-Agent') || '');

async function log(env, req, e) {
  if (!env.DB || !STEPS.includes(e.step)) return false;
  await table(env);
  const ua = (req && req.headers.get('User-Agent')) || '';
  const when = new Date(e.ts || Date.now()), vid = cleanVid(e.vid), product = tidy(e.product, 30);
  // One row per visit, step and product: looking at the same mug five times counts once.
  const uniq = e.uniq || [vid || crypto.randomUUID(), e.step, product].join('|');
  await env.DB.prepare('INSERT OR IGNORE INTO events (uniq, ts, day, vid, step, src, medium, campaign, product, value, device, country) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
    .bind(uniq, when.getTime(), when.toISOString().slice(0, 10), vid, e.step, tidy(e.src) || 'direct', tidy(e.medium), tidy(e.campaign), product,
      e.value != null && Number.isFinite(+e.value) ? Math.round(+e.value) : null,
      !req ? '' : /mobi|iphone|android/i.test(ua) ? 'phone' : 'computer', (req && req.cf && req.cf.country) || '').run();
  return true;
}

// Record a paid Stripe Checkout session: one 'paid' row, plus a 'paid_item' row per gift so products can be compared.
async function logPaid(env, req, s) {
  if (!s || s.payment_status !== 'paid') return;
  const m = s.metadata || {}, base = { vid: m.vid, src: m.src, medium: m.medium, campaign: m.campaign, ts: s.created ? s.created * 1000 : undefined };
  await log(env, req, Object.assign({ step: 'paid', uniq: 'paid|' + s.id, value: s.amount_total }, base));
  const refs = [];
  for (let i = 1; i <= (+m.items || 0); i++) refs.push(m['item_' + i]);
  if (!refs.length && s.client_reference_id) refs.push(s.client_reference_id);   // an order through a payment link
  for (let i = 0; i < refs.length; i++) {
    const prod = String(refs[i] || '').split('_')[2] || '';
    await log(env, req, Object.assign({ step: 'paid_item', uniq: 'paid_item|' + s.id + '|' + (i + 1), product: prod.replace(/^(tee|tote)-(stats|map|number).*$/, '$1-$2').replace(/^(coaster|card)-.*$/, '$1') }, base));
  }
}

// A step from the shop page. 'paid' comes from the thanks page with Stripe's session id, and is checked with Stripe.
async function event(req, env, cors) {
  const done = new Response(null, { status: 204, headers: cors });
  if (!env.DB || isBot(req)) return done;
  let b;
  try { b = JSON.parse(await req.text()); } catch (e) { return done; }
  try {
    if (b.step === 'paid' && /^cs_[A-Za-z0-9_]{10,200}$/.test(String(b.session || '')) && env.STRIPE_KEY) {
      await logPaid(env, req, await stripe(env, 'GET', 'checkout/sessions/' + b.session));
    } else if (['visit', 'product', 'add', 'checkout_click'].includes(b.step) && cleanVid(b.vid)) {
      await log(env, req, { step: b.step, vid: b.vid, src: b.src, medium: b.medium, campaign: b.campaign, product: b.product });
    }
  } catch (e) { /* counting never gets in a buyer's way */ }
  return done;
}

// Totals for the funnel page. Needs the secret FUNNEL_KEY, sent as "Authorization: Bearer <key>".
async function funnel(req, env, cors) {
  const key = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  if (!env.FUNNEL_KEY || key !== env.FUNNEL_KEY) return reply({ error: 'Wrong key' }, 401, cors);
  if (!env.DB) return reply({ ready: false, error: 'No database is bound to the checkout service yet (binding name DB).' }, 200, cors);
  await table(env);
  const days = Math.min(366, Math.max(1, +new URL(req.url).searchParams.get('days') || 30));
  const from = new Date(Date.now() - (days - 1) * 864e5).toISOString().slice(0, 10);
  // Orders are taken from Stripe itself, so one still counts if the buyer never reached the thanks page.
  let stripeNote = '';
  try {
    let after = '';
    for (let page = 0; page < 5; page++) {
      const r = await stripe(env, 'GET', 'checkout/sessions?limit=100&status=complete&created[gte]=' + Math.floor(Date.parse(from) / 1000) + (after ? '&starting_after=' + after : ''));
      for (const s of r.data || []) await logPaid(env, null, s);
      if (!r.has_more || !r.data.length) break;
      after = r.data[r.data.length - 1].id;
    }
  } catch (e) { stripeNote = 'Could not read orders from Stripe (' + e.message + '); orders shown are the ones that reached the thanks page.'; }
  const q = sql => env.DB.prepare(sql).bind(from).all().then(r => r.results);
  const who = "COUNT(DISTINCT CASE WHEN vid = '' THEN uniq ELSE vid END)";
  const [bySource, byDevice, byProduct, byDay] = await Promise.all([
    q(`SELECT src, medium, campaign, step, ${who} n, SUM(value) value FROM events WHERE day >= ? GROUP BY src, medium, campaign, step`),
    q(`SELECT device, step, ${who} n FROM events WHERE day >= ? AND device != '' GROUP BY device, step`),
    q("SELECT product, step, COUNT(*) n FROM events WHERE day >= ? AND product != '' GROUP BY product, step"),
    q(`SELECT day, step, ${who} n, SUM(value) value FROM events WHERE day >= ? GROUP BY day, step`)
  ]);
  return reply({ ready: true, days, from, stripeNote, bySource, byDevice, byProduct, byDay }, 200, cors);
}

const reply = (body, status, cors) => new Response(JSON.stringify(body), { status, headers: Object.assign({ 'Content-Type': 'application/json' }, cors) });

async function stripe(env, method, path, form) {
  const r = await fetch('https://api.stripe.com/v1/' + path, {
    method,
    headers: { Authorization: 'Bearer ' + env.STRIPE_KEY, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form ? form.toString() : undefined
  });
  const d = await r.json();
  if (!r.ok) throw new Error((d.error && d.error.message) || 'Stripe error ' + r.status);
  return d;
}

export default {
  async fetch(req, env) {
    const origin = req.headers.get('Origin') || '';
    const cors = { 'Access-Control-Allow-Origin': ORIGINS.includes(origin) ? origin : SITE, 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, Authorization', Vary: 'Origin' };
    const path = new URL(req.url).pathname.replace(/\/+$/, '');
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (path === '/e') return req.method === 'POST' ? event(req, env, cors) : reply({ error: 'POST only' }, 405, cors);
    if (path === '/funnel') return req.method === 'GET' ? funnel(req, env, cors) : reply({ error: 'GET only' }, 405, cors);
    if (req.method === 'GET') return reply({ ok: true, ready: !!env.STRIPE_KEY, counting: !!env.DB }, 200, cors);
    if (req.method !== 'POST') return reply({ error: 'POST only' }, 405, cors);
    if (!env.STRIPE_KEY) return reply({ error: 'Checkout is not switched on yet' }, 503, cors);

    let body;
    try { body = await req.json(); } catch (e) { return reply({ error: 'Bad request' }, 400, cors); }
    const items = Array.isArray(body.items) ? body.items : [];
    if (!items.length || items.length > 10) return reply({ error: 'A basket can hold 1 to 10 gifts' }, 400, cors);

    const f = new URLSearchParams();
    f.set('mode', 'payment');
    f.set('success_url', SITE + '/thanks.html?session={CHECKOUT_SESSION_ID}');
    f.set('cancel_url', SITE + '/#basket');
    f.set('billing_address_collection', 'required');
    const vouchers = items.filter(it => /^voucher-/.test(String((it || {}).product))).length;
    if (vouchers < items.length) f.set('shipping_address_collection[allowed_countries][0]', 'GB');
    f.set('locale', 'en-GB');
    f.set('custom_text[submit][message]', 'We build each design within a day and email you a picture of it.');
    // No Link (Stripe's saved-card account): the first buyer said the email box kept switching to it. Cards, Apple Pay and Google Pay stay.
    f.set('wallet_options[link][display]', 'never');
    // An optional question, because most visitors arrive with no trace of where they came from. Answers show on the payment in Stripe.
    f.set('custom_fields[0][key]', 'foundus');
    f.set('custom_fields[0][label][type]', 'custom');
    f.set('custom_fields[0][label][custom]', 'How did you find us?');
    f.set('custom_fields[0][type]', 'dropdown');
    f.set('custom_fields[0][optional]', 'true');
    [['Google or another search', 'search'], ['ChatGPT or another AI', 'ai'], ['Facebook', 'facebook'], ['Instagram', 'instagram'], ['Reddit', 'reddit'], ['A friend, or at parkrun', 'friend'], ['Somewhere else', 'other']]
      .forEach(([label, value], i) => { f.set(`custom_fields[0][dropdown][options][${i}][label]`, label); f.set(`custom_fields[0][dropdown][options][${i}][value]`, value); });
    for (let i = 0; i < items.length; i++) {
      const it = items[i] || {}, price = PRICES[it.product], ref = String(it.ref || '');
      if (!price) return reply({ error: 'That gift isn’t on sale yet: ' + it.product }, 400, cors);
      if (!REF.test(ref) || (ref.split('_')[2] + '-').indexOf(it.product + '-') !== 0) return reply({ error: 'Something’s wrong with gift ' + (i + 1) }, 400, cors);
      f.set(`line_items[${i}][price]`, price);
      f.set(`line_items[${i}][quantity]`, '1');
      f.set(`metadata[item_${i + 1}]`, ref);
      f.set(`payment_intent_data[metadata][item_${i + 1}]`, ref);
      // The name exactly as typed (the reference only keeps letters and digits), so the print can keep O'Brien and Zoë.
      const typed = cleanName(it.name);
      if (typed) { f.set(`metadata[name_${i + 1}]`, typed); f.set(`payment_intent_data[metadata][name_${i + 1}]`, typed); }
    }
    // Where the visitor came from (utm tags or the referring site), and the page visit's random id for the funnel counts.
    const track = { src: tidy(body.src), medium: tidy(body.medium), campaign: tidy(body.campaign), vid: cleanVid(body.vid) };
    for (const k in track) if (track[k]) { f.set(`metadata[${k}]`, track[k]); f.set(`payment_intent_data[metadata][${k}]`, track[k]); }
    f.set('metadata[items]', String(items.length));
    f.set('payment_intent_data[metadata][items]', String(items.length));
    f.set('client_reference_id', items.length === 1 ? items[0].ref : 'basket-' + items.length + '-gifts');

    const code = String(body.code || '').toUpperCase();
    let discounted = false;
    if (!vouchers && /^[A-Z0-9_-]{3,30}$/.test(code)) {
      try {
        const pc = await stripe(env, 'GET', 'promotion_codes?active=true&limit=1&code=' + encodeURIComponent(code));
        if (pc.data && pc.data[0]) { f.set('discounts[0][promotion_code]', pc.data[0].id); discounted = true; }
      } catch (e) { /* fall back to letting them type it */ }
    }
    if (!discounted && !vouchers) f.set('allow_promotion_codes', 'true');

    try {
      const s = await stripe(env, 'POST', 'checkout/sessions', f);
      try { if (!isBot(req)) await log(env, req, { step: 'checkout', uniq: 'checkout|' + s.id, vid: track.vid, src: track.src, medium: track.medium, campaign: track.campaign, value: s.amount_total }); } catch (e) { /* counting never blocks a sale */ }
      return reply({ url: s.url }, 200, cors);
    } catch (e) {
      return reply({ error: e.message }, 502, cors);
    }
  }
};
