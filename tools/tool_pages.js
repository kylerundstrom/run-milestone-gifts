/* The two free tools on the site. build_pages.js wraps these in the same header, footer and styles as the gift pages.
   Each has: file, title, h1, desc, lede, html, script (runs in the visitor's browser), items (gifts shown under it) and faq. */
'use strict';
const plainLetter = n => n.normalize('NFD').replace(/[\u0300-\u036f]/g, '').charAt(0).toUpperCase();

/* Words and lists worked out from the venue list, so they stay right when geo.json changes. */
function alphabetFacts(venues, asOf) {
  const uk = {}, abroad = {};
  for (const [name, , , country] of venues) { const l = plainLetter(name); ((country === 'United Kingdom' ? uk : abroad)[l] = (country === 'United Kingdom' ? uk : abroad)[l] || []).push([name, country]); }
  const letters = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'], n = l => (uk[l] || []).length;
  const sorted = letters.filter(l => n(l)).sort((a, b) => n(b) - n(a)), rare = letters.filter(l => n(l) && n(l) <= 10), none = letters.filter(l => !n(l));
  const total = letters.reduce((a, l) => a + n(l), 0), max = n(sorted[0]);
  return { total, sorted, none, n, html: `
  <section class="wrap">
    <h2>How many UK parkruns start with each letter</h2>
    <p class="lede">${sorted[0]} is the easiest letter, with ${max}. ${sorted[1]} has ${n(sorted[1])}. Nothing in the UK starts with ${none.join(' or ')}.</p>
    <ol class="bars">${letters.map(l => `<li><b>${l}</b><span><i style="width:${(n(l) / max * 100).toFixed(1)}%"></i></span><em>${n(l)}</em></li>`).join('')}</ol>
    <p class="sub">${total} UK parkruns, including Jersey, Guernsey and the Isle of Man where they have one. 5k events only. List from ${asOf}.</p>
    <h2>The hard letters</h2>
    <dl class="rare">${rare.map(l => `<div><dt>${l}</dt><dd>${uk[l].map(v => v[0]).sort((a, b) => a.localeCompare(b)).join(' · ').replace(/&/g, '&amp;')}</dd></div>`).join('')}
      <div><dt>Z</dt><dd>None in the UK. The Netherlands has ${abroad.Z.filter(v => v[1] === 'Netherlands').map(v => v[0].replace(', ', ' in ')).join(', ')}. Poland, Germany, Australia and South Africa have some too.</dd></div>
      <div><dt>X</dt><dd>${abroad.X ? abroad.X.map(v => v[0] + ', ' + v[1]).join('; ') : 'None anywhere on our list, so most people leave it out and call 25 letters the full set.'}</dd></div></dl>
  </section>` };
}

const ALPHABET = {
  file: 'parkrun-alphabet.html', title: 'parkrun Alphabet: Find Your Nearest for Every Letter', h1: 'parkrun alphabet finder',
  desc: 'Type your home parkrun and see the nearest one for every letter, A to Z, with distances and a map. Tick off the letters you’ve done. Free, no sign-up.',
  lede: 'Type your home parkrun to see the nearest one for every letter. Tap the letters you’ve already done to see what’s left.',
  html: `
  <section class="wrap tool" id="tool">
    <label for="home">Your home parkrun</label>
    <div class="row"><input id="home" type="text" list="venues" autocomplete="off" placeholder="Start typing, e.g. Bushy Park" maxlength="60"><datalist id="venues"></datalist><button class="btn" id="go" type="button">Find them</button></div>
    <p class="err" id="msg" role="status"></p>
    <div id="out" hidden>
      <p class="tally" id="tally" aria-live="polite"></p>
      <div class="split"><div class="tiles" id="tiles"></div><div class="mapbox"><canvas id="map" width="720" height="760" role="img" aria-label="Map of the nearest parkrun for each letter"></canvas><p class="sub" id="key"></p></div></div>
      <p><button class="btn quiet" id="copy" type="button">Copy a link to my list</button> <span class="sub" id="copied" role="status"></span></p>
      <p class="sub">Distances are in a straight line, so the drive is longer. Events move and pause: check the event’s own page before you travel. We don’t store what you type; it’s kept in the link.</p>
    </div>
  </section>`,
  script: `(function () {
  var $ = function (i) { return document.getElementById(i); }, V = [], LAND = [], home = null, done = {}, near = {};
  var key = function (n) { return n.normalize('NFD').replace(/[\\u0300-\\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, ''); };
  var letter = function (n) { return n.normalize('NFD').replace(/[\\u0300-\\u036f]/g, '').charAt(0).toUpperCase(); };
  var miles = function (a, b) { var r = Math.PI / 180, x = Math.sin((b[1] - a[1]) * r / 2), y = Math.sin((b[2] - a[2]) * r / 2); return 7917.5 * Math.asin(Math.sqrt(x * x + Math.cos(a[1] * r) * Math.cos(b[1] * r) * y * y)); };
  var el = function (t, c, s) { var e = document.createElement(t); if (c) e.className = c; if (s != null) e.textContent = s; return e; };
  function work() {
    near = {};
    V.forEach(function (v) {
      var l = letter(v[0]); if (!/[A-Z]/.test(l)) return;
      var d = miles(home, v), o = near[l] = near[l] || [];
      o.push({ v: v, d: d, uk: v[3] === 'United Kingdom' });
    });
    var ukHome = home[3] === 'United Kingdom';
    Object.keys(near).forEach(function (l) {
      // from a UK home, stay in the UK when the letter exists there
      var o = near[l], uk = o.filter(function (x) { return x.uk; });
      near[l] = (ukHome && uk.length ? uk : o).sort(function (a, b) { return a.d - b.d; }).slice(0, 2);
    });
  }
  function save() { try { history.replaceState(null, '', '#from=' + encodeURIComponent(home[0]) + (Object.keys(done).length ? '&done=' + Object.keys(done).sort().join('') : '')); } catch (e) {} }
  function draw() {
    var box = $('tiles'), L = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split(''), all = L.filter(function (l) { return near[l]; }), left = all.filter(function (l) { return !done[l]; });
    box.textContent = '';
    L.forEach(function (l) {
      var o = near[l];
      if (!o) { var x = el('div', 'tile none'); x.append(el('b', '', l), el('span', '', 'No parkrun starts with ' + l)); box.append(x); return; }
      var b = el('button', 'tile' + (done[l] ? ' on' : '')); b.type = 'button'; b.setAttribute('aria-pressed', !!done[l]);
      var s = el('span'); s.append(el('strong', '', o[0].v[0] + (o[0].uk ? '' : ', ' + o[0].v[3])), el('small', '', done[l] ? 'Done' : (o[0].d < 0.5 ? 'Your home parkrun' : Math.round(o[0].d).toLocaleString('en-GB') + (Math.round(o[0].d) === 1 ? ' mile' : ' miles')) + (o[1] ? ' · then ' + o[1].v[0] + ', ' + Math.round(o[1].d).toLocaleString('en-GB') : '')));
      b.append(el('b', '', l), s);
      b.onclick = function () { if (done[l]) delete done[l]; else done[l] = 1; save(); draw(); var again = box.querySelectorAll('.tile')[L.indexOf(l)]; if (again) again.focus(); };
      box.append(b);
    });
    var far = left.slice().sort(function (a, b) { return near[b][0].d - near[a][0].d; })[0], next = left.slice().sort(function (a, b) { return near[a][0].d - near[b][0].d; })[0];
    $('tally').textContent = (all.length - left.length) + ' of ' + all.length + ' letters done. ' + (left.length ? 'Nearest to go: ' + near[next][0].v[0] + ' (' + next + '). Furthest: ' + near[far][0].v[0] + ' (' + far + ').' : 'That’s the whole alphabet.');
    map(all);
  }
  function map(all) {
    var c = $('map'), g = c.getContext('2d'), W = c.width, H = c.height, cs = getComputedStyle(document.documentElement), col = function (n) { return cs.getPropertyValue(n).trim(); };
    // Centred on home and wide enough for most of the letters; the far ones sit on the edge, pointing the way.
    var ukL = all.filter(function (l) { return near[l][0].uk; }), ds = ukL.map(function (l) { return near[l][0].d; }).sort(function (a, b) { return a - b; });
    var R = Math.max(8, ds[Math.floor(ds.length * 0.8)] * 1.12), k = Math.cos(home[1] * Math.PI / 180), s = (W / 2 - 24) / (R / 69.1), X = function (lo) { return W / 2 + (lo - home[2]) * s * k; }, Y = function (la) { return H / 2 - (la - home[1]) * s; };
    g.clearRect(0, 0, W, H); g.fillStyle = col('--line');
    LAND.forEach(function (p) { g.beginPath(); for (var i = 0; i < p.length; i += 2) g[i ? 'lineTo' : 'moveTo'](X(p[i]), Y(p[i + 1])); g.fill(); });
    var placed = ukL.map(function (l) {
      var v = near[l][0].v, x = X(v[2]), y = Y(v[1]), t = Math.min(1, (W / 2 - 26) / Math.max(1, Math.abs(x - W / 2)), (H / 2 - 26) / Math.max(1, Math.abs(y - H / 2)));
      return { l: l, x: W / 2 + (x - W / 2) * t, y: H / 2 + (y - H / 2) * t, far: t < 1 };
    });
    // nudge circles apart so every letter can be read
    for (var n = 0; n < 60; n++) placed.forEach(function (a, i) { placed.slice(i + 1).forEach(function (b) { var dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1, o = (40 - d) / 2; if (o > 0) { if (d === 1) dx = 1; a.x -= dx / d * o; a.y -= dy / d * o; b.x += dx / d * o; b.y += dy / d * o; } }); });
    placed.forEach(function (q) {
      q.x = Math.max(22, Math.min(W - 22, q.x)); q.y = Math.max(22, Math.min(H - 22, q.y));
      g.beginPath(); g.arc(q.x, q.y, 18, 0, 7); g.fillStyle = done[q.l] ? '#DDF235' : col('--panel'); g.fill(); g.setLineDash(q.far ? [4, 4] : []); var me = near[q.l][0].v === home; g.strokeStyle = col(me ? '--link' : '--ink'); g.lineWidth = me ? 7 : 2; g.stroke(); g.setLineDash([]);
      g.fillStyle = done[q.l] ? '#12211B' : col('--ink'); g.font = '700 24px "Barlow Condensed", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(q.l, q.x, q.y + 1);
    });
    $('key').textContent = 'Thick green ring: home. Dashed ring: further away, in that direction. Close ones are nudged apart so you can read them.';
  }
  function start(name) {
    var k = key(name), hit = V.filter(function (v) { return key(v[0]) === k; })[0] || (k.length > 3 && V.filter(function (v) { return v[3] === 'United Kingdom' && key(v[0]).indexOf(k) === 0; })[0]);
    if (!hit) { $('msg').textContent = name.trim() ? 'We don’t know that one. Pick it from the list as you type.' : 'Type your home parkrun first.'; return; }
    $('msg').textContent = ''; home = hit; $('home').value = hit[0]; $('out').hidden = false; work(); save(); draw();
  }
  $('go').onclick = function () { start($('home').value); };
  $('home').addEventListener('keydown', function (e) { if (e.key === 'Enter') start($('home').value); });
  $('copy').onclick = function () { navigator.clipboard.writeText(location.href.split('?')[0].split('#')[0] + location.hash).then(function () { $('copied').textContent = 'Copied.'; }, function () { $('copied').textContent = 'Copy the address at the top of your browser instead.'; }); };
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { if (home) draw(); });
  fetch('venues.json').then(function (r) { if (!r.ok) throw 0; return r.json(); }).then(function (d) {
    V = d.venues.map(function (v) { return [v[0], v[1], v[2], d.countries[v[3]]]; }); LAND = d.land;
    var f = document.createDocumentFragment(); V.slice().sort(function (a, b) { return a[0].localeCompare(b[0]); }).forEach(function (v) { var o = document.createElement('option'); o.value = v[0]; f.append(o); }); $('venues').append(f);
    var h = new URLSearchParams(location.hash.slice(1)); (h.get('done') || '').toUpperCase().replace(/[A-Z]/g, function (l) { done[l] = 1; }); if (h.get('from')) start(h.get('from'));
  }).catch(function () { $('msg').textContent = 'The list of parkruns didn’t load. Refresh the page to try again.'; });
})();`,
  items: [
    ['challenge', '#p/challenge', 'parkrun-challenge-poster', 'Your alphabet on a poster', 'We look up your results and fill in a tile for every letter you’ve done, with the parkrun that ticked it off.'],
    ['tee-map', '#p/tee-map', 'parkrun-t-shirt-tour', 'Tour t-shirt', 'Every parkrun you’ve been to, listed like tour dates under a map.']],
  faq: [['What is the parkrun alphabet?', 'An unofficial challenge: do a parkrun starting with every letter of the alphabet. There’s no order and no time limit. People who finish it are often called alphabeteers.'], ['Is there a parkrun starting with Z in the UK?', 'No. The nearest ones are in the Netherlands, which is why the last letter usually means a weekend away.'], ['Is there one starting with X?', 'No, so most people leave X out.'], ['Is this made by parkrun?', 'No. Run Milestone Gifts is an unofficial fan project, not affiliated with or endorsed by parkrun. For event details, go to <a href="https://www.parkrun.org.uk/events/">parkrun’s own event pages</a>.']]
};

const MILESTONE = {
  file: 'parkrun-milestone-calculator.html', title: 'parkrun Milestone Calculator: When Is Your 50th or 100th?', h1: 'When will I hit my parkrun milestone?',
  desc: 'Put in how many parkruns you’ve done and how often you go, and see the Saturday you’ll reach 25, 50, 100, 250, 500 or 1,000. Add it to your calendar.',
  lede: 'Put in how many you’ve done and how often you go. You’ll get the Saturday each milestone lands on.',
  html: `
  <section class="wrap tool" id="tool">
    <div class="row">
      <div><label for="n">parkruns done so far</label><input id="n" type="number" inputmode="numeric" min="0" max="999" value="43"></div>
      <div><label for="rate">How often you go</label><select id="rate"><option value="1">Every Saturday</option><option value="0.75">3 weeks in 4</option><option value="0.5">Every other week</option><option value="0.25">About once a month</option></select></div>
    </div>
    <p class="err" id="msg" role="status"></p>
    <ol class="dates" id="dates" aria-live="polite"></ol>
    <p><button class="btn quiet" id="ics" type="button">Add the next one to my calendar</button></p>
    <p class="sub">Counts Saturdays from the next one. It doesn’t know about cancellations, or the extra events some parkruns hold on Christmas Day and New Year’s Day.</p>
  </section>`,
  script: `(function () {
  var $ = function (i) { return document.getElementById(i); }, M = [25, 50, 100, 250, 500, 1000], DAY = 864e5, next = null;
  var t = new Date(), today = Date.UTC(t.getFullYear(), t.getMonth(), t.getDate()), first = today + ((6 - new Date(today).getUTCDay() + 7) % 7 || 7) * DAY;
  var say = function (d) { return new Date(d).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }); };
  function run() {
    var n = Math.floor(+$('n').value), r = +$('rate').value, out = $('dates'); out.textContent = ''; next = null;
    if ($('n').value === '' || !(n >= 0 && n < 1000)) { $('msg').textContent = 'Put in a number from 0 to 999.'; $('ics').hidden = true; return; }
    $('msg').textContent = '';
    M.filter(function (m) { return m > n; }).forEach(function (m, i) {
      var d = first + (Math.ceil((m - n) / r) - 1) * 7 * DAY, li = document.createElement('li'), b = document.createElement('b'), s = document.createElement('span'), e = document.createElement('em');
      b.textContent = m.toLocaleString('en-GB'); s.textContent = say(d); e.textContent = (m - n) + ' to go'; li.append(b, s, e); out.append(li); if (!i) next = { m: m, d: d };
    });
    $('ics').hidden = !next;
  }
  $('ics').onclick = function () {
    var f = function (d) { return new Date(d).toISOString().slice(0, 10).replace(/-/g, ''); }, name = 'parkrun number ' + next.m;
    var ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Run Milestone Gifts//Milestone calculator//EN', 'BEGIN:VEVENT', 'UID:parkrun-' + next.m + '-' + f(next.d) + '@runmilestonegifts.co.uk', 'DTSTAMP:' + new Date().toISOString().replace(/[-:]|\\.\\d+/g, ''), 'DTSTART;VALUE=DATE:' + f(next.d), 'DTEND;VALUE=DATE:' + f(next.d + DAY), 'SUMMARY:' + name, 'END:VEVENT', 'END:VCALENDAR', ''].join('\\r\\n');
    var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([ics], { type: 'text/calendar' })); a.download = name.replace(/ /g, '-') + '.ics'; document.body.append(a); a.click(); a.remove();
  };
  $('n').oninput = $('rate').onchange = run; run();
})();`,
  items: [
    ['mug', '#p/mug', 'parkrun-100-mug', 'A mug with the number on', 'Their finish count on a race number, with their stats and map round the rest.'],
    ['tee-number', '#p/tee-number', 'parkrun-100-t-shirt', 'Varsity t-shirt', 'The milestone in big outlined numbers, with their name arched over it.'],
    ['poster', '#p/poster', 'parkrun-100-poster', 'Poster of every finish', 'Every week, every time and a map, up to the milestone.']],
  faq: [['What are the parkrun milestones?', '25, 50, 100, 250, 500 and 1,000. They count finishes, and volunteering has its own.'], ['When should I order a milestone gift?', 'Once the milestone result is published, usually the same day. We build the design from the results on the day we make it, so a gift ordered too early would show the number before.'], ['How do I have something to give on the day?', 'Give a <a href="parkrun-gift-voucher.html">gift voucher</a>. We email it, usually by the next morning, and they choose the gift once the result is in.'], ['Is this made by parkrun?', 'No. Run Milestone Gifts is an unofficial fan project, not affiliated with or endorsed by parkrun.']]
};
const TOOL_CSS = `
.tool label { display: block; font-weight: 600; margin-bottom: 5px; }
.tool input, .tool select { font: 400 18px/1.2 var(--body); color: var(--ink); background: var(--panel); border: 1px solid var(--ink-2); border-radius: 10px; padding: 11px 12px; min-height: 48px; width: 100%; }
.row { display: flex; flex-wrap: wrap; gap: 12px; max-width: 620px; } .row > div, .row > input { flex: 1 1 220px; }
.btn.quiet { background: var(--panel); color: var(--ink); font-size: 16px; }
.err { color: var(--ink); font-weight: 600; min-height: 1.5em; margin: 8px 0; }
.tally { font: 700 24px/1.2 var(--display); }
.split { display: grid; gap: 18px; align-items: start; } @media (min-width: 900px) { .split { grid-template-columns: 1.5fr 1fr; } .mapbox { position: sticky; top: 12px; } }
.split canvas { width: 100%; height: auto; display: block; border: 1px solid var(--line); border-radius: 12px; margin-bottom: 6px; }
[hidden] { display: none !important; }
.tiles { display: grid; gap: 8px; grid-template-columns: repeat(auto-fill, minmax(min(100%, 260px), 1fr)); margin-bottom: 14px; }
.tile { display: flex; align-items: center; gap: 12px; text-align: left; font: inherit; color: var(--ink); background: var(--panel); border: 1px solid var(--line); border-radius: 12px; padding: 8px 12px; min-height: 60px; }
button.tile { cursor: pointer; } button.tile:hover { border-color: var(--ink); } button.tile:focus-visible { outline: 3px solid var(--link); outline-offset: 2px; }
.tile b { flex: none; width: 34px; font: 800 34px/1 var(--display); text-align: center; } .tile strong, .tile small { display: block; line-height: 1.25; } .tile small { color: var(--ink-2); font-size: 14px; }
.tile.on { background: var(--hi); color: var(--on-hi); border-color: var(--ink); } .tile.on small { color: var(--on-hi); } .tile.none { color: var(--ink-2); }
.bars { list-style: none; padding: 0; display: grid; gap: 3px; max-width: 620px; } .bars li { display: flex; align-items: center; gap: 10px; } .bars b { width: 20px; font: 700 20px/1 var(--display); } .bars span { flex: 1; } .bars i { display: block; height: 16px; background: var(--link); border-radius: 0 4px 4px 0; } .bars em { width: 34px; font-style: normal; font-size: 15px; color: var(--ink-2); }
.rare { max-width: 46em; } .rare div { display: flex; gap: 14px; padding: 8px 0; border-bottom: 1px solid var(--line); } .rare dt { flex: none; width: 24px; font: 800 26px/1 var(--display); } .rare dd { margin: 0; }
.dates { list-style: none; padding: 0; max-width: 620px; } .dates li { display: flex; align-items: baseline; gap: 14px; padding: 10px 0; border-bottom: 1px solid var(--line); } .dates b { width: 74px; font: 800 34px/1 var(--display); } .dates span { flex: 1; } .dates em { font-style: normal; color: var(--ink-2); font-size: 15px; } .dates li:first-child { font-weight: 600; }`;
module.exports = { ALPHABET, MILESTONE, TOOL_CSS, alphabetFacts };
