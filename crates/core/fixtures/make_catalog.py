"""Builds an upgrade fixture: a small catalog that uses every feature, made by a released Core.

Run it with the `ui_core` example built from the release's tag, on Linux:

    git worktree add /tmp/release v0.6.0
    cargo build --release -p galroon-core --example ui_core      # inside /tmp/release
    python3 make_catalog.py /tmp/release/target/release/examples/ui_core catalog-0.6.0

It writes into the fixture folder:
    catalog.sql   text dump of the collection database
    artwork.sql   text dump of the offline artwork library
    device/*.json settings kept beside the database, per device
    answers.json  what the release answers on the main read routes, with the source folders offline and online

Everything goes through the release's own API, with stand-ins on loopback for VNDB and the translation provider,
except the steps in `offline_only` and `finish`, which say why. All names are invented; the one password and the
device tokens are published test values. Nothing is requested from the internet: Core's proxy is a closed port.
"""
import hashlib
import json
import os
import re
import shutil
import sqlite3
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HOME = Path('/tmp/galroon-upgrade-fixture')
NAS = HOME / 'nas'
SOURCE, EXTRA, OLD, NEW, ARCHIVE, HELD = NAS / 'galgame', NAS / 'inbox', NAS / 'old disk', NAS / 'new disk', NAS / 'archive', NAS / 'quarantine'
# A one-pixel PNG.
PIXEL = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
PASSWORD = 'fixture owner password'
# Profile pages count as fresh for a day. A far date keeps both Cores answering from the saved copy.
FRESH = 4102444800

STUDIOS = {'p501': ('Lumiere Soft', 'ルミエールソフト'), 'p502': ('Hoshikuzu Koubou', '星屑工房'), 'p503': ('Clover Garden', 'クローバーガーデン')}
STAFF = {
    's601': ('Aoba Midori', '青葉みどり', 'scenario'),
    's602': ('Kurose Ren', '黒瀬蓮', 'art'),
    's603': ('Hanamori Yui', '花守結衣', 'voice'),
    's604': ('Tsukino Mai', '月野舞', 'voice'),
}
# id, title, latin, studio, released, tags, status, favourite, rating
WORKS = [
    ('v900001', '夏空のアステリズム', 'Natsuzora no Asterism', 'p501', '2019-07-26', ['Romance', 'School', 'Summer'], 'playing', True, 90),
    ('v900002', '硝子の街のソナタ', 'Garasu no Machi no Sonata', 'p502', '2021-11-19', ['Drama', 'Mystery'], 'completed', True, 85),
    ('v900003', 'さよなら、海鳴りの駅', 'Sayonara, Uminari no Eki', 'p501', '2016-02', ['Drama', 'Nakige'], 'backlog', False, None),
    ('v900004', '夜想図書館', 'Yasou Toshokan', 'p503', '2023', ['Fantasy', 'Magic'], 'on_hold', False, 60),
    ('v900005', '星屑クロニクル', 'Hoshikuzu Chronicle', 'p502', '2014-12-24', ['Science Fiction', 'Time Travel'], 'dropped', False, 35),
    ('v900006', '雪待ちカレンダー', 'Yukimachi Calendar', 'p503', '2018-01-26', ['Winter', 'Romance'], 'none', False, None),
    ('v900007', '夏空のアステリズム AFTER', 'Natsuzora no Asterism After', 'p501', '2020-08-14', ['Romance', 'Summer'], 'completed', False, 80),
    ('v900008', '黄昏メロディア', 'Tasogare Melodia', 'p502', '', [], 'backlog', True, None),
]
CHARACTERS = {
    'c701': ('Hoshino Akari', '星野灯', 'v900001', 'main', 's603', 0),
    'c702': ('Amano Shizuku', '天野雫', 'v900001', 'side', 's604', 2),
    'c703': ('Mikage Sayo', '御影紗夜', 'v900002', 'main', 's604', 0),
    'c704': ('Shiomi Nagisa', '汐見渚', 'v900003', 'main', 's603', 0),
}
RELATIONS = {'v900001': [('v900007', 'seq')], 'v900007': [('v900001', 'preq')], 'v900003': [('v900001', 'char')]}


def cover(vid):
    return f'https://t.vndb.org/cv/{vid[-2:]}/{vid[1:]}.jpg'


def picture(url):
    return {'url': url, 'sexual': 0, 'violence': 0}


def work(vid):
    return next(w for w in WORKS if w[0] == vid)


def vn(row):
    vid, title, latin, studio, released, tags = row[:6]
    person = lambda s: {'id': s, 'aid': int(s[1:]), 'name': STAFF[s][0], 'original': STAFF[s][1]}
    return {
        'id': vid, 'title': latin, 'alttitle': title, 'aliases': [f'{latin} Fan Name'], 'titles': [{'title': title, 'latin': latin}],
        'description': f'A fictional introduction of {latin}.\n\nSecond paragraph, with "quotes" and 日本語.', 'released': released or None,
        'image': picture(cover(vid)), 'developers': [{'id': studio, 'name': STUDIOS[studio][0], 'original': STUDIOS[studio][1]}],
        'tags': [{'id': f'g{100 + i}', 'name': t, 'spoiler': 0, 'lie': False} for i, t in enumerate(tags)],
        'staff': [{**person(s), 'role': STAFF[s][2], 'eid': None, 'note': None} for s in ('s601', 's602')],
        'va': [{'staff': person(c[4]), 'note': None, 'character': character(k)} for k, c in CHARACTERS.items() if c[2] == vid],
        'relations': [{'id': r, 'title': work(r)[2], 'relation': kind, 'image': picture(cover(r))} for r, kind in RELATIONS.get(vid, [])],
    }


def character(cid):
    name, original, vid, role, _, spoiler = CHARACTERS[cid]
    return {'id': cid, 'name': name, 'original': original, 'description': f'{name} is invented.', 'image': picture(f'https://t.vndb.org/ch/{cid[-2:]}/{cid[1:]}.jpg'),
            'aliases': [], 'birthday': [4, 7], 'age': 18, 'height': 158, 'blood_type': 'a', 'traits': [], 'vns': [{'id': vid, 'role': role, 'spoiler': spoiler}]}


def fold(s):
    return re.sub(r'[\W_]+', '', s.lower())


def test(f, row):
    if not isinstance(f, list) or not f:
        return True
    if f[0] in ('and', 'or'):
        return (all if f[0] == 'and' else any)(test(x, row) for x in f[1:])
    field, value = f[0], f[2]
    ident = value[2] if isinstance(value, list) else value
    if field == 'id':
        return row['id'] == value
    if field == 'search':
        return fold(value) in fold(row.get('alttitle') or '') + '|' + fold(row.get('title') or '')
    if field in ('staff', 'character', 'developer'):
        return f'"{ident}"' in json.dumps(row)
    if field == 'vn':
        return any(v['id'] == ident for v in row.get('vns', []))
    return True


class Provider(BaseHTTPRequestHandler):
    """VNDB at /kana and an OpenAI-shaped translation provider at /v1."""
    # Automatic matching searches by title; while set, it finds VNDB down and leaves the bindings to this script.
    refuse_search = False

    def log_message(self, *args):
        pass

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers.get('Content-Length') or 0)) or b'{}')
        if self.path.startswith('/v1/'):
            return self.answer({'id': 'fixture', 'object': 'chat.completion', 'model': 'fixture-model', 'created': 1,
                                'choices': [{'index': 0, 'finish_reason': 'stop', 'message': {'role': 'assistant', 'content': '這是虛構的譯文。'}}],
                                'usage': {'prompt_tokens': 1, 'completion_tokens': 1, 'total_tokens': 2}})
        if Provider.refuse_search and '"search"' in json.dumps(body):
            return self.answer({}, 503)
        rows = {
            'vn': [vn(w) for w in WORKS],
            'character': [character(c) for c in CHARACTERS],
            'staff': [{'id': s, 'aid': int(s[1:]), 'name': v[0], 'original': v[1], 'description': 'An invented person.', 'lang': 'ja', 'gender': None,
                       'aliases': [{'aid': int(s[1:]), 'name': v[1], 'latin': v[0], 'ismain': True}], 'extlinks': []} for s, v in STAFF.items()],
            'producer': [{'id': p, 'name': v[0], 'original': v[1], 'description': 'An invented brand.', 'aliases': [], 'lang': 'ja', 'type': 'co', 'extlinks': []} for p, v in STUDIOS.items()],
        }.get(self.path.rsplit('/', 1)[-1], [])
        self.answer({'results': [r for r in rows if test(body.get('filters'), r)], 'more': False})

    def answer(self, value, status=200):
        data = json.dumps(value).encode()
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)


class Core:
    def __init__(self, binary, state, provider, port):
        self.log = open(HOME / 'core.log', 'ab')
        env = {'PATH': os.environ['PATH'], 'HOME': str(HOME), 'GALROON_VNDB_API': provider + '/kana', 'GALROON_DLSITE_API': 'http://127.0.0.1:9',
               'GALROON_STEAM_API': 'http://127.0.0.1:9', 'GALROON_UPDATE_API': 'http://127.0.0.1:9', 'HTTPS_PROXY': 'http://127.0.0.1:9', 'NO_PROXY': '127.0.0.1'}
        self.process = subprocess.Popen([binary, str(state), str(port)], env=env, stdout=subprocess.PIPE, stderr=self.log)
        self.session = json.loads(self.process.stdout.readline())
        for _ in range(200):
            try:
                self.api('/health')
                return
            except urllib.error.URLError:
                time.sleep(0.05)
        raise RuntimeError('Core did not answer')

    def api(self, path, body=None, method=None):
        s = self.session
        request = urllib.request.Request(s['url'] + '/api' + path, method=method, data=None if body is None else json.dumps(body).encode(), headers={
            'Authorization': 'Bearer ' + s['token'], 'X-Galroon-Library': s['library_id'], 'X-Galroon-Device': s['device_id'], 'Origin': 'http://tauri.localhost', 'Content-Type': 'application/json'})
        try:
            with urllib.request.urlopen(request, timeout=60) as r:
                return json.loads(r.read() or b'null')
        except urllib.error.HTTPError as e:
            raise RuntimeError(f"{path}: {e.code} {json.loads(e.read())['error']}") from None

    def settle(self, seconds=90):
        quiet = 0
        for _ in range(seconds * 5):
            busy = [j for j in self.api('/jobs?paged=true')['items'] if j['state'] in ('queued', 'running')]
            quiet = 0 if busy else quiet + 1
            if quiet > 5:
                return
            time.sleep(0.2)
        raise RuntimeError(f'Jobs did not settle: {busy}')

    def revision(self, wid):
        return self.api(f'/works/{wid}')['revision']

    def resource(self, name):
        found = [r for r in self.api('/resources') if r['path'].rsplit('/', 1)[-1] == name]
        assert len(found) == 1, (name, [r['path'] for r in self.api('/resources')])
        return found[0]

    def bind(self, name, wid, release='通常版', role=None):
        r = self.resource(name)
        self.api(f"/resources/{r['id']}/bind", {'work_id': wid, 'release': release, 'revision': r['revision']})
        if role:
            r = self.resource(name)
            self.api('/resource-kinds/apply', {'items': [{'resource_id': r['id'], 'revision': r['revision'], 'work_id': wid, 'role': role}]})
        return r['id']

    def run_plan(self, plan):
        pid = plan['id']
        self.api(f'/plans/{pid}/approve', {'digest': plan['digest']})
        self.api(f'/plans/{pid}/execute', {})
        done = self.api(f'/plans/{pid}')
        assert done['state'] == 'completed', done
        return pid

    def stop(self):
        self.process.terminate()
        self.process.wait()


def request_id():
    return str(uuid.uuid4())


def put(path, content):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(content if isinstance(content, bytes) else content.encode())


# folder or archive on the "NAS", work it belongs to, role
PLACES = [
    ('夏空のアステリズム', 'v900001', 'main'), ('夏空のアステリズム サウンドトラック', 'v900001', 'soundtrack'), ('夏空のアステリズム 特典', 'v900001', 'extra'),
    ('夏空のアステリズム 修正パッチ 1.02', 'v900001', 'patch'), ('夏空のアステリズム セーブデータ', 'v900001', 'save'), ('夏空のアステリズム ドラマCD', 'v900001', 'drama'),
    ('夏空のアステリズム DL版.zip', 'v900001', 'unknown'),
    ('硝子の街のソナタ', 'v900002', 'main'), ('硝子の街のソナタ 特典', 'v900002', 'extra'), ('さよなら、海鳴りの駅.rar', 'v900003', None), ('夜想図書館', 'v900004', 'main'),
    ('星屑クロニクル', 'v900005', None), ('夏空のアステリズム AFTER', 'v900007', 'main'),
]


def fill_folders():
    for name, _, _ in PLACES:
        if name.endswith(('.zip', '.rar')):
            put(SOURCE / name, f'archive {name}')
        else:
            put(SOURCE / name / 'data.bin', f'data of {name}')
            put(SOURCE / name / 'readme.txt', f'{name}\n')
    put(SOURCE / 'Compilation Box' / 'disc1.iso', 'both works')
    put(SOURCE / 'Compilation Box' / 'disc2.iso', 'both works, second disc')
    put(SOURCE / '正体不明の箱' / 'setup.exe', 'nobody knows')
    put(SOURCE / '黄昏メロディア' / 'melodia.bin', 'copy me')
    put(SOURCE / 'backup of 黄昏メロディア' / 'melodia.bin', 'copy me')
    put(SOURCE / '硝子の街のソナタ' / 'opening.mp4', 'opening movie')
    put(SOURCE / '硝子の街のソナタ 特典' / 'opening copy.mp4', 'opening movie')
    put(EXTRA / '新着ゲーム (2026-11)' / 'setup.exe', 'new one')
    put(EXTRA / 'gone later' / 'gone.bin', 'will be missing')
    put(OLD / '古い箱' / 'old.iso', 'moves to a new disk')
    for folder in (ARCHIVE, HELD):
        folder.mkdir(parents=True, exist_ok=True)


def build(core):
    """Everything a person can do through the API. Returns the ids later steps need."""
    api = core.api
    core.api('/context', {'revision': api('/context')['library']['revision'], 'name': 'NAS 收藏 (fixture)'})
    ids = {}
    Provider.refuse_search = True
    for vid, title, latin, studio, released, tags, status, favourite, rating in WORKS[:-1]:
        ids[vid] = wid = api('/works', {'title': title, 'original_title': title, 'vndb_id': vid, 'developer': STUDIOS[studio][1], 'released': released,
                                        'description': vn(work(vid))['description'], 'cover': cover(vid), 'tags': tags, 'aliases': [latin]})['id']
        if status != 'none' or favourite:
            api(f'/works/{wid}', {'revision': core.revision(wid), 'status': status, 'favorite': favourite})
        if rating:
            api('/vndb_sync/rating', {'work_id': wid, 'revision': core.revision(wid), 'rating': rating})
    # A work typed in by hand, without any provider.
    ids['manual'] = manual = api('/works', {'title': '黄昏メロディア'})['id']
    api(f'/works/{manual}', {'revision': core.revision(manual), 'status': 'backlog', 'favorite': True})
    # A status that was taken back keeps its first date.
    api(f"/works/{ids['v900006']}", {'revision': core.revision(ids['v900006']), 'status': 'playing'})
    api(f"/works/{ids['v900006']}", {'revision': core.revision(ids['v900006']), 'status': 'none'})
    api(f"/works/{ids['v900001']}", {'revision': core.revision(ids['v900001']), 'notes': 'ルート順: 灯 → 雫\n特典の「小冊子」は棚の 3 段目。'})
    api(f"/works/{ids['v900002']}", {'revision': core.revision(ids['v900002']), 'title': '硝子の街のソナタ（手動）'})
    # Field provenance: manual values, a field reset to its source, and a chosen source.
    Provider.refuse_search = False
    api(f"/works/{ids['v900004']}/refresh", {'revision': core.revision(ids['v900004'])})
    api(f"/works/{ids['v900004']}/metadata", {'revision': core.revision(ids['v900004']), 'patch': {
        'developer': '手動ブランド', 'aliases': ['夜想', 'Night Library'], 'tags': ['手動タグ', 'Magic'], 'released': '2023-04-28', 'description': '自分で書いた紹介。'}})
    api(f"/works/{ids['v900004']}/metadata", {'revision': core.revision(ids['v900004']), 'reset': ['released'], 'preferences': {'title': 'vndb'}})
    api(f"/works/{manual}/metadata/fetch-source", {'revision': core.revision(manual), 'source': 'vndb', 'id': 'v900008'})
    # A cover chosen from disk.
    uploaded = api(f"/works/{ids['v900005']}/cover", {'data_base64': PIXEL})['url']
    api(f"/works/{ids['v900005']}/metadata", {'revision': core.revision(ids['v900005']), 'patch': {'cover': uploaded}})
    Provider.refuse_search = True

    root = api('/roots', {'path': str(SOURCE), 'label': 'NAS 遊戲'})['id']
    extra = api('/roots', {'path': str(EXTRA), 'label': '新片暫存'})['id']
    for r in (root, extra):
        try:
            api('/scans', {'root_id': r})
        except RuntimeError:
            pass  # The watcher may have started the first scan already.
        core.settle()
    for name, vid, role in PLACES:
        core.bind(name, ids[vid], '初回限定版' if vid == 'v900002' else '通常版', role)
    bonus_of = core.bind('黄昏メロディア', manual, 'DL版')

    # One box shared by two works, with a role in each.
    box = core.resource('Compilation Box')
    second = api('/releases', {'label': 'コンパイル版', 'languages': ['ja', 'zh-Hant'], 'edition_type': 'bundle', 'released_date': '2022-03-25', 'platforms': ['Windows'],
                               'origin': 'official', 'notes': '2 枚組', 'vndb_id': None, 'work_ids': [ids['v900003'], ids['v900007']], 'revision': None})
    release = second['id']
    api(f"/resources/{box['id']}/references", {'revision': box['revision'], 'primary_work_id': ids['v900003'], 'bindings': [
        {'work_id': ids['v900003'], 'release_id': release, 'role': 'main'}, {'work_id': ids['v900007'], 'release_id': release, 'role': 'extra'}]})
    editions = {(e['label'], w): e for e in api('/releases') for w in e.get('work_ids', [])}
    first = editions[('通常版', ids['v900001'])]
    api(f"/releases/{first['id']}", {'label': '通常版 (Windows 10)', 'languages': ['ja'], 'edition_type': 'original', 'released_date': '2019-07-26', 'platforms': ['Windows'],
                                      'origin': 'community', 'notes': '', 'vndb_id': 'r5001', 'work_ids': [ids['v900001']], 'revision': first['revision']})
    api(f"/works/{ids['v900001']}/preferred-edition", {'release_id': first['id'], 'revision': core.revision(ids['v900001'])})

    # Automatic matching, with a clear match, a doubtful one and one nothing fits.
    Provider.refuse_search = False
    put(SOURCE / '雪待ちカレンダー' / 'game.bin', 'matched by name')
    api('/scans', {'root_id': root})
    core.settle()
    api('/matching/start', {})
    core.settle()

    # Regrouping: one file taken out of a resource into its own.
    extras = core.resource('夏空のアステリズム 特典')
    members = api(f"/resources/{extras['id']}/members")
    chosen = {'revision': extras['revision'], 'file_ids': [members['files'][0]['id']], 'target_id': None, 'target_revision': None, 'title': '小冊子スキャン'}
    preview = api(f"/resources/{extras['id']}/regroup/preview", chosen)
    api(f"/resources/{extras['id']}/regroup", {**chosen, 'digest': preview['digest']})

    # Merge and split.
    twin = api('/works', {'title': '星屑クロニクル 重複'})['id']
    api(f'/works/{twin}/merge', {'target_id': ids['v900005'], 'revision': core.revision(twin), 'target_revision': core.revision(ids['v900005'])})
    api(f"/works/{ids['v900002']}/split", {'revision': core.revision(ids['v900002']), 'resources': [core.resource('硝子の街のソナタ 特典')['id']], 'title': '硝子の街のソナタ 特典集'})

    # Tags on works and on people, renamed, removed and merged.
    favourite = api('/custom-tags', {'name': '年度最愛', 'work_ids': [ids['v900001'], ids['v900002']]})['id']
    waiting = api('/custom-tags', {'name': '等中文化', 'work_ids': [ids['v900003']]})['id']
    old = api('/custom-tags', {'name': '舊標籤', 'work_ids': [ids['v900004']]})['id']
    spare = api('/custom-tags', {'name': '重複的', 'work_ids': [ids['v900005']]})['id']

    def tag(tid, action, **more):
        now = next(t for t in api('/custom-tags?include_deleted=true') if t['id'] == tid)
        return api(f'/custom-tags/{tid}', {'revision': now['revision'], 'impact_revision': now.get('impact_revision'), 'request_id': request_id(), 'action': action, **more})
    steps = [(waiting, 'rename', {'name': '等漢化'}), (waiting, 'add', {'work_ids': [ids['v900005'], manual]}), (waiting, 'remove', {'work_ids': [ids['v900005']]}),
             (old, 'delete', {}), (spare, 'merge', {'into': favourite})]
    for tid, action, more in steps:
        tag(tid, action, **more)
    now = next(t for t in api('/custom-tags') if t['id'] == favourite)
    for entity in ('s601', 'p502', 'c701'):
        now = next(t for t in api('/custom-tags') if t['id'] == favourite)
        api(f'/entity-tags/{entity}', {'tag_id': favourite, 'revision': now['revision'], 'assigned': True, 'request_id': request_id()})

    # A list with notes, order and a preferred edition; a deleted one.
    def edit(kind, lid, revision, value):
        return api(f'/{kind}/{lid}', {'request_id': request_id(), 'revision': revision, 'edit': value})
    summer, gone = request_id(), request_id()
    key = lambda vid: {'work_key': f'local:{ids[vid]}' if vid == 'v900001' else f'vndb:{vid}', 'title': work(vid)[1]}
    edit('lists', summer, 0, {'action': 'create', 'name': '夏天要玩的'})
    edit('lists', summer, 1, {'action': 'update', 'name': '夏天要玩的', 'description': '蟬聲、海邊與天台。', 'pinned': True})
    edit('lists', summer, 2, {'action': 'add', 'members': [key('v900001'), key('v900003'), key('v900007'), {'work_key': 'vndb:v999999', 'title': '收藏にない作品'}]})
    entries = api(f'/lists/{summer}')['entries']
    edit('lists', summer, 3, {'action': 'move', 'entry_id': entries[2]['id'], 'position': 1})
    edit('lists', summer, 4, {'action': 'annotate', 'entry_id': entries[0]['id'], 'notes': '先玩本篇', 'preferred_release_id': first['id']})
    edit('lists', gone, 0, {'action': 'create', 'name': '不要了'})
    edit('lists', gone, 1, {'action': 'delete'})
    # Smart lists: rules over tags, year, status and editions, computed once, one turned into a manual list.
    rule = {'kind': 'group', 'join': 'all', 'children': [
        {'kind': 'field', 'predicate': {'field': 'status', 'mode': 'any', 'values': ['playing', 'completed', 'backlog']}},
        {'kind': 'year', 'from': 2010, 'to': 2022, 'include_unknown': True}]}
    smart, broad = request_id(), request_id()
    for lid, name, value in ((smart, '近年想玩', rule), (broad, 'ルミエールの作品', {'kind': 'field', 'predicate': {'field': 'favorite', 'mode': 'any', 'values': ['true']}})):
        edit('smart-lists', lid, 0, {'action': 'save', 'name': name, 'description': '自動更新', 'pinned': lid == smart, 'definition': {
            'schema_version': 1, 'scope': 'collection', 'sort': 'year', 'descending': True, 'rule': value}})
        api(f'/smart-lists/{lid}/compute', {'revision': 1, 'request_id': request_id()})
    results = api(f'/smart-lists/{broad}/results')
    api(f'/smart-lists/{broad}/to-manual', {'snapshot': results['snapshot'], 'expected_total': results['total'], 'name': '喜歡的（快照）', 'request_id': request_id()})
    ids.update(root=root, extra=extra, release=release, first=first['id'], tag=favourite, waiting=waiting, list=summer, smart=smart, broad=broad, twin=twin, box=box['id'], melodia=bonus_of)

    # Saved public pages, then corrections and hidden links on top of them.
    for path in (f'/works/{ids["v900001"]}/exploration?spoilers=true', '/people/s601', '/characters/c701', '/companies/p501'):
        api(path)
    now = api('/vns/v900001/relationship-decisions')
    api('/vns/v900001/relationship-decisions', {'revision': now['revision'], 'request_id': request_id(), 'hidden': {'characters': ['c702'], 'people': ['s602'], 'companies': [], 'works': []}})
    now = api('/vns/v900001/relationship-corrections?spoilers=true')
    correction = {'revision': now['revision'], 'request_id': request_id(), 'corrections': [
        {'id': request_id(), 'replaces': None, 'link': {'key': {'kind': 'staff', 'id': 's604', 'aid': 604, 'role': 'director', 'note': ''}, 'name': 'Tsukino Mai', 'spoiler': 0}},
        {'id': request_id(), 'replaces': {'kind': 'work', 'id': 'v900007', 'relation': 'seq'}, 'link': {'key': {'kind': 'work', 'id': 'v900007', 'relation': 'fan'}, 'name': 'Natsuzora no Asterism After', 'spoiler': 0}}]}
    checked = api('/vns/v900001/relationship-corrections/preview', {'edit': correction, 'spoilers': True})
    api('/vns/v900001/relationship-corrections', {'edit': correction, 'spoilers': True, 'preview_digest': checked['preview_digest']})
    for revision, fields in ((0, {'name': '青葉緑', 'description': '自分で直した紹介。'}), (1, {'name': '青葉翠', 'description': None})):
        api('/entities/s601/field-decisions', {'revision': revision, 'request_id': request_id(), 'fields': fields})

    # A match proposed for review, one refused, and a put-off problem.
    unknown = core.resource('正体不明の箱')
    for i, vid in enumerate(('v900004', 'v900005')):
        now = core.resource('正体不明の箱')
        made = api(f"/resources/{now['id']}/suggestions", {'revision': now['revision'], 'works': [vid], 'query': 'box', 'rationale': '外盒有相同的標誌'})
        if not i:
            api(f"/suggestions/{made['id']}/dismiss", {'revision': now['revision']})
    issue = next((i for i in api('/issues')['items'] if i.get('resource_id') == unknown['id'] and i['category'] == 'matching'), None)
    if issue:
        api(f"/issues/{issue['id']}", {'revision': issue['revision'], 'state': 'deferred'})

    # A source moved to another disk; its files stay unverified until the next scan.
    disk = api('/roots', {'path': str(OLD), 'label': '舊硬碟'})['id']
    try:
        api('/scans', {'root_id': disk})
    except RuntimeError:
        pass
    core.settle()
    api(f'/roots/{disk}/watch', {'revision': api(f'/roots/{disk}/watch')['revision'], 'enabled': False, 'exclude': []})
    OLD.rename(NEW)
    found = api(f'/roots/{disk}/remap/preview', {'path': str(NEW)})
    api(f'/roots/{disk}/remap', {'path': str(NEW), 'digest': found['digest']})

    # Moves: one done, one done and undone, one only reviewed; a duplicate put in quarantine and another brought back.
    plan = lambda name: api('/plans/organize', {'resource_id': core.resource(name)['id'], 'destination': str(ARCHIVE)})
    ids['plan_done'] = core.run_plan(plan('夜想図書館'))
    ids['plan_undone'] = core.run_plan(plan('さよなら、海鳴りの駅.rar'))
    ids['plan_undo'] = core.run_plan(api(f"/plans/{ids['plan_undone']}/undo", {}))
    ids['plan_draft'] = plan('星屑クロニクル')['id']
    check = api('/duplicates', {'root_id': root})['job_id']
    core.settle()
    groups = api(f'/duplicate-checks/{check}')['groups']
    ids['check'] = check
    def hold(name):
        files = next(g for g in groups if any(name in f['path'] for f in g['files']))['files']
        copy, keep = sorted(files, key=lambda f: name not in f['path'])
        return core.run_plan(api('/quarantine', {'file_id': copy['id'], 'retained_id': keep['id'], 'destination': str(HELD)}))
    hold('backup of')
    hold('opening copy')
    core.run_plan(api(f"/quarantine/{next(q['id'] for q in api('/quarantine') if 'opening copy' in q['original'])}/restore", {}))

    # A copy to the archive folder, finished.
    box = core.resource('正体不明の箱')
    review = api(f"/resources/{box['id']}/acquire-preview")
    (HOME / 'copies').mkdir(exist_ok=True)
    api('/acquire', {'resource_id': box['id'], 'destination': str(HOME / 'copies'), 'extract': False, 'file_ids': [f['id'] for f in review['files']], 'manifest_digest': review['manifest_digest']})
    core.settle()

    api(f'/roots/{extra}/watch', {'revision': api(f'/roots/{extra}/watch')['revision'], 'enabled': False, 'exclude': ['*.tmp', 'incomplete']})
    (EXTRA / 'gone later' / 'gone.bin').unlink()
    api('/scans', {'root_id': extra})
    core.settle()

    # Devices, translations and backups.
    api('/access/setup', {'password': PASSWORD})
    ids['devices'] = []
    for name, mode in (('客廳的電腦', 'bypass'), ('助理', 'suggest'), ('不用了的筆電', 'read')):
        code = api('/access/pairing', {'name': name, 'permission': mode})
        paired = api('/access/pair', {'code': code['code'], 'name': name})
        ids['devices'].append((name, hashlib.sha256(paired['token'].encode()).hexdigest()))
    api(f"/access/devices/{next(d['id'] for d in api('/access/devices') if d['name'] == '不用了的筆電')}/revoke", {})
    api('/translation/settings', {'provider': 'openai', 'base_url': core.provider + '/v1', 'model': 'fixture-model', 'target_language': 'zh-TW', 'api_key': 'fixture-key'})
    api(f"/translations/work/{ids['v900001']}", {'source_text': vn(WORKS[0])['description'], 'lang': 'zh-TW'})
    api('/translations/character/c701', {'source_text': 'Hoshino Akari is invented.', 'lang': 'zh-TW'})
    api('/translation/settings', {'base_url': 'http://127.0.0.1:9/v1', 'clear_api_key': True})
    (HOME / 'backups').mkdir(exist_ok=True)
    api('/backups', {'destination': str(HOME / 'backups'), 'mode': 'portable'})
    api('/backups/schedule', {'enabled': True, 'destination': str(HOME / 'backups'), 'frequency': 'weekly', 'minute_utc': 1110, 'weekday': 6, 'keep': 5, 'mode': 'portable', 'artwork': True})
    core.settle()
    return ids


def offline_only(c, ids):
    """Rows that only a real account or a crash can produce."""
    subject = lambda sid, name: json.dumps({'id': sid, 'name': name, 'name_cn': name, 'date': '2019-07-26', 'summary': '虛構', 'tags': [], 'images': {'large': f'https://lain.bgm.tv/pic/cover/l/{sid}.jpg'}}, ensure_ascii=False)
    # Bangumi has a fixed address and needs an account.
    c.executemany('INSERT INTO bangumi_links(work_id,subject_id,base_status,imported,hidden) VALUES(?,?,?,?,?)', [(ids['v900001'], 800001, 3, 0, 0), (ids['v900002'], 800002, 2, 1, 1)])
    c.executemany('INSERT INTO bangumi_remote VALUES(?,?,?)', [(800001, 3, subject(800001, '夏空のアステリズム')), (800002, 2, subject(800002, '硝子の街のソナタ')), (800003, 1, subject(800003, 'まだない作品'))])
    c.execute('INSERT INTO bangumi_ignored VALUES(800003)')
    c.execute("INSERT INTO bangumi_vndb VALUES(?,'review','[]',1750000000)", [ids['v900005']])
    # So does the VNDB list; its client also has a fixed address.
    c.executemany('INSERT INTO vndb_sync_links(work_id,subject_id,base_status,base_rating,hidden) VALUES(?,?,?,?,?)', [(ids['v900001'], 900001, 1, 90, 0), (ids['v900002'], 900002, 2, 85, 1)])
    remote = lambda vid: json.dumps({'id': vid, 'title': work(vid)[2], 'description': None, 'image': picture(cover(vid)), 'released': work(vid)[4]})
    c.executemany('INSERT INTO vndb_sync_remote VALUES(?,?,?,?)', [(900001, 1, 90, remote('v900001')), (900002, 2, 85, remote('v900002'))])
    c.execute('INSERT INTO vndb_sync_ignored VALUES(900099)')
    # A Core that lost power in the middle of a scan and of a move.
    c.execute("INSERT INTO jobs(id,kind,state,spec,processed,discovered,current_path,message,created,updated) SELECT 'job-cut-short','scan','running',spec,2,5,'夜想図書館','',created+1,updated+1 FROM jobs WHERE kind='scan' ORDER BY created LIMIT 1")
    c.executemany("INSERT INTO frontier VALUES('job-cut-short',?,?)", [('', 'done'), ('夜想図書館', 'running'), ('星屑クロニクル', 'pending')])
    c.execute("INSERT INTO plans(id,kind,state,items,digest,created,approved) SELECT 'plan-cut-short',kind,'executing',items,digest,created+1,1750000000 FROM plans WHERE id=?", [ids['plan_draft']])


def finish(c, ids):
    """Published values in place of secrets, and dates that do not run out."""
    c.execute("DELETE FROM settings WHERE key='local_token'")
    for name, digest in ids.pop('devices'):
        token = {'客廳的電腦': 'fixture-desktop-token', '助理': 'fixture-assistant-token', '不用了的筆電': 'fixture-revoked-token'}[name]
        assert c.execute('UPDATE sessions SET token_hash=? WHERE token_hash=?', [hashlib.sha256(token.ljust(72, '-').encode()).hexdigest(), digest]).rowcount == 1
    c.execute('DELETE FROM access_attempts')
    for key, value in c.execute("SELECT key,value FROM settings WHERE key LIKE 'exploration.%'").fetchall():
        page = json.loads(value)
        page['fetched_at'] = FRESH
        c.execute('UPDATE settings SET value=? WHERE key=?', [json.dumps(page, ensure_ascii=False), key])
    assert not c.execute('SELECT 1 FROM pragma_foreign_key_check').fetchone()


def dump(source, target):
    """`iterdump` leaves out PRAGMA user_version, which decides whether a migration runs."""
    c = sqlite3.connect(source)
    version = c.execute('PRAGMA user_version').fetchone()[0]
    lines = [line for line in c.iterdump() if line not in ('BEGIN TRANSACTION;', 'COMMIT;')]
    text = 'PRAGMA foreign_keys=OFF;\nBEGIN TRANSACTION;\n' + '\n'.join(lines) + f'\nPRAGMA user_version={version};\nCOMMIT;\n'
    target.write_text(text, encoding='utf-8', newline='\n')
    c.close()


# The answers are taken from a Core whose background work has nothing to do, so that they stay the same between runs.
QUIET = [
    "UPDATE settings SET value='0' WHERE key='auto_match_enabled'",
    f"UPDATE collection_downloads SET retry_at={FRESH}",
    'UPDATE source_watch SET enabled=0',
]


def restore(text, target):
    c = sqlite3.connect(target)
    c.executescript(text)
    c.close()


def query(**q):
    return '/collection?limit=5&query=' + urllib.parse.quote(json.dumps(q, ensure_ascii=False))


def routes(ids):
    sorts = ['title', 'added', 'newest', 'oldest', 'status_changed', 'rating']
    paths = {f'collection sorted by {s}': query(sort=s) for s in sorts}
    paths.update({
        'collection search original': query(query='アステリズム'), 'collection search alias': query(query='night library'), 'collection search nothing': query(query='存在しない'),
        'collection status': query(status='completed'), 'collection favourites': query(status='favorite'), 'collection in Chinese': query(sort='title', titleMode='original', locale='zh-TW'),
        'collection tag': query(filters={'tag': f"custom:{ids['tag']}"}), 'collection without tag': query(filters={'excludedTags': [f"custom:{ids['tag']}"], 'tags': ['value:romance']}),
        'collection studio': query(filters={'studio': 'value:星屑工房'}), 'collection year': query(filters={'year': 'value:2019'}), 'collection language': query(filters={'language': 'value:ja'}),
        'collection bonus hidden': query(filters={'hideBonusOnly': True}), 'collection favourite filter': query(filters={'favorites': True}),
        **{f'collection {a}': query(filters={'availability': a}) for a in ('has_resources', 'available', 'missing', 'unverified', 'offline', 'unknown', 'no_resources')},
        'works': '/works', 'editions': '/releases', 'dashboard': '/dashboard', 'sources': '/roots', 'watch': f"/roots/{ids['extra']}/watch", 'resources': '/resources',
        'resources page': '/resources/page?limit=50', 'kind suggestions': '/resource-kinds/suggestions', 'jobs': '/jobs?paged=true', 'plans': '/plans', 'batch': '/plans/organize/batch',
        'quarantine': '/quarantine', 'duplicates': f"/duplicate-checks/{ids['check']}", 'issues': '/issues', 'deferred issues': '/issues?state=deferred', 'suggestions': '/suggestions',
        'tags': '/custom-tags?include_deleted=true', 'tag summary': '/custom-tags?summary=true', 'lists': '/lists?include_deleted=true', 'list': f"/lists/{ids['list']}",
        'smart lists': '/smart-lists', 'smart list': f"/smart-lists/{ids['smart']}", 'smart results': f"/smart-lists/{ids['smart']}/results", 'smart results two': f"/smart-lists/{ids['broad']}/results",
        'person': '/people/s601', 'character': '/characters/c701', 'company': '/companies/p501', 'reference work': '/vns/v900001/exploration?spoilers=true',
        'relationship decisions': '/vns/v900001/relationship-decisions', 'relationship history': '/vns/v900001/relationship-history', 'corrections': '/vns/v900001/relationship-corrections?spoilers=true',
        'correction history': '/vns/v900001/relationship-corrections/history?spoilers=true', 'entity fields': '/entities/s601/field-decisions', 'entity history': '/entities/s601/field-history',
        'entity tags': '/entity-tags/s601', 'manual works': '/entities/s604/manual-works', 'backups': '/backups', 'backup schedule': '/backups/schedule', 'devices': '/access/devices',
        'translation settings': '/translation/settings', 'character translation': '/translations/character/c701?lang=zh-TW', 'matching': '/matching', 'timeline': '/timeline', 'context': '/context',
    })
    for name in ('v900001', 'v900002', 'v900003', 'v900004', 'v900005', 'manual', 'twin'):
        for part in ('', '/assets', '/metadata', '/edition-options'):
            paths[f'work {name}{part}'] = f'/works/{ids[name]}{part}'
    paths['work exploration'] = f"/works/{ids['v900001']}/exploration"
    paths['work translation'] = f"/translations/work/{ids['v900001']}?lang=zh-TW"
    paths['work related tags'] = f"/works/{ids['v900001']}/related-tags"
    paths['resource history'] = f"/resources/{ids['box']}/matching-history"
    paths['resource members'] = f"/resources/{ids['box']}/members"
    return paths


def ask(core, paths):
    """Each route's answer. Collection pages follow their cursor to the end; all but one keep only the works' ids."""
    out = {}
    for name, path in paths.items():
        pages, at = [], path
        while at:
            try:
                page = core.api(at)
            except RuntimeError as error:
                page = {'refused': str(error).split(': ', 1)[1].split(' ', 1)[1]}
            after = None
            if path.startswith('/collection'):
                after = page.get('next')
                page['next'] = bool(after)
                if name != 'collection sorted by added':
                    page['items'] = [w['id'] for w in page['items']]
            pages.append(page)
            at = path + '&before=' + urllib.parse.quote(after) if after else None
        out[name] = {'path': path, 'pages': pages}
    return out


def write_answers(target, answers):
    """One route per line, and for the online run only what differs from the offline one."""
    lines = []
    for mode in ('offline', 'online'):
        rows = [f'  {json.dumps(n, ensure_ascii=False)}: {json.dumps(v, ensure_ascii=False)}' for n, v in answers[mode].items() if mode == 'offline' or v != answers['offline'][n]]
        lines.append(f' "{mode}": {{\n' + ',\n'.join(rows) + '\n }')
    head = ''.join(f' {json.dumps(k)}: {json.dumps(answers[k], ensure_ascii=False)},\n' for k in ('nas', 'home', 'quiet', 'ids'))
    target.write_text('{\n' + head + ',\n'.join(lines) + '\n}\n', encoding='utf-8', newline='\n')


def main(binary, target):
    shutil.rmtree(HOME, ignore_errors=True)
    HOME.mkdir(parents=True)
    fill_folders()
    server = ThreadingHTTPServer(('127.0.0.1', 0), Provider)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    provider = f'http://127.0.0.1:{server.server_port}'
    state = HOME / 'state'
    Core.provider = provider
    core = Core(binary, state, provider, 14861)
    try:
        ids = build(core)
    finally:
        core.stop()
    c = sqlite3.connect(state / 'library.sqlite', isolation_level=None)
    triggers = c.execute("SELECT name,sql FROM sqlite_schema WHERE type='trigger'").fetchall()
    offline_only(c, ids)
    finish(c, ids)
    assert triggers == c.execute("SELECT name,sql FROM sqlite_schema WHERE type='trigger'").fetchall()
    c.close()

    target.mkdir(parents=True, exist_ok=True)
    shutil.rmtree(target / 'device', ignore_errors=True)
    (target / 'device').mkdir()
    dump(state / 'library.sqlite', target / 'catalog.sql')
    dump(state / 'artwork-library.sqlite', target / 'artwork.sql')
    for file in sorted(state.glob('*.json')):
        # The repository refuses files called device.json, which are private outside a fixture.
        (target / 'device' / file.name.replace('device.json', 'identity.json')).write_bytes(file.read_bytes())
    answers = {'ids': ids, 'nas': str(NAS), 'home': str(HOME), 'quiet': QUIET}
    paths = routes(ids)
    Provider.refuse_search = True
    for mode in ('offline', 'online'):
        again = HOME / mode
        again.mkdir()
        restore((target / 'catalog.sql').read_text(encoding='utf-8'), again / 'library.sqlite')
        quiet = sqlite3.connect(again / 'library.sqlite', isolation_level=None)
        for statement in QUIET:
            assert quiet.execute(statement).rowcount
        quiet.close()
        restore((target / 'artwork.sql').read_text(encoding='utf-8'), again / 'artwork-library.sqlite')
        for file in (target / 'device').iterdir():
            shutil.copy(file, again / file.name.replace('identity.json', 'device.json'))
        if mode == 'offline':
            NAS.rename(HOME / 'unplugged')
        core = Core(binary, again, provider, 14862)
        try:
            answers[mode] = ask(core, paths)
        finally:
            core.stop()
        if mode == 'offline':
            (HOME / 'unplugged').rename(NAS)
    write_answers(target / 'answers.json', answers)
    server.shutdown()
    print({f.name: f.stat().st_size for f in target.iterdir()})


if __name__ == '__main__':
    main(sys.argv[1], Path(sys.argv[2]))
