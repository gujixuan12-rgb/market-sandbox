"""项目网页服务的小客户端（只用标准库）。

用途：以管理员或某位居民的身份调用本机正在运行的世界服务。
所有 POST 都要带 Origin 和 X-World-Request 头；会话放在 cookie 里。
"""
import json
import urllib.request
import urllib.error


class World:
    def __init__(self, base):
        self.base = base.rstrip('/')
        self.jar = {}          # cookie 名 → 值；父档和子档的会话名字不同，可以同时带着

    def call(self, method, path, body=None, timeout=300):
        data = None if body is None else json.dumps(body).encode('utf-8')
        req = urllib.request.Request(self.base + path, data=data, method=method)
        req.add_header('Origin', self.base)
        req.add_header('X-World-Request', '1')
        if data is not None:
            req.add_header('Content-Type', 'application/json')
        if self.jar:
            req.add_header('Cookie', '; '.join('%s=%s' % kv for kv in self.jar.items()))
        try:
            with urllib.request.urlopen(req, timeout=timeout) as r:
                status, raw, headers = r.status, r.read(), r.headers
        except urllib.error.HTTPError as e:
            status, raw, headers = e.code, e.read(), e.headers
        for value in headers.get_all('Set-Cookie') or []:
            name, _, val = value.split(';', 1)[0].partition('=')
            if val:
                self.jar[name.strip()] = val
            else:
                self.jar.pop(name.strip(), None)
        try:
            payload = json.loads(raw.decode('utf-8')) if raw else None
        except ValueError:
            payload = raw.decode('utf-8', 'replace')
        return status, payload

    def get(self, path, **kw):
        return self.call('GET', path, **kw)

    def post(self, path, body=None, **kw):
        return self.call('POST', path, {} if body is None else body, **kw)

    def admin_local(self):
        status, payload = self.post('/api/session/local')
        if status != 200:
            raise RuntimeError('管理员直达失败: %s %s' % (status, payload))
        return payload
