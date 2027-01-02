import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { start, OWNER, RUN } from './standin.mjs';

const open = [];
const shop = async o => { const s = await start(o); open.push(s.mf); return s; };
after(() => Promise.all(open.map(m => m.dispose())));
const POSTER = 'id_A1234567_poster_dark_all_Sam-Taylor';

test('a paid voucher gets one code, however often and however fast it is asked for', async () => {
  const x = await shop(), s = x.order(['id_gift_voucher-30_light_all_Sam-Taylor', 'id_gift_voucher-50_light_all_Jo']);
  const all = await Promise.all(Array.from({ length: 6 }, () => x.call('/voucher?session=' + s.id)));
  for (const r of all) assert.deepEqual(r.vouchers.map(v => v.code), all[0].vouchers.map(v => v.code));
  assert.equal(x.st.promos.length, 2);
  assert.match(all[0].vouchers[0].code, /^RMG-[2-9A-Z]{4}-[2-9A-Z]{4}$/);
  assert.deepEqual(Object.values(x.st.coupons).map(c => [c.amount_off, c.currency, c.max_redemptions]).sort(), [[3000, 'gbp', 1], [5000, 'gbp', 1]]);
  const year = new Date(s.created * 1000).getUTCFullYear() + 1;
  assert.ok(all[0].vouchers[0].expires.endsWith(String(year)));
  assert.equal(all[0].vouchers[0].name, 'Sam Taylor');
});

test('no voucher without payment, after a refund, or from a payment link’s editable reference', async () => {
  const x = await shop(), V = 'id_gift_voucher-50_light_all_Sam';
  for (const s of [x.order([V], { session: { payment_status: 'unpaid' } }), x.order([V], { session: { status: 'open', payment_status: 'unpaid' } }),
    x.order([V], { session: { payment_intent: { id: 'pi_r', latest_charge: { refunded: true } } } }), x.order([V], { link: true }), x.order(['id_gift_voucher-500_light_all_Sam'])]) {
    assert.deepEqual((await x.call('/voucher?session=' + s.id)).vouchers, []);
  }
  assert.equal((await x.call('/voucher?session=cs_live_notarealsession')).status, 404);
  assert.equal(Object.keys(x.st.coupons).length, 0);
});

test('a voucher that was switched off after a refund is not replaced', async () => {
  const x = await shop(), s = x.order(['id_gift_voucher-30_light_all_Sam']);
  await x.call('/voucher?session=' + s.id); x.st.promos[0].active = false;
  const r = await x.call('/voucher?session=' + s.id);
  assert.equal(r.vouchers[0].active, false); assert.equal(x.st.promos.length, 1);
});

test('codes start at the switch-on time, and not before one is set', async () => {
  const V = 'id_gift_voucher-30_light_all_Sam';
  for (const from of ['', 'soon', new Date(Date.now() - 60e3).toISOString()]) {      // test orders are an hour old
    const x = await shop({ env: { VOUCHERS_FROM: from } }), s = x.order([V]), r = await x.call('/voucher?session=' + s.id);
    assert.deepEqual([r.status, r.on, r.vouchers], [200, false, []]);
    assert.equal(Object.keys(x.st.coupons).length + x.st.promos.length, 0);
    assert.equal((await x.call('/orders/voucher', { key: OWNER, body: { session: s.id } })).status, 409);
  }
});

test('a full refund switches the code off, from the voucher page or the order list', async () => {
  const x = await shop();
  for (const see of [s => x.call('/voucher?session=' + s.id), () => x.call('/orders', { key: RUN })]) {
    const s = x.order(['id_gift_voucher-30_light_all_Sam']); await x.call('/voucher?session=' + s.id);
    const p = x.st.promos.at(-1); assert.equal(p.active, true);
    s.payment_intent.latest_charge.refunded = true; await see(s);
    assert.equal(p.active, false);
    assert.deepEqual((await x.call('/voucher?session=' + s.id)).vouchers, []);
  }
});

test('a part refund, a dispute or an unknown refund holds the voucher until Kyle issues it', async () => {
  const x = await shop(), V = 'id_gift_voucher-50_light_all_Sam';
  for (const charge of [{ refunded: false, amount_refunded: 5000 }, { refunded: false, disputed: true }, null]) {
    const s = x.order([V, 'id_A1_mug_dark_all_Sam'], { session: { payment_intent: charge ? { id: 'pi_h', latest_charge: charge } : 'pi_h' } }), before = x.st.promos.length;
    const r = await x.call('/voucher?session=' + s.id); assert.deepEqual([r.held, r.vouchers], [true, []]);
    assert.equal(x.st.promos.length, before);
    assert.equal((await x.call('/orders', { key: RUN })).orders.find(o => o.session === s.id).voucherHeld, true);
    assert.equal((await x.call('/orders/voucher', { key: RUN, body: { session: s.id } })).status, 403);
    assert.equal((await x.call('/orders/voucher', { key: OWNER, body: { session: s.id } })).order.voucherHeld, false);
    assert.equal((await x.call('/voucher?session=' + s.id)).vouchers.length, 1);
  }
});

test('a voucher deleted in Stripe is not made again', async () => {
  const x = await shop(), s = x.order(['id_gift_voucher-30_light_all_Sam']), first = (await x.call('/voucher?session=' + s.id)).vouchers[0].code;
  x.st.coupons = {}; x.st.promos.length = 0;
  const r = await x.call('/voucher?session=' + s.id);
  assert.deepEqual([r.vouchers[0].code, r.vouchers[0].active], [first, false]);
  assert.equal(Object.keys(x.st.coupons).length + x.st.promos.length, 0);
});

test('checkout takes only the exact products the shop sells, at their own price', async () => {
  const x = await shop(), buy = (product, code) => x.call('/', { body: { items: [{ product, ref: `id_A1_${code}_dark_all_Sam` }] } });
  for (const [p, c] of [['framed-a4', 'framed-a4-x'], ['framed', 'framed-a4'], ['framed-a4', 'framed'], ['mug', 'mug-x'], ['tee-stats', 'tee-map-M'], ['tee-stats', 'tee-stats'], ['voucher-30', 'voucher-30-50'], ['voucher-30', 'voucher-50'], ['card', 'card-x']]) assert.equal((await buy(p, c)).status, 400, c);
  for (const [p, c] of [['poster', 'poster'], ['challenge', 'challenge'], ['mug', 'mug'], ['both', 'both'], ['framed', 'framed'], ['framed-a4', 'framed-a4'], ['tee-stats', 'tee-stats-XXL'], ['tote-map', 'tote-map'], ['coaster', 'coaster-number'], ['card', 'card-stats'], ['voucher-50', 'voucher-50']]) assert.equal((await buy(p, c)).status, 200, c);
  const s = x.order(['id_A1_framed-a4-x_dark_all_Sam']);
  assert.equal((await x.send(s, 1, 'framed-a3')).status, 400);
});

test('a hand-placed order is found however far down Prodigi’s list it is', async () => {
  for (const pageCap of [100, 20]) {
    const x = await shop(), s = x.order([POSTER]); await x.send(s, 1, 'poster'); const seen = await x.look(s);
    Object.assign(x.st, { ignoreFilter: true, pageCap });
    x.st.orders = Array.from({ length: 230 }, (_, i) => ({ id: String(100 + i), merchantReference: 'other-' + i, status: 'shipped' })).concat({ id: '99', merchantReference: 'pi_1', status: 'in_production' });
    const r = await x.approve(s, seen); assert.equal(r.order.prodigi, '99'); assert.equal(x.placed().length, 0);
  }
});

test('approving without the price or files that were shown orders nothing', async () => {
  const x = await shop(), s = x.order([POSTER]); await x.send(s, 1, 'poster'); const seen = await x.look(s);
  for (const bad of [{ total: undefined }, { total: null }, { total: '' }, { total: 'abc' }, { total: 'Infinity' }, { seen: undefined }]) assert.equal((await x.approve(s, seen, bad)).status, 400);
  assert.equal(x.placed().length, 0);
});

test('an order with a home parkrun: no false warning, and a real one when they never ran there', async () => {
  const x = await shop(), dir = mkdtempSync(join(tmpdir(), 'rmg-')), tool = fileURLToPath(new URL('../../tools/orders.py', import.meta.url));
  writeFileSync(join(dir, 'a-poster-dark-career-print.png'), 'x');
  const go = async (home, made, results = 'A1234567') => {
    const s = x.order([`id_${home}_poster_dark_all_Sam`]);
    writeFileSync(join(dir, 'summary.json'), JSON.stringify({ ref: `id_${made}_poster_dark_all_Sam`, id_on_results: results, venues: ['Bushy Park', 'York'], checks: [], files: [{ print: 'a-poster-dark-career-print.png' }] }));
    const r = await new Promise(ok => execFile('python3', ['-I', tool, 'send', '--session', s.id, '--gift', '1', '--out', dir], { env: { ...process.env, RMG_API: x.base, RMG_RUN_KEY: RUN } }, (e, out, err) => ok(e ? 'refused ' + err : out)));
    return [/ready/.test(r), (await x.call('/orders', { key: RUN })).orders.find(o => o.session === s.id).warnings];
  };
  assert.deepEqual(await go('Bushy-Park', 'A1234567'), [true, []]);
  const [ok, warnings] = await go('Poole', 'A1234567'); assert.ok(ok); assert.match(warnings.join(), /Poole.*no finish there/);
  assert.deepEqual(await go('Bushy-Park', 'A1234567', 'A7654321'), [false, []]);
  assert.deepEqual(await go('A1111111', 'A1234567'), [false, []]);
});

test('the order list and its actions need the right key, and the run’s key cannot approve', async () => {
  const x = await shop(), s = x.order([POSTER]);
  for (const key of [undefined, 'wrong', 'x'.repeat(40)]) assert.equal((await x.call('/orders', { key })).status, 401);
  await x.send(s, 1, 'poster');
  const seen = await x.look(s);
  for (const act of ['approve', 'hold', 'done', 'reopen']) assert.equal((await x.call('/orders/' + act, { key: RUN, body: { session: s.id, seen: seen.print.seen, total: seen.print.total } })).status, 403);
  assert.equal((await x.call('/orders/one?session=' + s.id, { key: RUN })).status, 403);
  assert.equal(x.placed().length, 0);
  const list = await x.call('/orders', { key: RUN });
  assert.equal(list.orders[0].address, undefined);
  const weak = await shop({ env: { OWNER_KEY: 'short', RUN_KEY: '' } });
  assert.equal((await weak.call('/orders', { key: 'short' })).status, 401);
  assert.equal((await weak.call('/orders', { key: '' })).status, 401);
});

test('upload, look, approve: one Prodigi order with the right file, address, post and reference', async () => {
  const x = await shop(), s = x.order([POSTER]);
  assert.equal((await x.call('/orders', { key: RUN })).orders[0].status, 'new');
  const up = await x.send(s, 1, 'poster', { checks: [], name_on_results: 'Sam TAYLOR', finishes: 12 });
  assert.equal(up.order.status, 'ready', JSON.stringify(up));
  const seen = await x.look(s);
  assert.equal(seen.print.total, '13.20'); assert.equal(seen.order.address.line1, '1 Test Street');
  assert.match(seen.print.lines[0].picture, /^https:/);
  const r = await x.approve(s, seen);
  assert.equal(r.status, 200, r.error); assert.equal(r.order.status, 'ordered');
  const [p] = x.placed(), b = JSON.parse(p.body);
  assert.equal(b.merchantReference, 'pi_1'); assert.equal(b.shippingMethod, 'budget'); assert.equal(b.submit, true);
  assert.deepEqual(b.recipient, { name: 'Test Buyer', address: { line1: '1 Test Street', townOrCity: 'London', postalOrZipCode: 'N1 1AA', countryCode: 'GB' } });
  assert.equal(b.items[0].sku, 'GLOBAL-FAP-A3'); assert.equal(x.st.assets[b.items[0].assets[0].assetId].length, 70000);
  assert.ok(p.headers['idempotency-key'].length <= 64);
  assert.equal((await x.approve(s, seen)).status, 200);          // pressing again finds the order that's already there
  assert.equal(x.placed().length, 1);
});

test('two taps at once place one order', async () => {
  const x = await shop(), s = x.order([POSTER]); await x.send(s, 1, 'poster');
  const seen = await x.look(s); x.st.slow = 300;
  const r = await Promise.all([x.approve(s, seen), x.approve(s, seen), x.approve(s, seen)]);
  assert.equal(r.filter(a => a.status === 200).length, 1); assert.equal(x.placed().length, 1); assert.equal(x.st.orders.length, 1);
});

test('no clear answer from Prodigi: trying again never orders twice', async () => {
  const x = await shop(), s = x.order([POSTER]); await x.send(s, 1, 'poster');
  const seen = await x.look(s); x.st.orderFails = 'vanish';
  const r = await x.approve(s, seen); assert.equal(r.status, 502); assert.match(r.error, /may or may not/);
  assert.equal((await x.look(s)).order.status, 'unsure');
  assert.equal((await x.send(s, 1, 'poster')).status, 409);
  const again = await x.approve(s, seen);
  assert.equal(again.order.status, 'ordered'); assert.equal(x.st.orders.length, 1);
});

test('a clear refusal orders nothing, shows why, and can be tried again', async () => {
  const x = await shop(), s = x.order([POSTER]); await x.send(s, 1, 'poster');
  const seen = await x.look(s); x.st.orderFails = 'refuse';
  const r = await x.approve(s, seen); assert.match(r.error, /Nothing was ordered.*postalOrZipCode/);
  assert.equal(x.st.orders.length, 0);
  assert.equal((await x.approve(s, seen)).order.status, 'ordered');
});

test('an order already placed by hand in the dashboard is found, not repeated', async () => {
  const x = await shop(), s = x.order([POSTER]); await x.send(s, 1, 'poster');
  const seen = await x.look(s);
  x.st.orders.push({ id: '15025428', merchantReference: 'pi_1', status: 'in_production', shipments: [] });
  const r = await x.approve(s, seen);
  assert.match(r.message, /already at Prodigi/); assert.equal(r.order.prodigi, '15025428'); assert.equal(x.placed().length, 0);
  const t = x.order([POSTER]); x.st.orders.push({ id: '15025429', merchantReference: 'pi_2', status: 'shipped', shipments: [{ trackingUrl: 'https://track.example/1' }] });
  const o = (await x.call('/orders', { key: RUN })).orders.find(q => q.session === t.id);
  assert.deepEqual([o.status, o.stage, o.tracking], ['ordered', 'shipped', 'https://track.example/1']);
});

test('approval stops if the price rose, the files changed, or the payment was refunded', async () => {
  const x = await shop(), s = x.order([POSTER]); await x.send(s, 1, 'poster');
  let seen = await x.look(s); x.st.price = '14.00';
  assert.match((await x.approve(s, seen)).error, /price is now/);
  seen = await x.look(s); await x.send(s, 1, 'poster');
  assert.match((await x.approve(s, seen)).error, /files changed/);
  seen = await x.look(s); s.payment_intent.latest_charge.refunded = true;
  assert.match((await x.approve(s, seen)).error, /refunded/);
  assert.equal(x.placed().length, 0);
});

test('warnings need a tick; a file Prodigi refuses blocks the order', async () => {
  const x = await shop(), s = x.order([POSTER]); await x.send(s, 1, 'poster', { checks: ['The buyer typed "Sam" but the results page says "Jo".'] });
  let seen = await x.look(s);
  assert.match((await x.approve(s, seen)).error, /Tick the box/);
  x.st.validate = { valid: false, status: 'error', issues: [{ message: 'Resolution too low' }] };
  assert.match((await x.approve(s, seen, { checked: true })).error, /Resolution too low/);
  x.st.validate = { valid: true, status: 'valid', issues: [] };
  assert.equal((await x.approve(s, seen, { checked: true })).order.status, 'ordered');
});

test('options are picked in Prodigi’s own words, and it stops when a choice is unclear', async () => {
  const x = await shop(), s = x.order(['id_A1_tee-map-XXL_dark_2026_Sam', 'id_A1_framed-a4_light_all_Sam', 'id_A1_both_dark_all_Sam', 'id_gift_voucher-30_light_all_Sam']);
  await x.send(s, 1, 'tee'); await x.send(s, 2, 'framed-a4'); await x.send(s, 3, 'poster');
  assert.equal((await x.look(s)).order.status, 'new');           // the set's mug is still missing
  await x.send(s, 3, 'mug');
  const seen = await x.look(s); assert.equal(seen.problem, undefined);
  await x.approve(s, seen);
  const items = JSON.parse(x.placed()[0].body).items;
  assert.deepEqual(items.map(i => i.sku), ['GLOBAL-TEE-BC-3001', 'GLOBAL-CFPM-A4', 'GLOBAL-FAP-A3', 'H-MUG-11OZ-BLA']);
  assert.deepEqual(items[0].attributes, { color: 'black', size: '2XL' }); assert.equal(items[0].assets[0].printArea, 'front');
  assert.deepEqual(items[1].attributes, { color: 'natural', mountColor: 'Snow white', mount: '2.4mm', glaze: 'Acrylic / Perspex' });
  const t = x.order(['id_A1_tote-map_dark_all_Sam']); await x.send(t, 1, 'tote');
  const stuck = await x.look(t); assert.match(stuck.problem, /choice of handle/); assert.equal(stuck.print, undefined);
});

test('“remake it” reaches the run and is cleared only when every file is new', async () => {
  const x = await shop(), s = x.order(['id_A1_both_dark_all_Sam']); await x.send(s, 1, 'poster'); await x.send(s, 1, 'mug');
  await x.call('/orders/hold', { key: OWNER, body: { session: s.id, note: 'Wrong Sam' } });
  const o = (await x.call('/orders', { key: RUN })).orders[0]; assert.deepEqual([o.status, o.note], ['held', 'Wrong Sam']);
  await new Promise(r => setTimeout(r, 5));
  assert.equal((await x.send(s, 1, 'poster')).order.status, 'held');
  assert.equal((await x.send(s, 1, 'mug')).order.status, 'ready');
});

test('an order a voucher paid for in full is listed and can be printed', async () => {
  const x = await shop(), s = x.order([POSTER], { session: { payment_status: 'no_payment_required', payment_intent: null, amount_total: 0 } });
  await x.send(s, 1, 'poster'); const seen = await x.look(s);
  assert.equal((await x.approve(s, seen)).order.status, 'ordered');
  assert.equal(JSON.parse(x.placed()[0].body).merchantReference, s.id);
});

test('practice orders with the sandbox key are kept apart from live ones', async () => {
  const x = await shop({ env: { PRODIGI_KEY: 'sandbox_x' } }), s = x.order([POSTER]); await x.send(s, 1, 'poster');
  const r = await x.approve(s, await x.look(s)); assert.match(r.message, /Practice/); assert.equal(r.mode, 'sandbox');
  const db = await x.mf.getD1Database('DB'), rows = (await db.prepare('SELECT mode, status FROM print_orders').all()).results;
  assert.deepEqual(rows, [{ mode: 'sandbox', status: 'ordered' }]);
});

test('a Stripe key that can’t read payments still works, with a warning about refunds', async () => {
  const x = await shop(), s = x.order([POSTER]); x.st.denyPayments = true; s.payment_intent = 'pi_1';
  await x.send(s, 1, 'poster'); const seen = await x.look(s);
  assert.match(seen.order.warnings.join(), /refunded/); assert.match((await x.approve(s, seen)).error, /Tick/);
  assert.equal((await x.call('/orders', { key: OWNER })).orders.length, 1);
});

test('the shop’s checkout is unchanged, and orders stay shut until their keys are set', async () => {
  const x = await shop({ noDb: true, env: { PRODIGI_KEY: '', OWNER_KEY: '', RUN_KEY: '' } });
  const r = await x.call('/', { body: { items: [{ product: 'poster', ref: POSTER, name: 'Sam Taylor' }] } });
  assert.equal(r.url, 'https://checkout.stripe.com/x');
  assert.equal((await x.call('/orders', { key: OWNER })).status, 401);
  assert.equal((await x.call('/')).printing, '');
});

test('voucher.js still matches the drawing code in index.html', () => {
  const site = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
  const mine = readFileSync(new URL('../../voucher.js', import.meta.url), 'utf8').split('\n').slice(2);
  for (const block of mine.join('\n').split(/\n(?=function |const )/)) assert.ok(site.includes(block.trim()), 'differs: ' + block.slice(0, 60));
});
