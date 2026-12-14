#!/usr/bin/env python3
"""读一个开局模式在第 0 帧的全部账户：主人、现金、持仓。开局是确定的，所以新开一个世界就能读到。

用法：nice -n 15 python3 tools/opening_holdings.py 开局模式 内核编译目录 输出.js [--port 18913] [--dump 目录] [--register 运行名]

  - 在 /tmp/opening-<模式>/ 新建一个空的工作目录，用这个目录开一个全新的世界（WorldWebApp），
    不碰任何运行的存档（replay-work）；读完关掉世界、删掉临时目录。
  - 只停自己开的那个 Java 进程。端口默认 18913，别和正在跑的运行撞上。
  - 输出：window.OPENING = {mode, classes, generated, accounts: [{accountId, kind, owner, cash, holdings: {股票代码: 股数}}]}
  - --dump 目录：把读到的几个管理接口原样存下来（排查用）。
"""
import argparse, json, os, shutil, subprocess, sys, time
HOME = os.path.expanduser('~')
ROOT = os.environ.get('SANDBOX_ROOT') or os.path.dirname(os.path.dirname(os.path.abspath(__file__)))   # 仓库根目录
SHOW = ROOT
PROJ = os.path.join(ROOT, 'kernel')
sys.path.insert(0, SHOW + '/tools')
from worldclient import World
JAVA = '/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home/bin/java'
CANDIDATES = ['/api/admin/world', '/api/admin/view', '/api/admin/people']


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('mode'); ap.add_argument('classes'); ap.add_argument('out')
    ap.add_argument('--port', type=int, default=18913); ap.add_argument('--dump'); ap.add_argument('--wait', type=int, default=600)
    ap.add_argument('--register', help='运行名：把结果另存为 ui/data-<运行名>/opening.js，并登记到 ui/opening-runs.js（上帝视角只给登记过的运行读 opening.js）')
    a = ap.parse_args()
    work = '/tmp/market-sandbox-opening-' + a.mode
    if os.path.exists(work): shutil.rmtree(work)
    os.makedirs(work)
    log = open(work + '.log', 'w')
    cp = '%s:%s/runtime/lib/*' % (os.path.expanduser(a.classes), PROJ)
    cmd = ['nice', '-n', '15', JAVA, '-Xmx4g', '-Dfile.encoding=UTF-8', '-cp', cp, 'edu.cufe.auction.app.WorldWebApp', work, os.environ.get('SANDBOX_SLOTS', '-'), str(a.port), a.mode]
    print('开世界：', a.mode, '端口', a.port, '工作目录', work, flush=True)
    p = subprocess.Popen(cmd, stdout=log, stderr=subprocess.STDOUT, cwd=PROJ)
    try:
        w = World('http://127.0.0.1:%d' % a.port); t0 = time.time()
        for _ in range(a.wait):
            if p.poll() is not None:
                print('世界服务退出了：'); print(open(work + '.log').read()[-2000:]); sys.exit(1)
            try:
                w.admin_local(); break
            except Exception:
                time.sleep(1)
        else:
            print('等不到世界服务'); sys.exit(1)
        dumps = {}
        for ep in CANDIDATES:
            st, d = w.get(ep)
            if st == 200: dumps[ep] = d
        st, d = w.get('/api/admin/world')
        print('开好了（%.0f 秒）：%s｜位置 %s｜时间 %s' % (time.time() - t0, d.get('runId'), d.get('position'), d.get('timeMillis')), flush=True)
        if a.dump:
            os.makedirs(a.dump, exist_ok=True)
            for ep, v in dumps.items():
                json.dump(v, open(os.path.join(a.dump, ep.strip('/').replace('/', '_') + '.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
        # 账户：/api/admin/view 列出全部账户（主人、现金）；每个主体的持仓市值在 owners 里。
        # 每个账户每只股票的股数只有本人视角（/api/me/view）里有：管理员逐个切到持有股票的人，读完再切回管理员。
        view = dumps.get('/api/admin/view') or {}
        acc, hold = {}, {}
        for r in view.get('accounts') or []:
            acc[r['accountId']] = dict(accountId=r['accountId'], owner=r.get('ownerId'), cash=float(r.get('cash') or 0))
        owners = [o['ownerId'] for o in view.get('owners') or [] if o.get('holdings') not in (None, '0.00', '0')]
        tried, skipped = set(), []
        for oid in owners + ['alice', 'bob', 'carol', 'dave']:      # 基金账户的持仓从基金员工的视角看
            if oid in tried: continue
            tried.add(oid)
            w.admin_local()
            st, _ = w.post('/api/session/person', {'personId': oid})
            if st != 200: skipped.append(oid); continue
            st, me = w.get('/api/me/view')
            if st != 200: skipped.append(oid); continue
            for r in me.get('accounts') or []:
                x = acc.setdefault(r['accountId'], dict(accountId=r['accountId'], owner=r.get('ownerId'), cash=float(r.get('cash') or 0)))
                x['kind'] = r.get('kind')
            for r in me.get('holdings') or []:
                q = int(float(r.get('quantity') or 0))
                if q and r.get('accountId'): hold.setdefault(r['accountId'], {})[r['symbol']] = q
        w.admin_local()
        if skipped: print('切不到本人视角的主体（多半是创始方、公司）：', ', '.join(skipped))
        for aid, h in hold.items():
            acc.setdefault(aid, {'accountId': aid})['holdings'] = h
        accounts = sorted(acc.values(), key=lambda x: x['accountId'])
        print('账户 %d 个；切到 %d 个本人视角读持仓' % (len(acc), len(tried) - len(skipped)))
        out = dict(mode=a.mode, runId=d.get('runId'), classes=a.classes, position=d.get('position'), generated=time.strftime('%Y-%m-%d %H:%M'), accounts=accounts)
        with open(a.out, 'w', encoding='utf-8') as f:
            f.write('// 自动生成（tools/opening_holdings.py）：开局第 0 帧每个账户的主人、现金和持仓\n')
            f.write('window.OPENING = ' + json.dumps(out, ensure_ascii=False, separators=(',', ':')) + ';\n')
        tot = {}
        for x in accounts:
            for s, q in (x.get('holdings') or {}).items(): tot[s] = tot.get(s, 0) + q
        print('账户 %d 个，有持仓的 %d 个；各股合计：%s' % (len(accounts), sum(1 for x in accounts if x.get('holdings')), tot))
        print('写好了', a.out)
        if a.register:
            dst = os.path.join(SHOW, 'ui', 'data-' + a.register, 'opening.js')
            if os.path.abspath(a.out) != os.path.abspath(dst): shutil.copyfile(a.out, dst)
            reg = os.path.join(SHOW, 'ui', 'opening-runs.js'); runs = []
            if os.path.exists(reg):
                t = open(reg, encoding='utf-8').read(); runs = json.loads(t[t.index('['):t.rindex(']') + 1])
            if a.register not in runs: runs.append(a.register)
            open(reg, 'w', encoding='utf-8').write('// 哪些运行有开局账户文件 opening.js（tools/opening_holdings.py --register 自动维护）\nwindow.OPENING_RUNS = ' + json.dumps(sorted(runs)) + ';\n')
            print('登记好了：', dst)
    finally:
        p.terminate()
        try: p.wait(30)
        except subprocess.TimeoutExpired: p.kill()
        shutil.rmtree(work, ignore_errors=True)


if __name__ == '__main__':
    main()
