"""Offline integration scenario. Real HTTP, SQLite, exports and two disposable users."""
import io
import json
import os
import secrets
import socket
import subprocess
import tempfile
import time
import urllib.error
import urllib.request
import xml.etree.ElementTree as ET
import zipfile
from contextlib import closing
from pathlib import Path

with closing(socket.socket()) as sock:
    sock.bind(('127.0.0.1', 0))
    port = sock.getsockname()[1]
url = f'http://127.0.0.1:{port}'


def client():
    return urllib.request.build_opener(urllib.request.ProxyHandler({}), urllib.request.HTTPCookieProcessor())


def request(agent, path, payload=None, status=None):
    data = None if payload is None else json.dumps(payload).encode()
    req = urllib.request.Request(url+path, data, {'Origin': url, 'Content-Type': 'application/json'})
    try:
        answer = agent.open(req, timeout=6)
    except urllib.error.HTTPError as err:
        answer = err
    with answer:
        body = answer.read()
        if status is None:
            assert 200 <= answer.code < 300, (path, answer.code, body[:130])
        else:
            assert answer.code == status, (path, answer.code, status)
        return json.loads(body) if 'application/json' in answer.headers['Content-Type'] else body


def archive(body):
    with zipfile.ZipFile(io.BytesIO(body)) as z:
        assert z.testzip() is None
        contents = {x: z.read(x).decode() for x in z.namelist()}
        for k, text in contents.items():
            if k.endswith(('.xml', '.rels')):
                ET.fromstring(text)
        return contents


def journey():
    a, b, public = client(), client(), client()
    for who, handle in [(a, 'publisher'), (b, 'editor')]:
        request(who, '/api/register', {'handle': handle, 'password': secrets.token_hex(16)})
    rows = [f'pub{i},{i}.125' for i in range(1, 401)]
    left = ['publisher,usd', *rows, 'pub1,٠٫١٢٥', 'pub401,4']
    right = ['publisher,usd', *rows, 'pub1,0.125', 'pub2,-0.001', 'pub402,7']
    job = dict(title='Monthly publisher reconciliation', requestId='monthly-check',
               left=dict(name='internal.csv', content='\n'.join(left)),
               right=dict(name='external.csv', content='\n'.join(right)), key='publisher', amount='usd')
    task = request(a, '/api/agent/reconcile', job)
    assert request(a, '/api/agent/reconcile', job) == task
    key = '?id='+task['id']
    record = request(a, '/api/agent/run'+key)
    stats = record['summary']
    assert record['state'] == 'complete'
    assert [stats[k] for k in ['keys','matched','changed','leftOnly','rightOnly','duplicates','delta']] == [402,399,1,1,1,2,'2.999']
    request(b, '/api/agent/run'+key, status=404)
    book = archive(request(a, '/api/agent/artifact'+key+'&as=xlsx'))
    assert 'pub402' in ''.join(book.values()) and 'amount_changed' in ''.join(book.values())
    print('Reconciled 805 rows, 402 keys, 399 matches, delta USD 2.999. XLSX, ownership and replay passed.')
    def lord(**args):
        return request(a, '/api/lord', args)
    report = 'تسوية الناشرين\nMatched 399 of 402.\nNet difference USD 2.999'
    site = dict(language='ar',theme='ink',brand='Publisher Desk',title='تسوية الناشرين',
                summary='فروق الحسابات',button='راجع الأرقام',sections=[dict(title='النتيجة',body='USD 2.999')])
    for fmt, body, needle in [('docx',report,'تسوية الناشرين'),('pptx',report+'\n---\nNext steps\nCheck pub402','pub402'),
                              ('xlsx','partner,delta\npub2,-0.001\npub402,7','pub402'),('site',json.dumps(site),'dir="rtl"')]:
        draft = lord(action='save',kind='draft',category=fmt,name='Private audit notes',body=body)
        path = '/api/lord/file?id='+draft['id']+'&revision=1'
        bundle = archive(request(a, path))
        assert needle in ''.join(bundle.values())
        request(b, path, status=404)
        if fmt == 'docx':
            frozen = lord(action='shareDraft',hours=1,confirm=True,preview=body,**draft)
            lord(action='save',kind='draft',category=fmt,name='Private audit notes',body='Private correction',**draft)
            request(a, path, status=409)
            value = dict(key=frozen['key'])
            snapshot = request(public, '/api/public-result',value)
            assert snapshot == dict(result=report, expires=frozen['expires'], category=fmt)
            request(b,'/api/lord',dict(action='revoke',id=frozen['id']),404)
            lord(action='revoke',id=frozen['id'])
            request(public,'/api/public-result',value,404)
    print('Validated Office XML and RTL site archives. Frozen link, stale download, owner separation and revocation passed.')
    memory = dict(kind='memory',category='project',name='تسوية الناشرين',body='مراجعة تقارير الناشرين كل شهر',enabled=True)
    card = lord(action='save',**memory)
    lookup = dict(action='search',kind='memory',query='الناشرين')
    found = lord(**lookup)
    assert found['items'][0]['id'] == card['id']
    assert not request(b,'/api/lord',lookup)['items']
    item = lord(action='save',**card,**{**memory,'body':'مراجعة تقارير الناشرين بعد الخصم'})
    lord(action='delete',kind='memory',id=item['id'],revision=item['revision'])
    assert not lord(**lookup)['items']
    print('Arabic memory search, update, isolation and deletion passed. Method', found['method'])


with tempfile.TemporaryDirectory() as temp:
    process = subprocess.Popen(['node','server.mjs'],env=dict(PATH=os.environ['PATH'],PORT=str(port),APP_ORIGIN=url,
        HOST='127.0.0.1',DB_PATH=str(Path(temp)/'journey.sqlite'),LORD_FIREBASE_GOOGLE='0'))
    try:
        for _ in range(100):
            try:
                if request(client(),'/health')['status']=='ok':
                    break
            except urllib.error.URLError:
                time.sleep(.05)
        assert process.poll() is None
        journey()
    finally:
        process.terminate()
        process.wait(timeout=10)
