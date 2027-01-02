"""Talk to the checkout service about paid orders: what's new, and hand over print files for Kyle to approve.

  python3 -I tools/orders.py list [--days 21]                       every paid order and where it's up to (JSON)
  python3 -I tools/orders.py send --session cs_... --gift 1 --out <folder make_print wrote>
  python3 -I tools/orders.py voucher --session cs_...                the order's voucher codes, made if they weren't yet (JSON)

Nothing here can place an order: that needs Kyle's own key, on runmilestonegifts.co.uk/orders.html.
The key comes from the environment variable RMG_RUN_KEY. Without it a placeholder is sent, which a cloud environment's
saved network secret replaces on the way out.
"""
import argparse, importlib.util, json, os, re, sys, urllib.error, urllib.parse, urllib.request

_spec = importlib.util.spec_from_file_location('make_print', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'make_print.py'))
_mp = importlib.util.module_from_spec(_spec); sys.dont_write_bytecode = True; _spec.loader.exec_module(_mp)
is_id, been_to, home_warning = _mp.is_id, _mp.been_to, _mp.home_warning

API = os.environ.get('RMG_API', 'https://hello-world-noisy-brook-c2cb.kyle-rundstrom.workers.dev')
PAGE = 'https://runmilestonegifts.co.uk/orders.html'


def call(path, query, data=None, headers=None):
    req = urllib.request.Request(API + path + '?' + urllib.parse.urlencode(query), data=data, method='POST' if data is not None else 'GET',
                                 headers={'Authorization': 'Bearer ' + os.environ.get('RMG_RUN_KEY', 'set-by-the-network-secret'), 'User-Agent': 'rmg-orders', **(headers or {})})
    try:
        with urllib.request.urlopen(req, timeout=300) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:
        try:
            why = json.load(e).get('error')
        except Exception:
            why = None
        sys.exit(f'The checkout service refused ({e.code}): {why or e.reason}')
    except urllib.error.URLError as e:
        sys.exit(f'Could not reach the checkout service: {e.reason}')


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest='do', required=True)
    sub.add_parser('list').add_argument('--days', type=int, default=21)
    s = sub.add_parser('send'); s.add_argument('--session', required=True); s.add_argument('--gift', type=int, required=True); s.add_argument('--out', required=True)
    sub.add_parser('voucher').add_argument('--session', required=True)
    a = ap.parse_args()
    if a.do == 'list':
        print(json.dumps(call('/orders', {'days': a.days}), indent=2, ensure_ascii=False)); return
    if a.do == 'voucher':
        print(json.dumps(call('/voucher', {'session': a.session}), indent=2, ensure_ascii=False)); return

    summary = json.load(open(os.path.join(a.out, 'summary.json'), encoding='utf-8'))
    order = next((o for o in call('/orders', {'days': 120})['orders'] if o['session'] == a.session), None)
    gift = next((g for g in (order or {}).get('gifts', []) if g['gift'] == a.gift), None)
    if not gift or not gift['parts']:
        sys.exit('That order has no printed gift with that number.')
    theirs, ours = gift['ref'].split('_'), summary['ref'].split('_')
    if gift['ref'] != summary['ref'] and len(theirs) > 2 and theirs[2:] == ours[2:] and not is_id(theirs[1]) and is_id(ours[1]):
        # The order gave a home parkrun and the run put in the ID it found, so check the home parkrun here instead.
        if str(summary.get('id_on_results') or '').upper().lstrip('A') != ours[1].upper().lstrip('A'):
            sys.exit('The results used are not for the parkrun ID in the reference.')
        if not been_to(theirs[1], summary.get('venues') or []):
            summary['checks'] = (summary.get('checks') or []) + [home_warning(theirs[1])]
    elif gift['ref'] != summary['ref']:
        sys.exit(f"These files were made for {summary['ref']}, but gift {a.gift} in the order is {gift['ref']}.")
    files = {}
    for part in gift['parts']:
        hit = [f['print'] for f in summary['files'] if re.search(rf'-{re.escape(part)}(-[a-z]+)?-(light|dark)-(career|\d{{4}})-print\.png$', f['print'])]
        if len(hit) != 1:
            sys.exit(f'Expected one print file for "{part}" in {a.out}, found {len(hit)}.')
        files[part] = os.path.join(a.out, hit[0])
    facts = urllib.parse.quote(json.dumps({k: summary.get(k) for k in ('name_on_print', 'name_on_results', 'finishes', 'first', 'last', 'covers', 'design', 'colour', 'checks')}, ensure_ascii=False))
    for part, path in files.items():
        with open(path, 'rb') as f:
            d = call('/orders/file', {'session': a.session, 'item': a.gift, 'part': part}, f, {'Content-Type': 'image/png', 'Content-Length': str(os.path.getsize(path)), 'X-Facts': facts})
        print('Uploaded', part)
    print(f"Order is now: {d['order']['status']}" + (' (practice mode)' if d['mode'] != 'live' else ''))
    if d['order']['status'] == 'ready':
        print(f'Kyle can approve it at {PAGE}#{a.session}')


if __name__ == '__main__':
    main()
