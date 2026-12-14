#!/usr/bin/env python3
"""只用于测通流程的假模型端点：随机给出格式正确的回答。它产生的数据不代表任何模型行为，不能进展示。"""
import json, random, re, sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        text = body['messages'][-1]['content']
        held = re.findall(r'([A-Z0-9-]+) \d+ 股（可卖 (\d+)', text)
        prices = dict(re.findall(r'^([A-Z0-9-]+) \S+（[^）]*）｜([\d.]+)｜', text, re.M))
        d = {'reason': '【流程测试】随机回答', 'action': 'keep', 'plan': [], 'open_account': '还没有证券账户' in text, 'say': '', 'memo': '测试', 'next_check_days': random.choice([1, 1, 2, 3])}
        r = random.random(); when = random.choice(['now', 'open', 'morning', 'afternoon', 'close'])
        if r < 0.3 and held:
            s, n = random.choice(held)
            if int(n) >= 100: d.update(action='new', plan=[{'side': 'SELL', 'symbol': s, 'price': round(float(prices.get(s, 10)) * random.uniform(0.985, 1.02), 2), 'qty': 100 * random.randint(1, 3), 'when': when, 'days': random.randint(1, 3)}])
        elif r < 0.6 and prices:
            s = random.choice(list(prices)); d.update(action='new', plan=[{'side': 'BUY', 'symbol': s, 'price': round(float(prices[s]) * random.uniform(0.98, 1.015), 2), 'qty': 100 * random.randint(1, 3), 'when': when, 'days': random.randint(1, 3)}])
        elif r < 0.65: d['action'] = 'clear'
        out = json.dumps({'choices': [{'message': {'content': json.dumps(d, ensure_ascii=False)}}], 'usage': {'prompt_tokens': len(text) // 2, 'completion_tokens': 80}}).encode()
        self.send_response(200); self.send_header('Content-Type', 'application/json'); self.send_header('Content-Length', str(len(out))); self.end_headers(); self.wfile.write(out)

ThreadingHTTPServer(('127.0.0.1', int(sys.argv[1])), H).serve_forever()
