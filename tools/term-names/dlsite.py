"""Check Japanese genre names from the four DLsite sections used by Core."""
from pathlib import Path
import html
import re
import urllib.request

table = Path(__file__).resolve().parents[2] / 'crates/core/src/translation/store-tags.tsv'
ours = {line.split('\t')[0].removeprefix('n:') for line in table.read_text(encoding='utf-8').splitlines()}
genres = set()
for site in ('maniax', 'home', 'pro', 'soft'):
    with urllib.request.urlopen(f'https://www.dlsite.com/{site}/genre/list', timeout=30) as response:
        page = response.read().decode()
    names = re.findall(r'works/genre/=/genre/\d+">([^<]+)<span class="number">', page)
    if not names:
        raise SystemExit(f'No genre names found on {site}. Check the page format.')
    genres.update(html.unescape(name.strip()) for name in names)
print(len(genres), 'distinct DLsite genres,', len(genres - ours), 'missing')
for name in sorted(genres - ours):
    print(name)
