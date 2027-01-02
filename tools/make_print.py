"""Make the print file(s) and email previews for one Run Milestone Gifts order.

Usage:
  python3 -I tools/make_print.py --site <folder with stats.html and geo.json> --results <results.txt> --ref <order reference> --out <folder>

results.txt is the text of the runner's parkrun results page ("All results"), as copied or read from the page.
The order reference is Stripe's client_reference_id, e.g. id_A1234567_mug_dark_all_Sam-Taylor.

Writes to --out:
  <name>-<product>-<colour>-<year>-print.png   the file to upload to Prodigi (two for the poster + mug set;
                                                for a card, the whole folded card laid flat, 6120 x 2160;
                                                framed posters, t-shirts, totes and coasters at Prodigi's exact
                                                print-area size)
  <same>-preview.jpg                            a smaller copy to email the buyer (for a card, just its front)
  summary.json                                  what was made, plus checks to look at before emailing
Exit code 0 = made; 1 = could not read the results or the reference; 2 = setup problem.

Gift vouchers (reference like id_gift_voucher-30_light_all_Sam-Taylor) need no results:
  python3 -I tools/make_print.py --site <folder> --ref <reference> --code <Stripe promotion code> --expires "31 December 2027" --out <folder>
"""
import argparse, base64, json, os, shutil, subprocess, sys, tempfile, threading, http.server, functools, io

FONT_HOME = os.path.expanduser('~/.rmg-fonts')
FONTS = [('Barlow', 'barlow', [400, 500, 600]), ('Barlow Condensed', 'barlow-condensed', [600, 700, 800])]


def ensure_fonts():
    probe = os.path.join(FONT_HOME, 'node_modules/@fontsource/barlow-condensed/files/barlow-condensed-latin-700-normal.woff2')
    if not os.path.exists(probe):
        os.makedirs(FONT_HOME, exist_ok=True)
        subprocess.run(['npm', 'install', '--silent', '--prefix', FONT_HOME, '@fontsource/barlow', '@fontsource/barlow-condensed'], check=True)


def serve(folder):
    class Quiet(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a): pass
    handler = functools.partial(Quiet, directory=folder)
    srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv


VOUCHER_JS = r"""
async ([ref, code, expires, exact]) => {
  const parts = String(ref).trim().split('_');
  const amount = +(parts[2] || '').split('-')[1];
  if (!amount) return { error: 'Not a voucher reference: ' + ref };
  const name = String(exact || '').trim() || parts.slice(5).join(' ').replace(/-/g, ' ').trim().replace(/(^|\s)[a-z]/g, c => c.toUpperCase());
  const cv = document.createElement('canvas'); drawVoucherArt(cv, amount, name, 'light', 1, { code, expires });
  const k = 1400 / cv.width, pv = document.createElement('canvas'); pv.width = 1400; pv.height = Math.round(cv.height * k);
  const g = pv.getContext('2d'); g.drawImage(cv, 0, 0, pv.width, pv.height);
  const base = ['voucher', amount, (name.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'gift')].join('-');
  return { ref, product: 'Gift voucher £' + amount, name_on_voucher: name, code, expires,
           files: [{ print: base + '.png', preview: base + '-preview.jpg', w: cv.width, h: cv.height, png: cv.toDataURL('image/png'), jpg: pv.toDataURL('image/jpeg', 0.9) }] };
}
"""

# Prodigi's folded 7x5 card (CLASSIC-GRE-FEDR-7X5-BLA) takes one 6120 x 2160 px image (300 dpi): two 10x7" spreads,
# each with 30 px bleed all round, side by side with a cut between them. Left to right, as in Prodigi's template:
#   outside spread: Outer Rear | Outer Front      inside spread: Inside Front | Inner Back
# The front design (1500 x 2100, the card's trimmed size) goes on the Outer Front panel. The outside is filled with the
# design's background colour so the bleed matches; the rear carries a small shop name; the inside is left white to write on.
CARD_JS = r"""
function drawCardSpread(cv, front, skin) {
  const B = 30, PW = 1500, PH = 2100, HALF = 2 * PW + 2 * B;            // 3060
  cv.width = 2 * HALF; cv.height = PH + 2 * B;                          // 6120 x 2160
  const g = cv.getContext('2d');
  g.fillStyle = PRINT_GROUND[skin === 'dark' ? 'dark' : 'light']; g.fillRect(0, 0, HALF, cv.height);
  g.fillStyle = '#FFFFFF'; g.fillRect(HALF, 0, HALF, cv.height);
  g.drawImage(front, B + PW, B, PW, PH);                                  // Outer Front
  g.fillStyle = skin === 'dark' ? '#8A918D' : '#6B756F';                  // Outer Rear: small shop name near the foot
  g.font = '500 34px Barlow'; g.textAlign = 'center'; g.textBaseline = 'alphabetic';
  g.fillText(SHOP.brand.toUpperCase().split('').join(String.fromCharCode(8202)), B + PW / 2, B + PH - 150);
  g.font = '400 30px Barlow';
  g.fillText('runmilestonegifts.co.uk', B + PW / 2, B + PH - 100);
}

/* Put artwork on a canvas the exact size of a Prodigi print area, so Prodigi doesn't stretch or crop it.
   fill: background colour (null = transparent). top: true = top-aligned (chest print), else centred.
   The art is drawn at its own size (300 dpi) unless it doesn't fit, then scaled down to fit. */
function fitToPrintArea(cv, art, W, H, fill, top) {
  cv.width = W; cv.height = H;
  const g = cv.getContext('2d');
  if (fill) { g.fillStyle = fill; g.fillRect(0, 0, W, H); }
  const k = Math.min(1, W / art.width, H / art.height), w = Math.round(art.width * k), h = Math.round(art.height * k);
  g.drawImage(art, Math.round((W - w) / 2), top ? 0 : Math.round((H - h) / 2), w, h);
}
// Prodigi print areas (300 dpi), read from the Prodigi dashboard on 2 Dec 2026.
const PRINT_AREA = {
  tee: [4606, 5787],    // GLOBAL-TEE-BC-3001, front, same for every size; 3000 x 3600 art prints 10 x 12 in at the top
  tote: [3188, 3188],   // H-BAG-LTOTE; the tall t-shirt art is scaled to the bag's height and centred
  coaster: [1251, 1251], // H-COAST-1PK; the 1200 x 1200 art centred, with its background colour as bleed
  // Framed with a mount: the print area is the mount's window, which is narrower than A3/A4 (about 5:8, not 1:1.414).
  // The whole poster is fitted to its width and the poster's background colour fills the strips above and below.
  framedA3: [2385, 3825], // GLOBAL-CFPM-A3
  framedA4: [1594, 2622]  // GLOBAL-CFPM-A4
};
"""

# The reference carries the buyer's typed name with everything but letters and digits turned into hyphens, so
# "Anne-Marie O'Brien" arrives as Anne-Marie-O-Brien and "Zoë" as Zoe. printName puts the hyphens, apostrophes and
# accents back from the results page when the letters are the same; the buyer's capitals win (McDonald stays McDonald).
NAME_JS = r"""
const nameKey = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]/g, '').toLowerCase();
function printName(typed, official) {
  typed = tidyName(String(typed || '')).replace(/(^|\s)[a-z]/g, c => c.toUpperCase());
  if (!official || !nameKey(typed) || nameKey(typed) !== nameKey(official)) return typed;
  const letters = typed.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]/g, '');
  let i = 0, out = '';
  for (const ch of String(official).normalize('NFC')) {
    const base = ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    if (/^[A-Za-z0-9]$/.test(base)) { const t = letters[i++]; out += t === t.toUpperCase() ? ch.toUpperCase() : ch.toLowerCase(); }
    else out += ch;
  }
  return out.replace(/\s+/g, ' ').trim();
}
"""

JS = r"""
async ([text, ref, exact, head, layout, word]) => {
  for (let i = 0; i < 100 && !state.geo; i++) await new Promise(r => setTimeout(r, 100));
  const parts = String(ref).trim().split('_');
  if (parts.length < 5) return { error: 'That does not look like an order reference: ' + ref };
  const refName = parts.slice(5).join('_').replace(/-/g, ' ').trim();
  const refId = parts[1];
  const p = parseResults(text);
  if (!p.runs.length) return { error: 'No results found in the results text.' };
  loadOwn(text, '', p.id || null);
  const parsedName = state.data.name;
  // exact = the name exactly as the buyer typed it (Stripe metadata name_N), when the run has it
  if (String(exact || '').trim()) state.data.name = String(exact).trim();
  else if (refName) state.data.name = printName(refName, parsedName);
  render();
  const note = applyRef(ref);
  const pr = product(), skin = state.skin, name = state.data.name;
  const o = { geo: state.geo, word: SHOP.word, footer: 'Made with ' + SHOP.brand };
  if (word) o.word = [word.replace(/s$/i, ''), word];   // e.g. PARKRUNS instead of FINISHES
  if (head) o.head = head; if (layout) o.layout = layout;   // one-year t-shirts and totes only
  const files = [];
  // shown: what the buyer's preview shows, if not the print file itself (a folded card's preview is just its front).
  const make = (what, draw, shown) => {
    const cv = document.createElement('canvas'); draw(cv);
    const base = [slug(name).toLowerCase() || 'runner', what, skin, current.year || 'career'].join('-');
    const src = shown || cv;
    const k = Math.min(1, 1400 / Math.max(src.width, src.height));
    const pv = document.createElement('canvas'); pv.width = Math.round(src.width * k); pv.height = Math.round(src.height * k);
    const g = pv.getContext('2d'); g.fillStyle = skin === 'dark' && (pr.art === 'tee' || pr.art === 'clear') ? '#1B1C1F' : '#ffffff'; g.fillRect(0, 0, pv.width, pv.height); g.drawImage(src, 0, 0, pv.width, pv.height);
    files.push({ print: base + '-print.png', preview: base + '-preview.jpg', w: cv.width, h: cv.height,
                 png: cv.toDataURL('image/png'), jpg: pv.toDataURL('image/jpeg', 0.86) });
  };
  // Draw the art once, then fit it to Prodigi's print area; the buyer's preview shows the art itself.
  const fitted = (what, drawArt, area, fill, top) => {
    const art = document.createElement('canvas'); drawArt(art);
    make(what, cv => fitToPrintArea(cv, art, area[0], area[1], fill, top), art);
  };
  const drawP = cv => drawPoster(cv, current, name, skin, 3508 / POSTER.w, o);
  const framedArea = parts[2] === 'framed-a4' ? PRINT_AREA.framedA4 : pr.id === 'framed' ? PRINT_AREA.framedA3 : null;
  if (framedArea) fitted(parts[2] === 'framed-a4' ? 'framed-a4' : 'framed-a3', drawP, framedArea, (SKINS[skin] || SKINS.light).ground, false);
  else if (pr.art.indexOf('poster') >= 0) make('poster', drawP);
  if (pr.art.indexOf('mug') >= 0) make('mug', cv => drawMug(cv, current, name, skin, 1, o));
  if (pr.art === 'card') {
    const front = document.createElement('canvas'); drawCardArt(front, curView(), current, name, skin, 1, o);
    make('card-' + curView(), cv => drawCardSpread(cv, front, skin), front);
  }
  if (pr.art === 'coaster') fitted('coaster-' + curView(), cv => drawCoasterArt(cv, curView(), current, name, skin, 1, o),
                                   PRINT_AREA.coaster, PRINT_GROUND[skin === 'dark' ? 'dark' : 'light'], false);
  if (pr.art === 'challenge') make('challenge', cv => drawChallengePoster(cv, current, name, skin, 3508 / POSTER.w, o));
  if (pr.art === 'tee') fitted(pr.id + '-' + curView(), cv => drawTeeArt(cv, curView(), current, name, skin, 1, o),
                               pr.id === 'tote' ? PRINT_AREA.tote : PRINT_AREA.tee, null, pr.id !== 'tote');
  if (pr.art === 'clear') make(pr.id + '-' + curView(), cv => drawClearArt(cv, curView(), current, name, skin, 1, o));
  const runs = current.count != null ? current.count : state.data.runs.length;
  const dates = state.data.runs.map(r => r.t).filter(Boolean).sort((x, y) => x - y).map(t => new Date(t).toISOString().slice(0, 10));
  return {
    ref, note, product: pr.label, design: isPanel(pr.id) ? DESIGN_NAMES[curView()] : null, colour: skin,
    design_in_ref: isPanel(pr.id) ? (parts[2].split('-')[1] || null) : null, design_drawn: isPanel(pr.id) ? curView() : null,
    covers: current.year || 'whole career', year_in_ref: +parts[4] || null, name_on_print: name, name_on_results: parsedName,
    id_in_ref: refId, id_on_results: p.id || null, venues: [...new Set(state.data.runs.map(r => r.event))], finishes: runs, first: dates[0] || null, last: dates[dates.length - 1] || null,
    files
  };
}
"""


def is_id(runner):
    import re
    return bool(re.fullmatch(r'A?\d{2,9}', str(runner or ''), re.I))


def been_to(home, venues):
    """Whether one of the venues is the home parkrun in the reference, which is what the buyer typed with hyphens for spaces."""
    import re, unicodedata
    def key(v):
        t = ''.join(c for c in unicodedata.normalize('NFD', str(v or '')) if not unicodedata.combining(c)).lower()
        return re.sub(r'-?parkrun$', '', re.sub(r'[^a-z0-9]+', '-', t).strip('-')[:60])
    return bool(key(home)) and key(home) in {key(v) for v in venues}


def home_warning(home):
    return f"The buyer gave {str(home).replace('-', ' ')} as the home parkrun, but these results have no finish there."


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--site', required=True)
    ap.add_argument('--results')
    ap.add_argument('--name', default='', help='the name to print, exactly as the buyer typed it (optional; overrides the name in the reference)')
    ap.add_argument('--head', default='', help='headline for a one-year t-shirt or tote, e.g. "2026 PARKRUNS" (optional)')
    ap.add_argument('--word', default='', help='plural word to print instead of FINISHES, e.g. PARKRUNS (optional)')
    ap.add_argument('--layout', default='', choices=['', 'dates', 'mapdates', 'big'], help='layout for a one-year t-shirt or tote: dates = every date and venue; mapdates = the same under a map; big = the number over the venues (optional)')
    ap.add_argument('--code', default='')
    ap.add_argument('--expires', default='')
    ap.add_argument('--ref', required=True)
    ap.add_argument('--out', required=True)
    a = ap.parse_args()
    try:
        ensure_fonts()
        from playwright.sync_api import sync_playwright
    except Exception as e:
        print('Setup problem:', e); sys.exit(2)
    voucher = a.ref.split('_')[2].startswith('voucher-') if a.ref.count('_') >= 4 else False
    if not voucher and not a.results:
        print('--results is needed for everything except gift vouchers'); sys.exit(1)
    text = '' if voucher else open(a.results, encoding='utf-8').read()
    os.makedirs(a.out, exist_ok=True)
    tmp = tempfile.mkdtemp()
    for f in ('stats.html', 'geo.json'):
        shutil.copy(os.path.join(a.site, f), tmp)
    os.symlink(os.path.join(FONT_HOME, 'node_modules'), os.path.join(tmp, 'node_modules'))
    srv = serve(tmp)
    port = srv.server_address[1]
    css = ''.join(f"@font-face{{font-family:'{fam}';font-weight:{w};font-style:normal;src:url(http://127.0.0.1:{port}/node_modules/@fontsource/{pkg}/files/{pkg}-latin-{w}-normal.woff2) format('woff2');}}"
                  for fam, pkg, ws in FONTS for w in ws)
    chrome = shutil.which('google-chrome') or shutil.which('chromium')
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path=chrome, args=['--no-sandbox']) if chrome else p.chromium.launch()
        page = b.new_page(viewport={'width': 1280, 'height': 900})
        errs = []
        page.on('pageerror', lambda e: errs.append(str(e)))
        page.route('**/fonts.googleapis.com/**', lambda r: r.fulfill(status=200, content_type='text/css', body=css))
        page.route('**/cloudflareinsights.com/**', lambda r: r.abort())
        page.goto(f'http://127.0.0.1:{port}/stats.html#admin')
        page.evaluate("Promise.all([document.fonts.load('800 100px \"Barlow Condensed\"'), document.fonts.load('700 100px \"Barlow Condensed\"'), document.fonts.load('600 100px \"Barlow Condensed\"'), document.fonts.load('500 40px Barlow'), document.fonts.load('600 40px Barlow'), document.fonts.load('400 40px Barlow')])")
        page.add_script_tag(content=CARD_JS)
        page.add_script_tag(content=NAME_JS)
        res = page.evaluate(VOUCHER_JS, [a.ref, a.code or 'RMG-XXXX-XXXX', a.expires or '', a.name]) if voucher else page.evaluate(JS, [text, a.ref, a.name, a.head, a.layout, a.word])
        b.close()
    srv.shutdown()
    if res.get('error'):
        print(res['error']); sys.exit(1)
    checks = []
    # An order gives either the runner's parkrun ID or, more often, their home parkrun.
    has_id = not voucher and is_id(res['id_in_ref'])
    if not voucher and not has_id and not been_to(res['id_in_ref'], res['venues']):
        checks.append(home_warning(res['id_in_ref']))
    if has_id and res['id_on_results'] and res['id_in_ref'].upper().lstrip('A') != str(res['id_on_results']).upper().lstrip('A'):
        checks.append(f"The order says parkrun ID {res['id_in_ref']} but these results are for {res['id_on_results']}.")
    def words(v):  # letters only, accents off, split on anything else: "Anne-Marie O'BRIEN" -> anne, marie, o, brien
        import re, unicodedata
        t = ''.join(c for c in unicodedata.normalize('NFD', str(v or '')) if not unicodedata.combining(c)).lower()
        return set(w for w in re.split(r'[^a-z0-9]+', t) if len(w) > 1)
    a_words = words(res.get('name_on_print')); b_words = words(res.get('name_on_results'))
    if not voucher and res['name_on_results'] and not (a_words & b_words):
        checks.append(f"The buyer typed \"{res['name_on_print']}\" but the results page says \"{res['name_on_results']}\".")
    if not voucher and res.get('design_in_ref') and res['design_in_ref'] != res.get('design_drawn'):
        checks.append(f"The order asks for design \"{res['design_in_ref']}\" but the tool doesn't know it (it knows stats, map = tour, number = varsity), so it drew \"{res['design_drawn']}\".")
    if not voucher and res.get('year_in_ref') and res['covers'] != res['year_in_ref']:
        checks.append(f"The order is for {res['year_in_ref']} only, but these results have no finishes in that year, so it drew the whole career.")
    if errs:
        checks.append('Page errors while drawing: ' + '; '.join(errs))
    out_files = []
    for f in res.pop('files'):
        open(os.path.join(a.out, f['print']), 'wb').write(base64.b64decode(f['png'].split(',')[1]))
        open(os.path.join(a.out, f['preview']), 'wb').write(base64.b64decode(f['jpg'].split(',')[1]))
        out_files.append({'print': f['print'], 'preview': f['preview'], 'pixels': f"{f['w']} x {f['h']}"})
    res['files'] = out_files
    res['checks'] = checks
    json.dump(res, open(os.path.join(a.out, 'summary.json'), 'w'), indent=2, ensure_ascii=False)
    print(json.dumps(res, indent=2, ensure_ascii=False))


if __name__ == '__main__':
    main()
