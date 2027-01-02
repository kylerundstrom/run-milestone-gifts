/* Run Milestone Gifts checkout service (Cloudflare Worker).
   The shop posts its basket here; this creates a Stripe Checkout Session and returns its address.
   Secret needed: STRIPE_KEY = a Stripe restricted key with Checkout Sessions, Coupons and Promotion Codes: Write, and
   PaymentIntents and Charges: Read (the last two only show refunds).
   Prices are fixed here, never taken from the browser.

   Funnel counts (optional). With a D1 database bound as DB, the Worker also keeps anonymous step counts for the
   funnel page (funnel.html): POST /e logs a step, GET /funnel returns the totals to whoever has the secret FUNNEL_KEY (or OWNER_KEY, if there's no FUNNEL_KEY).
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

// The product part of a reference, spelled exactly as the shop spells it, and the product on sale it belongs to.
const GIFT = /^(poster|challenge|mug|both|framed|framed-a4|tee-(stats|map|number)-(S|M|L|XL|XXL)|(tote|coaster|card)-(stats|map|number)|voucher-(30|50))$/;
const productOf = code => (GIFT.test(code) ? code.replace(/^(tee-[a-z]+)-.*$/, '$1').replace(/^(coaster|card)-.*$/, '$1') : '');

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
  if (!s || (s.payment_status !== 'paid' && s.payment_status !== 'no_payment_required')) return;   // the second: a voucher covered it all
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
  const want = env.FUNNEL_KEY || env.OWNER_KEY;
  if (!want || key !== want) return reply({ error: 'Wrong key' }, 401, cors);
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

async function stripe(env, method, path, form, headers) {
  const r = await fetch('https://api.stripe.com/v1/' + path, {
    method,
    headers: Object.assign({ Authorization: 'Bearer ' + env.STRIPE_KEY, 'Content-Type': 'application/x-www-form-urlencoded' }, headers),
    body: form ? form.toString() : undefined
  });
  const d = await r.json();
  if (!r.ok) throw Object.assign(new Error((d.error && d.error.message) || 'Stripe error ' + r.status), { status: r.status, stripe: true });
  return d;
}

/* ---------- Gift vouchers ----------
   GET /voucher?session=<Stripe Checkout session> returns the codes for the vouchers in a paid order, making them the first
   time it's asked. The thanks page calls it, so the buyer sees the voucher straight away; the nightly run calls it too, which
   covers a buyer who closed the page.
   It's off until the variable VOUCHERS_FROM holds a time such as 2027-01-05T12:00:00Z. Orders from before then never get a
   code here, because those codes were made by hand.
   Each voucher has one row in the database for good, written before anything is made in Stripe. Asking twice (or twice at
   once) gives the same code, and a code that was used, switched off or deleted in Stripe is never replaced. */
const STRIPE_CODES = '2025-09-30.clover';   // the API version whose promotion codes take promotion[coupon]
const SESSION = /^cs_[A-Za-z0-9_]{10,200}$/;
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
const sha = async s => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
const settled = s => !!s && s.status === 'complete' && (s.payment_status === 'paid' || s.payment_status === 'no_payment_required');

function newCode() {
  const abc = '23456789ABCDEFGHJKMNPQRSTUVWXYZ', out = [];   // 31 letters and digits that can't be mistaken for each other
  while (out.length < 8) for (const b of crypto.getRandomValues(new Uint8Array(16))) if (b < 248 && out.length < 8) out.push(abc[b % 31]);
  return 'RMG-' + out.slice(0, 4).join('') + '-' + out.slice(4).join('');
}

// The gifts in a session. Only our own metadata is trusted for vouchers: on a payment link, client_reference_id is whatever
// the visitor put in the address, so a mug's price could otherwise claim a £50 voucher.
function giftsOf(s) {
  const m = s.metadata || {}, out = [], n = Math.min(10, +m.items || 0);
  for (let i = 1; i <= n; i++) if (m['item_' + i]) out.push({ n: i, ref: m['item_' + i], name: m['name_' + i] || '', link: false });
  if (!n && s.client_reference_id) out.push({ n: 1, ref: s.client_reference_id, name: '', link: true });
  for (const g of out) {
    g.parts = String(g.ref).split('_');
    g.code = g.parts[2] || '';
    const v = /^voucher-(30|50)$/.exec(g.code);
    g.amount = v && !g.link ? +v[1] : 0;
    g.voucher = /^voucher-/.test(g.code);
    if (!g.name) g.name = g.parts.slice(5).join(' ').replace(/-/g, ' ').trim();
  }
  return out;
}

const vouchersFrom = env => Date.parse(env.VOUCHERS_FROM || '') || 0;
const vouchersOn = env => !!(env.STRIPE_KEY && env.DB && vouchersFrom(env));
let voucherTable = false;
async function vouchersDb(env) {
  if (voucherTable) return;
  // made: Stripe has had this code. off: switched off after a refund. released: Kyle said to issue it despite a hold.
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS vouchers (session TEXT, item INTEGER, code TEXT NOT NULL, made INTEGER DEFAULT 0, off INTEGER DEFAULT 0, released INTEGER DEFAULT 0, created INTEGER, PRIMARY KEY (session, item))').run();
  voucherTable = true;
}
async function voucherRow(env, s, g) {
  await env.DB.prepare('INSERT OR IGNORE INTO vouchers (session, item, code, created) VALUES (?, ?, ?, ?)').bind(s.id, g.n, newCode(), Date.now()).run();
  return env.DB.prepare('SELECT * FROM vouchers WHERE session = ? AND item = ?').bind(s.id, g.n).first();
}
const findCode = async (env, code) => ((await stripe(env, 'GET', 'promotion_codes?limit=1&code=' + encodeURIComponent(code))).data || [])[0];

async function makeVoucher(env, s, g) {
  const row = await voucherRow(env, s, g), id = 'rmg-voucher-' + (await sha(s.id + '|' + g.n)).slice(0, 24);
  const d = new Date(s.created * 1000), until = Math.floor(Date.UTC(d.getUTCFullYear() + 1, d.getUTCMonth(), d.getUTCDate(), 23, 59, 59) / 1000), pay = merchantRef(s);
  let p = await findCode(env, row.code);
  if (!p && !row.made) {
    const f = new URLSearchParams({ id, name: 'Gift voucher £' + g.amount, amount_off: String(g.amount * 100), currency: 'gbp', duration: 'once', max_redemptions: '1', redeem_by: String(until),
      'metadata[payment]': pay, 'metadata[gift]': String(g.n) });
    // If two requests race, Stripe refuses the second coupon and the second code, and both end up with the same pair.
    try { await stripe(env, 'POST', 'coupons', f); } catch (e) { await stripe(env, 'GET', 'coupons/' + id).catch(() => { throw e; }); }
    const f2 = new URLSearchParams({ 'promotion[type]': 'coupon', 'promotion[coupon]': id, code: row.code, max_redemptions: '1', expires_at: String(until), 'metadata[payment]': pay });
    try { p = await stripe(env, 'POST', 'promotion_codes', f2, { 'Stripe-Version': STRIPE_CODES, 'Idempotency-Key': id + '-code' }); } catch (e) { p = await findCode(env, row.code); if (!p) throw e; }
  }
  if (!row.made) await env.DB.prepare('UPDATE vouchers SET made = 1 WHERE session = ? AND item = ?').bind(s.id, g.n).run();
  return { gift: g.n, amount: g.amount, name: g.name, code: row.code, used: !!(p && p.times_redeemed), active: !!(p && p.active),
    expires: new Date(until * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }) };
}

// After a full refund, stop the codes for that order from working.
async function stopVouchers(env, id) {
  const rows = (await env.DB.prepare('SELECT * FROM vouchers WHERE session = ? AND off = 0').bind(id).all()).results;
  for (const r of rows) {
    const p = await findCode(env, r.code);
    if (p && p.active) await stripe(env, 'POST', 'promotion_codes/' + p.id, new URLSearchParams({ active: 'false' }));
    await env.DB.prepare('UPDATE vouchers SET off = 1, made = 1 WHERE session = ? AND item = ?').bind(id, r.item).run();
  }
}
// Anything but a clean payment waits for Kyle, who can issue the voucher from orders.html.
async function voucherHeld(env, s) {
  if (refundOf(s) === 'none') return false;
  return !(await env.DB.prepare('SELECT 1 FROM vouchers WHERE session = ? AND released = 1').bind(s.id).first());
}

// The session with its payment, so a refund shows. If the Stripe key may not read payments, refunds come back unknown.
async function readSession(env, id) {
  try { return await stripe(env, 'GET', 'checkout/sessions/' + id + '?expand[]=payment_intent.latest_charge'); } catch (e) {
    if (e.status !== 403 && e.status !== 401) throw e;
    return stripe(env, 'GET', 'checkout/sessions/' + id);
  }
}
function refundOf(s) {
  const pi = s.payment_intent;
  if (!pi) return 'none';                                          // a voucher covered everything, so nothing was charged
  const c = typeof pi === 'object' && pi.latest_charge;
  if (!c || typeof c !== 'object') return 'unknown';
  return c.refunded ? 'full' : c.disputed ? 'disputed' : c.amount_refunded > 0 ? 'part' : 'none';
}

async function voucher(req, env, cors) {
  cors = Object.assign({ 'Cache-Control': 'no-store' }, cors);
  const id = new URL(req.url).searchParams.get('session') || '';
  if (!SESSION.test(id)) return reply({ error: 'No order given' }, 400, cors);
  if (!env.STRIPE_KEY) return reply({ error: 'Checkout is not switched on yet' }, 503, cors);
  let s;
  try { s = await readSession(env, id); } catch (e) { return reply({ error: 'We couldn’t find that order' }, e.status === 404 ? 404 : 502, cors); }
  const all = giftsOf(s), mine = all.filter(g => g.amount);
  const on = vouchersOn(env) && s.created * 1000 >= vouchersFrom(env);
  const base = { expected: mine.length, on, otherGifts: all.filter(g => !g.voucher).length, vouchers: [] };
  if (!settled(s)) return reply(Object.assign(base, { paid: false }), 200, cors);
  if (!mine.length || !vouchersOn(env)) return reply(Object.assign(base, { paid: true }), 200, cors);
  try {
    await vouchersDb(env);
    if (refundOf(s) === 'full') { await stopVouchers(env, id); return reply(Object.assign(base, { paid: true, refunded: true }), 200, cors); }
    if (!on) return reply(Object.assign(base, { paid: true }), 200, cors);
    if (await voucherHeld(env, s)) return reply(Object.assign(base, { paid: true, held: true }), 200, cors);
    for (const g of mine) base.vouchers.push(await makeVoucher(env, s, g));
    return reply(Object.assign(base, { paid: true }), 200, cors);
  } catch (e) {
    console.error('voucher', e.message);
    return reply({ error: 'The voucher isn’t ready yet', expected: mine.length }, 502, cors);
  }
}

/* ---------- Print orders ----------
   The nightly run uploads each print file with the key RUN_KEY; Kyle looks at it on orders.html and presses Approve with
   OWNER_KEY, which places the order with Prodigi. RUN_KEY can't approve anything, so nothing is bought without Kyle.
   Needs the D1 database (DB) and the secrets RUN_KEY, OWNER_KEY and PRODIGI_KEY. A PRODIGI_KEY that starts with sandbox_
   makes practice orders: nothing is printed or charged, and they're kept apart from real ones.
   The database holds no addresses, emails or pictures: those are read from Stripe and Prodigi when needed. */
const PRODIGI = 'https://api.prodigi.com/v5';
const colour = (dark, light) => g => ({ colour: g.parts[3] === 'dark' ? dark : light });
const size = g => g.code.split('-').pop();
// What to order for each product: [part, Prodigi SKU, choices]. The parts match the files tools/make_print.py makes.
const PRINTS = {
  poster: [['poster', 'GLOBAL-FAP-A3']],
  challenge: [['challenge', 'GLOBAL-FAP-A3']],
  mug: [['mug', 'H-MUG-11OZ-BLA']],
  both: [['poster', 'GLOBAL-FAP-A3'], ['mug', 'H-MUG-11OZ-BLA']],
  framed: [['framed-a3', 'GLOBAL-CFPM-A3', colour(['black'], ['natural'])]],
  'framed-a4': [['framed-a4', 'GLOBAL-CFPM-A4', colour(['black'], ['natural'])]],
  tee: [['tee', 'GLOBAL-TEE-BC-3001', g => ({ colour: g.parts[3] === 'dark' ? ['black'] : ['white'], size: [size(g), ...(size(g) === 'XXL' ? ['2XL'] : [])], area: 'front' })]],
  tote: [['tote', 'H-BAG-LTOTE', colour(['black'], ['natural raw', 'natural', 'raw'])]],
  coaster: [['coaster', 'H-COAST-1PK']],
  card: [['card', 'CLASSIC-GRE-FEDR-7X5-BLA']]
};
const printsFor = g => (GIFT.test(g.code) ? PRINTS[g.code] || PRINTS[g.code.split('-')[0]] || null : null);
const plain = v => String(v).toLowerCase().replace(/[^a-z0-9]/g, '');

let orderTables = false;
async function ordersDb(env) {
  if (!env.DB) throw Object.assign(new Error('No database is bound to the checkout service yet (binding name DB).'), { status: 503 });
  if (orderTables) return;
  await env.DB.batch([
    env.DB.prepare('CREATE TABLE IF NOT EXISTS print_orders (session TEXT, mode TEXT, status TEXT NOT NULL, prodigi_id TEXT, stage TEXT, tracking TEXT, cost TEXT, note TEXT, updated INTEGER, PRIMARY KEY (session, mode))'),
    env.DB.prepare('CREATE TABLE IF NOT EXISTS print_files (session TEXT, mode TEXT, item INTEGER, part TEXT, asset TEXT NOT NULL, name TEXT, facts TEXT, updated INTEGER, PRIMARY KEY (session, mode, item, part))')
  ]);
  orderTables = true;
}

const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
const same = async (a, b) => { const [x, y] = await Promise.all([sha(a), sha(b)]); let d = 0; for (let i = 0; i < x.length; i++) d |= x.charCodeAt(i) ^ y.charCodeAt(i); return !d; };
// Who is calling: 'owner' (Kyle), 'run' (the nightly run) or ''. Short keys don't count, so a weak secret can't open this.
async function caller(req, env) {
  const key = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  if (key.length < 24) return '';
  if ((env.OWNER_KEY || '').length >= 24 && await same(key, env.OWNER_KEY)) return 'owner';
  if ((env.RUN_KEY || '').length >= 24 && await same(key, env.RUN_KEY)) return 'run';
  return '';
}

function prodigiMode(env) {
  const m = /^(live|sandbox)_/.exec(env.PRODIGI_KEY || '');
  return m ? m[1] : '';
}
// A call to Prodigi. An error carries its HTTP status; no status means we never got an answer, so it may have worked.
async function prodigi(env, method, path, body, headers) {
  const r = await fetch(PRODIGI + path, { method, headers: Object.assign({ 'X-API-Key': env.PRODIGI_KEY, 'Content-Type': 'application/json' }, headers), body: body ? JSON.stringify(body) : undefined });
  const d = await r.json().catch(() => null);
  if (!r.ok) {
    const why = d && (d.issues || []).map(i => i.message || i.code).filter(Boolean).join('; ');
    throw Object.assign(new Error('Prodigi: ' + ((d && d.message) || 'error ' + r.status) + (why ? ' (' + why + ')' : '')), { status: r.status, prodigi: true });
  }
  if (!d) throw new Error('Prodigi sent an answer we couldn’t read');
  return d;
}

// Turn "black, size M" into the attribute names and spellings Prodigi lists for that product, or stop if it isn't clear.
function pickOptions(variant, want) {
  const chosen = {}, options = variant.attributeOptions || {};
  for (const key of Object.keys(options)) {
    const list = options[key] || [];
    if (!list.length) continue;
    const ask = /mount/i.test(key) ? (/colou?r/i.test(key) ? ['snow white', 'white', 'off white'] : []) : /colou?r/i.test(key) ? want.colour : /size/i.test(key) ? want.size : null;
    let hit;
    for (const a of ask || []) { hit = list.find(o => plain(o) === plain(a)); if (hit) break; }
    if (!hit && list.length === 1 && !(ask || []).length) hit = list[0];
    if (!hit) fail(409, `Prodigi needs a choice of ${key} for ${variant.sku || variant.id} (${list.join(', ')}) and it isn’t clear which. Order this one in the Prodigi dashboard.`);
    chosen[key] = hit;
  }
  // A colour or size we want that Prodigi doesn't list as an option would otherwise be lost without a word.
  for (const [k, re] of [['colour', /colou?r/i], ['size', /size/i]]) {
    if (want[k] && !Object.keys(chosen).some(x => re.test(x) && !/mount/i.test(x))) fail(409, `Prodigi doesn’t list a ${k} choice for ${variant.sku || variant.id}, but this gift needs ${want[k][0]}. Order this one in the Prodigi dashboard.`);
  }
  const combos = variant.combinations;
  if (Array.isArray(combos) && combos.length && !combos.some(c => Object.keys(chosen).every(k => !c.attributes || c.attributes[k] == null || c.attributes[k] === chosen[k]))) fail(409, `Prodigi doesn’t offer ${Object.values(chosen).join(', ')} together for ${variant.sku || variant.id}.`);
  return chosen;
}
function pickArea(variant, want) {
  const areas = variant.printAreas || [], names = areas.map(a => a.name);
  const area = names.length === 1 ? names[0] : [want.area, 'default'].find(a => a && names.includes(a)) || (names.length ? '' : 'default');
  if (!area || areas.some(a => a.required && a.name !== area)) fail(409, `Prodigi has more than one print area for ${variant.sku || variant.id} (${names.join(', ')}). Order this one in the Prodigi dashboard.`);
  return area;
}

function addressOf(s) {
  const d = (s.collected_information && s.collected_information.shipping_details) || s.shipping_details || {}, a = d.address || {};
  return { name: d.name || '', line1: a.line1 || '', line2: a.line2 || '', townOrCity: a.city || '', stateOrCounty: a.state || '', postalOrZipCode: a.postal_code || '', countryCode: a.country || '' };
}
function recipientOf(s) {
  const { name, ...a } = addressOf(s);
  for (const k of ['line1', 'townOrCity', 'postalOrZipCode', 'countryCode']) if (!a[k]) fail(409, 'The delivery address in Stripe is incomplete. Order this one in the Prodigi dashboard.');
  if (!name) fail(409, 'There’s no delivery name in Stripe. Order this one in the Prodigi dashboard.');
  for (const k of ['line2', 'stateOrCounty']) if (!a[k]) delete a[k];
  return { name, address: a };
}
// Prodigi's reference: the Stripe payment, as in the dashboard until now. An order a voucher paid for in full has no payment.
const merchantRef = s => String((s.payment_intent && s.payment_intent.id) || s.payment_intent || s.id).slice(0, 100);

// One order as both pages and the run see it: what Stripe says, plus what has been uploaded and ordered.
function describe(s, row, files, who) {
  const gifts = giftsOf(s).map(g => {
    const parts = g.voucher ? [] : printsFor(g);
    const mine = files.filter(f => f.item === g.n), have = (parts || []).filter(p => mine.some(f => f.part === p[0]));
    const facts = mine.map(f => { try { return JSON.parse(f.facts); } catch (e) { return null; } }).filter(Boolean)[0] || null;
    return { gift: g.n, ref: g.ref, name: g.name, product: g.code, voucher: g.voucher, parts: parts ? parts.map(p => p[0]) : null, uploaded: have.map(p => p[0]), facts };
  });
  const prints = gifts.filter(g => !g.voucher), refund = refundOf(s);
  const status = refund === 'full' ? 'refunded' : !prints.length ? 'voucher' : row && row.status !== 'open' ? row.status
    : prints.every(g => g.parts && g.uploaded.length === g.parts.length) ? 'ready' : 'new';
  const warnings = [];
  if (refund === 'unknown') warnings.push('Couldn’t check in Stripe whether this was refunded. Give the checkout service’s Stripe key read access to PaymentIntents and Charges.');
  if (refund === 'part') warnings.push('Part of this payment has been refunded.');
  if (refund === 'disputed') warnings.push('The buyer has disputed this payment.');
  if (prints.some(g => !g.parts)) warnings.push('One of the gifts isn’t a product this page knows.');
  if (s.client_reference_id && !(+(s.metadata || {}).items)) warnings.push('Paid through an old payment link, where the gift in the reference isn’t checked against the price. Check the amount paid fits.');
  for (const g of gifts) for (const c of (g.facts && g.facts.checks) || []) warnings.push(c);
  const o = { session: s.id, payment: merchantRef(s), created: s.created, paid: s.amount_total, buyer: (s.customer_details && s.customer_details.name) || '', email: (s.customer_details && s.customer_details.email) || '',
    status, gifts, warnings, prodigi: row && row.prodigi_id || '', stage: row && row.stage || '', tracking: row && row.tracking || '', cost: row && row.cost || '', note: row && row.note || '' };
  if (who === 'owner') o.address = addressOf(s);
  return o;
}

// Mark the orders whose voucher is waiting for Kyle's say, as voucherHeld does for one.
async function markHeld(env, sessions, out) {
  if (!vouchersOn(env)) return out;
  await vouchersDb(env);
  const ok = new Set((await env.DB.prepare('SELECT DISTINCT session FROM vouchers WHERE released = 1').all()).results.map(r => r.session));
  sessions.forEach((s, i) => { out[i].voucherHeld = giftsOf(s).some(g => g.amount) && s.created * 1000 >= vouchersFrom(env) && !['none', 'full'].includes(refundOf(s)) && !ok.has(s.id); });
  return out;
}

const rowOf = (env, mode, id) => env.DB.prepare('SELECT * FROM print_orders WHERE session = ? AND mode = ?').bind(id, mode).first();
const filesOf = (env, mode, id) => env.DB.prepare('SELECT * FROM print_files WHERE session = ? AND mode = ? ORDER BY item, part').bind(id, mode).all().then(r => r.results);
const setOrder = (env, mode, id, status, more) => {
  const m = Object.assign({ prodigi_id: null, stage: null, tracking: null, cost: null, note: null }, more);
  return env.DB.prepare('INSERT INTO print_orders (session, mode, status, prodigi_id, stage, tracking, cost, note, updated) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9) ON CONFLICT (session, mode) DO UPDATE SET status = ?3, prodigi_id = COALESCE(?4, prodigi_id), stage = COALESCE(?5, stage), tracking = COALESCE(?6, tracking), cost = COALESCE(?7, cost), note = ?8, updated = ?9')
    .bind(id, mode, status, m.prodigi_id, m.stage, m.tracking, m.cost, m.note, Date.now()).run();
};
const trackingOf = o => (o.shipments || []).map(x => x.trackingUrl || x.trackingNumber).filter(Boolean).join(' ');
const OVER = ['completed', 'cancelled', 'shipped'];

async function listOrders(env, mode, who, days) {
  const from = Math.floor(Date.now() / 1000) - days * 86400, sessions = [];
  // The database keeps the runner's details for three months after the last change, as the privacy page promises.
  await env.DB.prepare('UPDATE print_files SET facts = NULL, name = NULL WHERE updated < ? AND facts IS NOT NULL').bind(Date.now() - 100 * 864e5).run();
  let after = '', expand = '&expand[]=data.payment_intent.latest_charge';
  for (let page = 0; page < 5; page++) {
    const q = () => stripe(env, 'GET', 'checkout/sessions?limit=100&status=complete&created[gte]=' + from + expand + (after ? '&starting_after=' + after : ''));
    let r;
    try { r = await q(); } catch (e) { if (!expand || (e.status !== 403 && e.status !== 401)) throw e; expand = ''; r = await q(); }
    sessions.push(...r.data.filter(settled));
    if (!r.has_more || !r.data.length) break;
    after = r.data[r.data.length - 1].id;
  }
  const all = sql => env.DB.prepare(sql).bind(mode).all().then(r => r.results);
  const [rows, files] = await Promise.all([all('SELECT * FROM print_orders WHERE mode = ?'), all('SELECT * FROM print_files WHERE mode = ?')]);
  // Ask Prodigi how the open orders are getting on, a few at a time.
  const ids = new Set(sessions.map(s => s.id));
  const open = rows.filter(r => r.status === 'ordered' && r.prodigi_id && ids.has(r.session) && !OVER.includes(r.stage)).sort((a, b) => a.updated - b.updated).slice(0, 8);
  await Promise.all(open.map(async r => {
    try {
      const o = (await prodigi(env, 'GET', '/orders/' + encodeURIComponent(r.prodigi_id))).data;
      r.stage = o.status || r.stage; r.tracking = trackingOf(o) || r.tracking;
      r.note = ['on_hold', 'draft', 'failed'].includes(o.status) ? (o.issues || []).map(i => i.message).filter(Boolean).join('; ') : '';
      await setOrder(env, mode, r.session, 'ordered', { stage: r.stage, tracking: r.tracking, note: r.note });
    } catch (e) { /* the last known stage still shows */ }
  }));
  // An order Kyle placed by hand in the Prodigi dashboard shows up by its payment reference.
  const known = new Set(rows.map(r => r.session));
  const fresh = sessions.filter(s => !known.has(s.id) && giftsOf(s).some(g => !g.voucher)).slice(0, 8);
  await Promise.all(fresh.map(async s => {
    try {
      const o = await already(env, s, true);
      if (o) { await adopt(env, mode, s.id, o); rows.push(await rowOf(env, mode, s.id)); }
    } catch (e) { /* it stays in the list as new */ }
  }));
  if (vouchersOn(env)) {
    await vouchersDb(env);
    const live = new Set((await env.DB.prepare('SELECT DISTINCT session FROM vouchers WHERE off = 0').all()).results.map(r => r.session));
    for (const s of sessions.filter(x => live.has(x.id) && refundOf(x) === 'full').slice(0, 4)) await stopVouchers(env, s.id).catch(e => console.error('voucher', e.message));
  }
  return markHeld(env, sessions, sessions.map(s => describe(s, rows.find(r => r.session === s.id), files.filter(f => f.session === s.id), who)));
}

// Everything needed to order: the choices in Prodigi's own words, the price, and Prodigi's checks on each file.
async function prepare(env, s, files) {
  const lines = [], warnings = [], variants = {};
  for (const g of giftsOf(s)) {
    if (g.voucher) continue;
    for (const [part, sku, choose] of printsFor(g) || fail(409, 'Gift ' + g.n + ' isn’t a product this page knows.')) {
      const file = files.find(f => f.item === g.n && f.part === part);
      if (!file) fail(409, 'The print file for gift ' + g.n + ' (' + part + ') hasn’t been uploaded yet.');
      const v = variants[sku] = variants[sku] || (await prodigi(env, 'GET', '/catalogue/variants/' + sku)).data, want = choose ? choose(g) : {};
      lines.push({ gift: g.n, part, sku, name: v.name || sku, attributes: pickOptions(v, want), area: pickArea(v, want), asset: file.asset });
    }
  }
  if (!lines.length) fail(409, 'There’s nothing to print in this order.');
  const to = recipientOf(s);
  const quote = (await prodigi(env, 'POST', '/quotes/order', { shippingMethod: 'budget', currencyCode: 'GBP', shippingAddress: to.address,
    items: lines.map(l => ({ catalogueVariantId: l.sku, quantity: 1, attributes: l.attributes, assets: [{ printArea: l.area }] })) })).data;
  await Promise.all(lines.map(async l => {
    const [a, v] = await Promise.all([prodigi(env, 'GET', '/assets/' + encodeURIComponent(l.asset)),
      prodigi(env, 'POST', '/assets/' + encodeURIComponent(l.asset) + '/validate', { catalogueVariantId: l.sku, printArea: l.area }).catch(e => ({ data: { status: 'warning', issues: [{ message: 'Prodigi couldn’t check the file yet: ' + e.message }] } }))]);
    l.picture = /^https:\/\//.test(a.data.url || '') ? a.data.url : ''; l.pixels = a.data.dimensions ? a.data.dimensions.widthPx + ' × ' + a.data.dimensions.heightPx : '';
    l.fileStatus = a.data.status;
    if (a.data.status === 'failed') l.blocked = 'Prodigi couldn’t read the print file.';
    const text = ((v.data || v).issues || []).map(i => i.message || i.code).join('; ');
    if ((v.data || v).status === 'error') l.blocked = 'Prodigi refuses the print file: ' + text;
    else if (text) warnings.push('Gift ' + l.gift + ' (' + l.part + '): ' + text);
  }));
  const total = quote.total && quote.total.amount;
  if (!total || !/^\d+(\.\d+)?$/.test(total) || quote.total.currency !== 'GBP') fail(502, 'Prodigi didn’t give a price in pounds.');
  return { to, lines, warnings, total, post: quote.shipping && quote.shipping.amount, tax: quote.tax && quote.tax.amount, seen: lines.map(l => l.asset).join(' ') };
}

// An order already at Prodigi under this payment's reference, whether from here or placed by hand in the dashboard.
// It asks for the reference but doesn't rely on Prodigi filtering by it: every order since the payment is looked through,
// and approving stops if that can't be finished. The list only looks at the first page, as a hint.
async function already(env, s, hint) {
  const ref = merchantRef(s), since = encodeURIComponent(new Date((s.created - 86400) * 1000).toISOString());
  for (let page = 0, seen = 0; page < 20; page++) {
    const r = await prodigi(env, 'GET', `/orders?limit=100&offset=${seen}&createdAfter=${since}&merchantReference=${encodeURIComponent(ref)}`), data = r.data;
    if (!Array.isArray(data)) fail(502, 'Prodigi’s list of orders couldn’t be read, so nothing was ordered.');
    const hit = data.find(o => o.merchantReference === ref && o.status !== 'cancelled' && o.status !== 'failed');
    if (hit) return hit;
    seen += data.length;
    // Prodigi may hand back fewer than asked for, so only an empty page or its own total says this is the end.
    if (hint || !data.length || (Number.isInteger(r.total) && seen >= r.total)) return null;
  }
  return fail(502, 'There are too many Prodigi orders to check this one isn’t there already, so nothing was ordered. Order it in the dashboard.');
}
const adopt = (env, mode, id, o) => setOrder(env, mode, id, 'ordered', { prodigi_id: String(o.id), stage: o.status, tracking: trackingOf(o) || null, cost: (o.totals && o.totals.total && o.totals.total.amount) || null });

async function approve(env, mode, s, b) {
  const id = s.id;
  if (!/^\d+(\.\d{1,2})?$/.test(String(b.total)) || typeof b.seen !== 'string') fail(400, 'The price you were shown is missing, so nothing was ordered. Reload the page.');
  if (refundOf(s) === 'full') fail(409, 'This payment has been refunded, so nothing was ordered.');
  const before = await already(env, s);
  if (before) { await adopt(env, mode, id, before); return 'This order was already at Prodigi, so nothing new was ordered.'; }
  const row = await rowOf(env, mode, id), files = await filesOf(env, mode, id), now = describe(s, row, files, 'owner');
  if (!['ready', 'unsure'].includes(now.status)) fail(409, 'This order isn’t waiting for approval (it’s “' + now.status + '”).');
  const p = await prepare(env, s, files), blocked = p.lines.find(l => l.blocked);
  if (blocked) fail(409, blocked.blocked);
  if (p.seen !== b.seen) fail(409, 'The print files changed after you opened this page. Reload it and look again.');
  if (+p.total > +b.total) fail(409, `Prodigi’s price is now £${p.total}, not £${b.total}. Reload to see it, then approve again.`);
  if ((now.warnings.length || p.warnings.length) && b.checked !== true) fail(409, 'Tick the box to say you’ve looked at the warnings.');
  // Claim the order, so two taps (or two devices) can't both place it.
  await env.DB.prepare("INSERT OR IGNORE INTO print_orders (session, mode, status, updated) VALUES (?, ?, 'open', ?)").bind(id, mode, Date.now()).run();
  const claim = await env.DB.prepare("UPDATE print_orders SET status = 'ordering', note = NULL, updated = ? WHERE session = ? AND mode = ? AND status IN ('open', 'unsure')").bind(Date.now(), id, mode).run();
  if (!claim.meta.changes) fail(409, 'This order is already being placed.');
  let o;
  try {
    o = (await prodigi(env, 'POST', '/orders', {
      merchantReference: merchantRef(s), shippingMethod: 'budget', recipient: p.to, submit: true,
      items: p.lines.map(l => ({ merchantReference: 'gift-' + l.gift + '-' + l.part, sku: l.sku, quantity: 1, sizing: 'fillPrintArea', attributes: l.attributes, assets: [{ printArea: l.area, assetId: l.asset }] }))
    }, { 'Idempotency-Key': 'rmg-' + (await sha(mode + '|' + id + '|' + p.seen)).slice(0, 40) })).data;
    if (!o || !o.id) throw new Error('Prodigi didn’t send back an order number');
  } catch (e) {
    // A clear refusal means nothing was ordered. Anything else might have gone through, and the next try looks for it first.
    const refused = e.prodigi && e.status >= 400 && e.status < 500 && e.status !== 408 && e.status !== 409;
    await setOrder(env, mode, id, refused ? 'open' : 'unsure', { note: e.message });
    fail(502, refused ? 'Nothing was ordered. ' + e.message : 'Prodigi didn’t answer clearly, so this may or may not have been ordered. Try again in a minute: it checks first and won’t order twice. (' + e.message + ')');
  }
  await setOrder(env, mode, id, 'ordered', { prodigi_id: String(o.id), stage: o.status, cost: p.total });
  return mode === 'live' ? 'Ordered.' : 'Practice order placed. Nothing will be printed.';
}

// Pass a print file straight through to Prodigi, which keeps it for the order. It never sits in this service.
async function upload(req, env, mode, s, url) {
  const item = +url.searchParams.get('item'), part = url.searchParams.get('part') || '', bytes = +req.headers.get('Content-Length');
  const g = giftsOf(s).find(x => x.n === item), parts = g && !g.voucher && printsFor(g);
  if (!parts || !parts.some(p => p[0] === part)) fail(400, 'That order has no gift ' + item + ' with a file called “' + part + '”.');
  if (!(bytes > 0) || bytes > 95e6) fail(400, 'The file is empty, too big, or came without its size.');
  const row = await rowOf(env, mode, s.id);
  if (row && !['open', 'held'].includes(row.status)) fail(409, 'This order is “' + row.status + '”, so its files can’t be changed.');
  const name = (tidy(g.code, 40) + '-' + part + '-' + s.id.slice(-8) + '-' + item + '.png');
  const slot = await prodigi(env, 'POST', '/assets', { filename: name, mimeType: 'image/png', sizeBytes: bytes });
  const raw = slot.uploadUrl || (slot.data && slot.data.uploadUrl) || fail(502, 'Prodigi didn’t say where to upload the file.');
  const to = new URL(/^https?:/.test(raw) ? raw : PRODIGI + '/' + raw.replace(/^\/?(v5\/)?/, ''));
  if (to.protocol !== 'https:' || to.hostname !== 'api.prodigi.com') fail(502, 'Prodigi gave an upload address we don’t recognise.');
  const sized = new FixedLengthStream(bytes), piped = req.body.pipeTo(sized.writable).catch(() => {});
  const r = await fetch(to, { method: 'PUT', headers: { 'X-API-Key': env.PRODIGI_KEY, 'Content-Type': 'image/png' }, body: sized.readable });
  const d = await r.json().catch(() => ({}));
  await piped;
  if (!r.ok || !d.data || !d.data.id) fail(502, 'Prodigi didn’t take the file: ' + (d.message || 'error ' + r.status));
  let facts = {};
  try { facts = JSON.parse(decodeURIComponent(req.headers.get('X-Facts') || '%7B%7D')); } catch (e) { fail(400, 'The facts about the file couldn’t be read.'); }
  const keep = { checks: (Array.isArray(facts.checks) ? facts.checks : []).slice(0, 10).map(c => short(c, 300)) };
  for (const k of ['name_on_print', 'name_on_results', 'finishes', 'first', 'last', 'covers', 'design', 'colour']) if (facts[k] != null) keep[k] = short(facts[k], 80);
  await env.DB.prepare('INSERT INTO print_files (session, mode, item, part, asset, name, facts, updated) VALUES (?1,?2,?3,?4,?5,?6,?7,?8) ON CONFLICT (session, mode, item, part) DO UPDATE SET asset = ?5, name = ?6, facts = ?7, updated = ?8')
    .bind(s.id, mode, item, part, String(d.data.id), name, JSON.stringify(keep), Date.now()).run();
  // New files answer a hold, once every file for the order is newer than the hold.
  if (row && row.status === 'held') await env.DB.prepare("UPDATE print_orders SET status = 'open', note = NULL WHERE session = ?1 AND mode = ?2 AND status = 'held' AND NOT EXISTS (SELECT 1 FROM print_files WHERE session = ?1 AND mode = ?2 AND updated < print_orders.updated)").bind(s.id, mode).run();
}
const short = (v, n) => String(v).replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, n);

async function orders(req, env, cors, path) {
  cors = Object.assign({ 'Cache-Control': 'no-store' }, cors);
  try {
    const who = await caller(req, env);
    if (!who) return reply({ error: 'Wrong key' }, 401, cors);
    const mode = prodigiMode(env), url = new URL(req.url), post = req.method === 'POST';
    if (!env.STRIPE_KEY) fail(503, 'The Stripe key isn’t set on the checkout service.');
    if (!mode) fail(503, 'The Prodigi key isn’t set on the checkout service (PRODIGI_KEY, starting live_ or sandbox_).');
    await ordersDb(env);
    if (path === '/orders' && !post) return reply({ mode, vouchers_from: vouchersOn(env) ? env.VOUCHERS_FROM : '', orders: await listOrders(env, mode, who, Math.min(120, Math.max(1, +url.searchParams.get('days') || 30))) }, 200, cors);

    const act = path.slice('/orders/'.length), b = post && act !== 'file' ? await req.json().catch(() => ({})) : {};
    const id = String(post && act !== 'file' ? b.session || '' : url.searchParams.get('session') || '');
    if (!SESSION.test(id)) fail(400, 'No order given');
    const owners = ['one', 'approve', 'hold', 'done', 'reopen', 'voucher'];
    if (owners.includes(act) && who !== 'owner') fail(403, 'Only Kyle’s key can do that.');
    const s = await readSession(env, id);
    if (!settled(s)) fail(409, 'That order hasn’t been paid.');
    let message = '';
    if (act === 'file' && post) await upload(req, env, mode, s, url);
    else if (act === 'approve' && post) message = await approve(env, mode, s, b);
    else if (act === 'voucher' && post) {
      const mine = giftsOf(s).filter(g => g.amount);
      if (!vouchersOn(env) || s.created * 1000 < vouchersFrom(env)) fail(409, 'Vouchers for this order are made by hand.');
      if (!mine.length || refundOf(s) === 'full') fail(409, 'There’s no voucher to issue for this order.');
      await vouchersDb(env);
      for (const g of mine) { await voucherRow(env, s, g); await makeVoucher(env, s, g); }
      await env.DB.prepare('UPDATE vouchers SET released = 1 WHERE session = ?').bind(id).run();
      message = 'Voucher issued. The buyer’s thank-you page shows it, and the nightly run can email it.';
    } else if (['hold', 'done', 'reopen'].includes(act) && post) {
      // Only an order nobody has started placing can be moved by hand; "done" also clears one whose outcome was unclear.
      await env.DB.prepare("INSERT OR IGNORE INTO print_orders (session, mode, status, updated) VALUES (?, ?, 'open', ?)").bind(id, mode, Date.now()).run();
      const from = { hold: "'open'", done: "'open','held','unsure','ordering'", reopen: "'held','done'" }[act], to = { hold: 'held', done: 'done', reopen: 'open' }[act];
      const r = await env.DB.prepare(`UPDATE print_orders SET status = ?, note = ?, updated = ? WHERE session = ? AND mode = ? AND status IN (${from})`).bind(to, act === 'hold' ? short(b.note || '', 500) : null, Date.now(), id, mode).run();
      if (!r.meta.changes) fail(409, 'This order has moved on. Reload the page.');
    } else if (!(act === 'one' && !post)) fail(404, 'Not found');

    const row = await rowOf(env, mode, id), files = await filesOf(env, mode, id), [order] = await markHeld(env, [s], [describe(s, row, files, who)]), out = { mode, message, order };
    // An order whose placing was cut off is free to try again after five minutes; approving looks for it at Prodigi first.
    if (order.status === 'ordering' && Date.now() - row.updated > 3e5) { await env.DB.prepare("UPDATE print_orders SET status = 'unsure' WHERE session = ? AND mode = ? AND status = 'ordering'").bind(id, mode).run(); order.status = 'unsure'; }
    if (act === 'one' && ['ready', 'unsure'].includes(order.status)) {
      try {
        const p = await prepare(env, s, files);
        out.print = { lines: p.lines, total: p.total, post: p.post, tax: p.tax, seen: p.seen, warnings: p.warnings };
      } catch (e) { out.problem = e.message; }
    }
    return reply(out, 200, cors);
  } catch (e) {
    if (!e.status) console.error('orders', e.message);
    return reply({ error: e.message }, e.prodigi || e.stripe || !e.status ? 502 : e.status, cors);
  }
}

export default {
  async fetch(req, env) {
    const origin = req.headers.get('Origin') || '';
    const cors = { 'Access-Control-Allow-Origin': ORIGINS.includes(origin) ? origin : SITE, 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, Authorization', Vary: 'Origin' };
    const path = new URL(req.url).pathname.replace(/\/+$/, '');
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (path === '/e') return req.method === 'POST' ? event(req, env, cors) : reply({ error: 'POST only' }, 405, cors);
    if (path === '/voucher') return req.method === 'GET' ? voucher(req, env, cors) : reply({ error: 'GET only' }, 405, cors);
    if (path === '/orders' || path.startsWith('/orders/')) return orders(req, env, cors, path);
    if (path === '/funnel') return req.method === 'GET' ? funnel(req, env, cors) : reply({ error: 'GET only' }, 405, cors);
    if (req.method === 'GET') return reply({ ok: true, ready: !!env.STRIPE_KEY, counting: !!env.DB, vouchers: vouchersOn(env), printing: env.DB && env.RUN_KEY && env.OWNER_KEY ? prodigiMode(env) : '' }, 200, cors);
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
    for (let i = 0; i < items.length; i++) {
      const it = items[i] || {}, price = PRICES[it.product], ref = String(it.ref || '');
      if (!price) return reply({ error: 'That gift isn’t on sale yet: ' + it.product }, 400, cors);
      if (!REF.test(ref) || productOf(ref.split('_')[2]) !== it.product) return reply({ error: 'Something’s wrong with gift ' + (i + 1) }, 400, cors);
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
