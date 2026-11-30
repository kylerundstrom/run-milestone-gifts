/* Run Milestone Gifts checkout service (Cloudflare Worker).
   The shop posts its basket here; this creates a Stripe Checkout Session and returns its address.
   Secret needed: STRIPE_KEY = a Stripe restricted key with Checkout Sessions: Write and Promotion Codes: Read.
   Prices are fixed here, never taken from the browser. */

const PRICES = {                       // product id on the site -> Stripe price
  poster: 'price_1UhICyFGaO8lBEMrkPvKkRIu',   // Personalised A3 poster, £29
  mug: 'price_1UhIFNFGaO8lBEMrEszGa9Do',      // Personalised 11oz mug, £17
  both: 'price_1UhIH4FGaO8lBEMrNrPRn22b',     // Personalised A3 poster and mug set, £42
  framed: 'price_1UhZRaFGaO8lBEMrFYvr77n1',   // Personalised framed A3 poster, £65
  'tee-stats': 'price_1UhZSeFGaO8lBEMr87WQo8gA', 'tee-map': 'price_1UhZSeFGaO8lBEMr87WQo8gA', 'tee-number': 'price_1UhZSeFGaO8lBEMr87WQo8gA',   // t-shirt, £26
  'tote-stats': 'price_1UhZTWFGaO8lBEMrHPHS5Fdx', 'tote-map': 'price_1UhZTWFGaO8lBEMrHPHS5Fdx', 'tote-number': 'price_1UhZTWFGaO8lBEMrHPHS5Fdx', // tote bag, £24
  coaster: 'price_1UhZUIFGaO8lBEMrge9yOngB',  // Personalised coaster, £13
  card: 'price_1UhZ0gFGaO8lBEMrti5Yi90t'      // Personalised greetings card, £5.95
};
const SITE = 'https://runmilestonegifts.co.uk';
const ORIGINS = [SITE, 'https://www.runmilestonegifts.co.uk', 'https://kylerundstrom.github.io'];
// route_runner_product[-design][-size]_colour_year_Name
const REF = /^(id|me)_[A-Za-z0-9-]{1,60}_[a-z]+(-[A-Za-z0-9]+){0,2}_(light|dark)_(all|\d{4})_[A-Za-z0-9-]{0,60}$/;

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
    const cors = { 'Access-Control-Allow-Origin': ORIGINS.includes(origin) ? origin : SITE, 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', Vary: 'Origin' };
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (req.method === 'GET') return reply({ ok: true, ready: !!env.STRIPE_KEY }, 200, cors);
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
    f.set('shipping_address_collection[allowed_countries][0]', 'GB');
    f.set('locale', 'en-GB');
    f.set('custom_text[submit][message]', 'We email you each design to check before it’s printed.');
    for (let i = 0; i < items.length; i++) {
      const it = items[i] || {}, price = PRICES[it.product], ref = String(it.ref || '');
      if (!price) return reply({ error: 'That gift isn’t on sale yet: ' + it.product }, 400, cors);
      if (!REF.test(ref) || (ref.split('_')[2] + '-').indexOf(it.product + '-') !== 0) return reply({ error: 'Something’s wrong with gift ' + (i + 1) }, 400, cors);
      f.set(`line_items[${i}][price]`, price);
      f.set(`line_items[${i}][quantity]`, '1');
      f.set(`metadata[item_${i + 1}]`, ref);
      f.set(`payment_intent_data[metadata][item_${i + 1}]`, ref);
    }
    f.set('metadata[items]', String(items.length));
    f.set('payment_intent_data[metadata][items]', String(items.length));
    f.set('client_reference_id', items.length === 1 ? items[0].ref : 'basket-' + items.length + '-gifts');

    const code = String(body.code || '').toUpperCase();
    let discounted = false;
    if (/^[A-Z0-9_-]{3,30}$/.test(code)) {
      try {
        const pc = await stripe(env, 'GET', 'promotion_codes?active=true&limit=1&code=' + encodeURIComponent(code));
        if (pc.data && pc.data[0]) { f.set('discounts[0][promotion_code]', pc.data[0].id); discounted = true; }
      } catch (e) { /* fall back to letting them type it */ }
    }
    if (!discounted) f.set('allow_promotion_codes', 'true');

    try {
      const s = await stripe(env, 'POST', 'checkout/sessions', f);
      return reply({ url: s.url }, 200, cors);
    } catch (e) {
      return reply({ error: e.message }, 502, cors);
    }
  }
};
