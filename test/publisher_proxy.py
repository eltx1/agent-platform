"""Run the reviewed public routes against two isolated upstreams on a CI runner."""
from http.client import HTTPConnection
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
from contextlib import ExitStack
import secrets
import socket
import subprocess
import time

root = Path(__file__).resolve().parents[1]
routes = (root / 'infra/lordai-locations.conf').read_text()
helper = root / 'infra/activate-sellers.sh'
start = routes.index('location = /ads.txt {')
end = routes.index('    proxy_set_header Host blog.lordai.net;', start)
legacy = routes[:start] + 'location ~ ^/(?:ads|app-ads)\\.txt$ {\n' + routes[end:]
old_web = b'example.com, original, DIRECT\n'
new_web = b'example.com, current, DIRECT\n'
app = b'example.com, app, DIRECT\n'
files = {}
blog_requests = []


class Fixture(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.server.is_blog:
            blog_requests.append((self.headers['Host'], self.path))
            body = old_web if self.path == '/ads.txt' else b'<html>blog</html>'
        elif self.path.startswith('/publisher-slot.html?'):
            body = self.headers['Host'].encode()
        else:
            body = files.get(self.path)
        self.send_response(200 if body else 404)
        self.send_header('Content-Type', 'text/plain' if body else 'application/json')
        self.end_headers()
        self.wfile.write(body or b'{"error":"not_configured"}')

    def log_message(self, *args):
        pass


with ExitStack() as stack:
    tmp = Path(stack.enter_context(TemporaryDirectory()))
    conf = tmp / 'nginx.conf'
    conf.write_text(legacy)
    preview = subprocess.check_output(['bash', helper, '--preview', conf], text=True)
    assert preview == routes
    conf.write_text(preview)
    assert subprocess.run(['bash', helper, '--preview', conf], capture_output=True).returncode != 0

    for upstream, blog in ((24417, False), (8080, True)):
        server = stack.enter_context(ThreadingHTTPServer(('127.0.0.1', 0), Fixture))
        server.is_blog = blog
        Thread(target=server.serve_forever, daemon=True).start()
        stack.callback(server.shutdown)
        routes = routes.replace(f'127.0.0.1:{upstream}', f'127.0.0.1:{server.server_port}')
    with socket.socket() as probe:
        probe.bind(('127.0.0.1', 0))
        port = probe.getsockname()[1]
    conf.write_text(f'''events {{}}
http {{
  access_log off;
  server {{
    listen 127.0.0.1:{port};
    server_name lordai.net www.lordai.net;
    {routes}
  }}
}}
''')
    # Simulate the TLS-terminated vhost on the local HTTP runner. Keep the
    # production routing table and its legacy 404 fallback unchanged.
    conf.write_text(conf.read_text().replace('if ($scheme = http)', 'if ($scheme = off)'))
    name = 'lord-routes-' + secrets.token_hex(5)
    subprocess.run(['docker', 'run', '-d', '--network=host', '--name', name,
                    '-v', f'{conf}:/etc/nginx/nginx.conf:ro', 'nginx:stable-alpine'], check=True)
    stack.callback(subprocess.run, ['docker', 'rm', '-f', name], check=True)

    def get(path, host='lordai.net'):
        conn = HTTPConnection('127.0.0.1', port, timeout=3)
        try:
            conn.request('GET', path, headers={'Host': host})
            response = conn.getresponse()
            assert response.getheader('Location') is None
            assert response.getheader('Content-Type').startswith('text/plain')
            return response.status, response.read()
        finally:
            conn.close()

    for _ in range(60):
        try:
            assert get('/ads.txt') == (200, old_web)
            break
        except ConnectionRefusedError:
            time.sleep(0.1)
    else:
        subprocess.run(['docker', 'logs', name])
        raise RuntimeError('Nginx did not start')
    assert get('/app-ads.txt') == (404, b'No app seller file configured.\n')
    files.update({'/app-ads.txt': app, '/ads.txt': new_web})
    assert get('/app-ads.txt') == (200, app)
    assert get('/ads.txt') == (200, new_web)
    del files['/ads.txt']
    assert get('/ads.txt') == (200, old_web)
    assert get('/app-ads.txt') == (200, app)
    files['/api/shared-result'] = b'public reader'
    assert get('/api/shared-result') == (200, b'public reader')
    del files['/api/shared-result']
    conn = HTTPConnection('127.0.0.1', port, timeout=3)
    try:
        conn.request('GET', '/api/shared-result', headers={'Host':'lordai.net'})
        res = conn.getresponse()
        assert res.status == 404 and res.getheader('Location') is None
    finally:
        conn.close()
    assert blog_requests == [('blog.lordai.net', '/ads.txt')] * 2
    assert get('/publisher-slot.html?surface=web&slot=rail', 'www.lordai.net') == (200, b'www.lordai.net')
    print('PASS managed web and mobile sellers, legacy web fallback and separate frame host')
