/* Stand-ins for Stripe and Prodigi, and the Worker running in Cloudflare's own local runtime with a real D1 database.
   The Prodigi side follows its v5 API description (orders, quotes, assets, catalogue); it isn't Prodigi itself. */
import { Miniflare, Response } from 'miniflare';
import { readFileSync } from 'node:fs';

export const OWNER = 'owner-key-owner-key-owner-key-1', RUN = 'run-key-run-key-run-key-run-key-1';
const json = (d, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'Content-Type': 'application/json' } });

const VARIANTS = {
  'GLOBAL-FAP-A3': { attributeOptions: {}, printAreas: [{ name: 'default', required: true }] },
  'H-MUG-11OZ-BLA': { attributeOptions: { color: ['Black'] }, printAreas: [{ name: 'default', required: true }] },
  'GLOBAL-CFPM-A4': { attributeOptions: { color: ['black', 'white', 'natural', 'antique gold'], mountColor: ['Snow white'], mount: ['2.4mm'], glaze: ['Acrylic / Perspex'] }, printAreas: [{ name: 'default', required: true }] },
  'GLOBAL-TEE-BC-3001': { attributeOptions: { color: ['black', 'white', 'navy'], size: ['S', 'M', 'L', 'XL', '2XL'] }, printAreas: [{ name: 'front', required: false }, { name: 'back', required: false }] },
  'H-BAG-LTOTE': { attributeOptions: { handle: ['long', 'short'], color: ['black', 'natural raw'] }, printAreas: [{ name: 'default', required: true }] }
};

export async function start(opts = {}) {
  const st = { sessions: {}, coupons: {}, promos: [], orders: [], assets: {}, keys: {}, calls: [], price: '13.20', orderFails: null, denyPayments: false, ignoreFilter: false, pageCap: 100, validate: { valid: true, status: 'valid', issues: [] }, slow: 0 };
  let n = 0;
  async function outbound(req) {
    const u = new URL(req.url), p = u.pathname, body = req.method === 'GET' ? null : p.startsWith('/v5/assets/uploads') ? new Uint8Array(await req.arrayBuffer()) : await req.text();
    st.calls.push({ method: req.method, host: u.hostname, path: p + u.search, body, headers: Object.fromEntries(req.headers) });
    if (u.hostname === 'api.stripe.com') {
      const f = new URLSearchParams(typeof body === 'string' ? body : ''), err = (s, message) => json({ error: { message } }, s);
      if (u.search.includes('latest_charge') && st.denyPayments) return err(403, 'The provided key does not have the required permissions');
      if (p === '/v1/checkout/sessions' && req.method === 'GET') return json({ data: Object.values(st.sessions).filter(s => s.status === 'complete'), has_more: false });
      if (p === '/v1/checkout/sessions') return json({ id: 'cs_test_new0000000000', url: 'https://checkout.stripe.com/x', amount_total: 1 });
      let m;
      if ((m = /^\/v1\/checkout\/sessions\/(.+)$/.exec(p))) return st.sessions[m[1]] ? json(st.sessions[m[1]]) : err(404, 'No such checkout.session');
      if ((m = /^\/v1\/coupons\/(.+)$/.exec(p))) return st.coupons[m[1]] ? json(st.coupons[m[1]]) : err(404, 'No such coupon');
      if (p === '/v1/coupons') {
        const id = f.get('id'); if (st.coupons[id]) return err(400, 'Coupon already exists');
        return json(st.coupons[id] = { id, name: f.get('name'), amount_off: +f.get('amount_off'), currency: f.get('currency'), max_redemptions: +f.get('max_redemptions'), redeem_by: +f.get('redeem_by'), metadata: { payment: f.get('metadata[payment]') } });
      }
      if ((m = /^\/v1\/promotion_codes\/(.+)$/.exec(p))) { const x = st.promos.find(q => q.id === m[1]); x.active = f.get('active') !== 'false'; return json(x); }
      if (p === '/v1/promotion_codes' && req.method === 'GET') return json({ data: st.promos.filter(x => x.code === u.searchParams.get('code') && (!u.searchParams.get('active') || x.active)) });
      if (p === '/v1/promotion_codes') {
        if (!f.get('promotion[coupon]') || req.headers.get('stripe-version') !== '2025-09-30.clover') return err(400, 'Received unknown parameter: promotion');
        if (st.promos.some(x => x.code === f.get('code'))) return err(400, 'An active promotion code with this code already exists');
        const x = { id: 'promo_' + ++n, code: f.get('code'), active: true, times_redeemed: 0, max_redemptions: +f.get('max_redemptions'), coupon: f.get('promotion[coupon]') }; st.promos.push(x); return json(x);
      }
    }
    if (u.hostname === 'api.prodigi.com') {
      const d = typeof body === 'string' && body ? JSON.parse(body) : null, err = (s, message, issues) => json({ type: 'validation_error', message, issues }, s);
      if (!/^(live|sandbox)_/.test(req.headers.get('x-api-key') || '')) return err(401, 'Missing key');
      let m;
      if ((m = /^\/v5\/catalogue\/variants\/(.+)$/.exec(p))) return VARIANTS[m[1]] ? json({ data: { id: m[1], sku: m[1], name: m[1], ...VARIANTS[m[1]] } }) : err(404, 'Unknown SKU');
      if (p === '/v5/quotes/order') return json({ data: { items: { amount: '7.00', currency: 'GBP' }, shipping: { amount: '4.00', currency: 'GBP' }, tax: { amount: '2.20', currency: 'GBP' }, total: { amount: st.price, currency: 'GBP' } } });
      if (p === '/v5/assets') return json({ data: null, uploadUrl: '/v5/assets/uploads/tok' + d.sizeBytes, uploadExpires: 'soon' }, 201);
      if ((m = /^\/v5\/assets\/uploads\/tok(\d+)$/.exec(p))) { if (body.length !== +m[1]) return err(400, 'Size mismatch'); const id = 'ast_' + ++n; st.assets[id] = body; return json({ data: { id, status: 'processing' } }, 201); }
      if ((m = /^\/v5\/assets\/([^/]+)\/validate$/.exec(p))) return json({ data: st.validate });
      if ((m = /^\/v5\/assets\/([^/]+)$/.exec(p))) return st.assets[m[1]] ? json({ data: { id: m[1], status: 'ready', url: 'https://files.example/' + m[1] + '.png', dimensions: { widthPx: 1, heightPx: 1 } } }) : err(404, 'No asset');
      if (p === '/v5/orders' && req.method === 'GET') {
        const q = u.searchParams, all = st.orders.filter(o => st.ignoreFilter || o.merchantReference === q.get('merchantReference')), at = +q.get('offset') || 0;
        return json({ data: all.slice(at, at + Math.min(+q.get('limit') || 20, st.pageCap)), total: all.length });
      }
      if (p === '/v5/orders') {
        if (st.slow) await new Promise(r => setTimeout(r, st.slow));
        const f = st.orderFails; st.orderFails = null;
        if (f === 'refuse') return err(400, 'Invalid request', [{ code: 'invalid_format', message: 'postalOrZipCode is invalid' }]);
        const k = req.headers.get('idempotency-key');
        if (!st.keys[k]) { st.keys[k] = { id: String(15000000 + ++n), ...d, status: 'pending_submission', shipments: [], issues: [] }; st.orders.push(st.keys[k]); }
        if (f === 'vanish') return new Response('upstream timeout', { status: 504 });
        return json({ data: st.keys[k] }, 202);
      }
      if ((m = /^\/v5\/orders\/(\d+)$/.exec(p))) return json({ data: st.orders.find(o => o.id === m[1]) });
    }
    return new Response('not in the stand-in: ' + req.method + ' ' + req.url, { status: 599 });
  }
  const mf = new Miniflare({
    modules: true, script: readFileSync(new URL('../checkout.js', import.meta.url), 'utf8'), compatibilityDate: '2026-01-01', d1Databases: opts.noDb ? [] : { DB: 'test' }, outboundService: outbound, port: opts.port || 0,
    bindings: Object.assign({ STRIPE_KEY: 'rk_test', PRODIGI_KEY: 'live_x', OWNER_KEY: OWNER, RUN_KEY: RUN, VOUCHERS_FROM: '2026-01-01T00:00:00Z' }, opts.env)
  });
  const base = String(await mf.ready).replace(/\/$/, '');
  const call = async (path, o = {}) => {
    const r = await fetch(base + path, { method: o.body !== undefined ? 'POST' : 'GET', body: o.body === undefined ? undefined : o.body instanceof Uint8Array ? o.body : JSON.stringify(o.body), headers: { ...(o.key ? { Authorization: 'Bearer ' + o.key } : {}), ...o.headers } });
    return { status: r.status, ...(await r.json().catch(() => ({}))) };
  };
  let c = 0;
  const order = (refs, more = {}) => {
    const id = 'cs_live_' + String(++c).padStart(20, 'a'), metadata = more.link ? {} : { items: String(refs.length) };
    if (!more.link) refs.forEach((r, i) => { metadata['item_' + (i + 1)] = r; });
    return st.sessions[id] = { id, created: Math.floor(Date.now() / 1000) - 3600, status: 'complete', payment_status: 'paid', amount_total: 2999, metadata, client_reference_id: refs.length === 1 ? refs[0] : 'basket',
      payment_intent: { id: 'pi_' + c, latest_charge: { refunded: false, amount_refunded: 0, disputed: false } }, customer_details: { name: 'Test Buyer', email: 'buyer@example.com' },
      collected_information: { shipping_details: { name: 'Test Buyer', address: { line1: '1 Test Street', line2: null, city: 'London', state: null, postal_code: 'N1 1AA', country: 'GB' } } }, ...more.session };
  };
  const send = (s, item, part, facts = { checks: [] }, key = RUN) => call(`/orders/file?session=${s.id}&item=${item}&part=${part}`, { key, body: new Uint8Array(70000).fill(item), headers: { 'X-Facts': encodeURIComponent(JSON.stringify(facts)) } });
  const look = s => call('/orders/one?session=' + s.id, { key: OWNER });
  const approve = (s, seen, more = {}) => call('/orders/approve', { key: OWNER, body: { session: s.id, seen: seen.print.seen, total: seen.print.total, checked: false, ...more } });
  const placed = () => st.calls.filter(x => x.host === 'api.prodigi.com' && x.path === '/v5/orders' && x.method === 'POST');
  return { base, mf, st, call, order, send, look, approve, placed };
}
