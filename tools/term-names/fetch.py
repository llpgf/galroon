"""Compares crates/core/src/translation/terms.tsv with VNDB: names that are new, renamed or gone.

    python3 tools/term-names/fetch.py

Asks VNDB's API for every tag and trait (about 70 requests). RULES.md says how names are translated.
"""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import json
import time
import sys
import urllib.request

TABLE = Path(__file__).resolve().parents[2] / 'crates/core/src/translation/terms.tsv'


def page(kind, number):
    fields = 'id,name' + (',group_name' if kind == 'trait' else ',category')
    body = {'filters': [], 'fields': fields, 'results': 100, 'page': number, 'sort': 'id'}
    request = urllib.request.Request(
        'https://api.vndb.org/kana/' + kind,
        json.dumps(body).encode(),
        {'Content-Type': 'application/json', 'User-Agent': 'galroon-term-names'},
    )
    for wait in (3, 6, 12, None):
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                return json.load(response)
        except OSError:
            if wait is None:
                raise
            time.sleep(wait)


def everything(kind):
    found, at, more = [], 1, True
    with ThreadPoolExecutor(3) as pool:
        while more:
            for answer in pool.map(lambda number: page(kind, number), range(at, at + 3)):
                found += answer['results']
                more = answer['more']
            at += 3
    return found


ours = {row[0]: row[1] for row in (line.split('\t') for line in TABLE.read_text(encoding='utf-8').splitlines())}
theirs = {term['id']: term for kind in ('tag', 'trait') for term in everything(kind)}
# Old work pages have ids and names but no category. Keep this fallback in sync with the snapshot.
ero = sorted(k for k, t in theirs.items() if t.get('category') == 'ero')
categories = TABLE.with_name('ero.txt')
if '--update-categories' in sys.argv:
    categories.write_text(''.join(k + '\n' for k in ero), encoding='utf-8')
elif categories.read_text(encoding='utf-8').splitlines() != ero:
    print('VNDB categories have changed. Review and rerun with --update-categories.')
for id, term in theirs.items():
    where = term.get('group_name') or term.get('category') or ''
    if id not in ours:
        print('new', id, term['name'], where, sep='\t')
    elif ours[id] != term['name']:
        print('renamed', id, f"{ours[id]} -> {term['name']}", where, sep='\t')
for id in ours.keys() - theirs.keys():
    print('gone', id, ours[id], sep='\t')
print(len(theirs), 'names on VNDB,', len(ours), 'here')
