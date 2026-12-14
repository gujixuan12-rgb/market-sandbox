#!/usr/bin/env python3
"""把「像素小城」（town-pixel，另一个对话在做）和「上帝视角」（本目录 ui/）合成一个双击就能看的成品：combined/。

    combined/index.html        像素小城：标题页 → 片头 → 导览 / 自由看（和 town-pixel 一模一样，只多一个顶层切换和互跳按钮）
    combined/god/index.html    上帝视角：股市（行情、盘口、决定流、提示词）和经营（每天的公司账）
    combined/bridge/           桥：bridge.js / bridge.css（源文件在 tools/combined/），manifest.js（这次打包带了哪些运行，自动生成）

town-pixel 只读不写。每次重跑都从两边的最新版重新拼一遍（先拼到 .combined-staging/，成功了再换掉 combined/；
combined/_shots/ 会保留）。大文件用 APFS 的克隆复制（cp -c），不额外占硬盘。

用法（在 stock-showcase 目录里）：
    bash tools/build_combined.sh                         # 默认：v8-full-02（默认打开）, v7-full-01, v7-ops-long-03，带双档片头，默认播放 1080p
    bash tools/build_combined.sh --light                 # 轻量包：片头只带 1080p（130 MB），不带 4K（465 MB）
    bash tools/build_combined.sh --no-video              # 不带片头视频（用像素小城内置的简版片头）
    bash tools/build_combined.sh --runs v8-full-02,v7-full-01     # 指定运行，第一个是默认打开的

加一次新运行（比如今晚 v8-full-02 跑完以后）：
    1. 上帝视角导出：   python3 tools/export_run.py v8-full-02 ui/data-v8-full-02
    2. 转成像素小城并重新打包（一步）：
       bash tools/build_combined.sh --runs v8-full-02,v7-full-01,v7-ops-long-03 \
            --reconvert v8-full-02 --kernel kernel/target/classes \
            --title v8-full-02="第八版完整运行（xx 天，开市）"
       --reconvert 会调用 town-pixel/adapters/from_stock_showcase.py，输出到 stock-showcase/pixel-data/<运行>/（不写 town-pixel）。
       --kernel 用那版内核算天气，会短暂启动一个 Java 小程序（javac + java WeatherProbe），世界还在跑的时候别加；
       不加 --kernel 也能转，只是小城里没有天气、流感和节庆。
    同一个运行两边都有像素数据时（town-pixel/data/ 和 pixel-data/），用 feed.js 更新的那一份。
"""
import argparse, datetime, json, mmap, os, re, shutil, subprocess, sys

HOME = os.path.expanduser('~')
SHOW = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ROOT = os.environ.get('SANDBOX_ROOT') or os.path.dirname(os.path.dirname(os.path.abspath(__file__)))   # 仓库根目录
PIXEL = os.environ.get('TOWN_PIXEL') or os.path.join(ROOT, 'web')
UI = os.path.join(SHOW, 'ui')
SRC = os.path.join(SHOW, 'tools/combined')
PIXEL_EXTRA = os.path.join(SHOW, 'pixel-data')            # 我们自己转的像素小城运行
ADAPTER = os.path.join(PIXEL, 'adapters/from_stock_showcase.py')
DEFAULT_RUNS = ['v9-full-01', 'v8-full-02', 'v7-full-01', 'v7-ops-long-03']
PY = sys.executable or '/opt/homebrew/bin/python3'
DAY = 86400000

# 像素小城顶层里不进成品的东西（开发用）
PIXEL_SKIP = {'intro', 'data', 'tools', 'adapters', 'docs', 'README.md', 'node_modules', '.git', '.DS_Store'}
# 上帝视角目录里进成品的东西（数据目录按运行单独挑）
GOD_FILES = ['index.html', 'app.js', 'app.css', 'townview.js', 'townview.css', 'names.js', 'marketinfo.js', 'analysis.js', 'opening-runs.js', 'fonts']


def log(*a): print('[合并版]', *a, flush=True)
def die(msg): print('[合并版] 出错：' + msg, file=sys.stderr); sys.exit(1)


def clone(src, dst):
    """APFS 上用 cp -c 克隆（瞬间完成、不占额外空间），不行就普通复制。"""
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    r = subprocess.run(['cp', '-cR', src, dst], capture_output=True)
    if r.returncode != 0:
        if os.path.isdir(src): shutil.copytree(src, dst)
        else: shutil.copy2(src, dst)


def patch(path, edits):
    """按锚点字符串改文件；锚点找不到或不唯一就停下来报错（说明对面改了页面，要来看一眼）。"""
    s = open(path, encoding='utf-8').read()
    for anchor, new in edits:
        n = s.count(anchor)
        if n != 1: die('%s 里锚点出现 %d 次（应为 1 次）：%r' % (path, n, anchor))
        s = s.replace(anchor, new)
    open(path, 'w', encoding='utf-8').write(s)


# ---------- 读两边的数据（只读头部，几十 MB 的 run.js 不整个解析） ----------
def js_value(path, key, limit=4_000_000):
    with open(path, 'rb') as f:
        m = mmap.mmap(f.fileno(), 0, access=mmap.ACCESS_READ)
        i = m.find(('"%s":' % key).encode())
        if i < 0: return None
        chunk = m[i:i + limit].decode('utf-8', 'ignore')
    j = chunk.index(':') + 1
    while chunk[j] in ' \n': j += 1
    return json.JSONDecoder().raw_decode(chunk, j)[0]


def js_nonempty(path, key):
    with open(path, 'rb') as f:
        m = mmap.mmap(f.fileno(), 0, access=mmap.ACCESS_READ)
        i = m.find(('"%s":' % key).encode())
        if i < 0: return False
        seg = m[i:i + 200].decode('utf-8', 'ignore')
    return not re.match(r'"%s":\s*\[\s*\]' % re.escape(key), seg)


def god_info(run):
    d = os.path.join(UI, 'data-' + run)
    if not os.path.exists(os.path.join(d, 'run.js')): return None
    meta = js_value(os.path.join(d, 'run.js'), 'meta')
    cos = js_value(os.path.join(d, 'run.js'), 'companies') or []
    info = dict(start=meta.get('start') or 0, end=meta.get('end') or 0, title=meta.get('name') or run,
                symbols=[c['symbol'] for c in cos if c.get('symbol')],
                market=js_nonempty(os.path.join(d, 'run.js'), 'orders') or js_nonempty(os.path.join(d, 'run.js'), 'trades'),
                town=False, cos={}, fund=bool(re.search(r'"kind":\s*"基金四岗"', open(os.path.join(d, 'run.js'), encoding='utf-8').read(3_000_000))))
    tj = os.path.join(d, 'town.js')
    if meta.get('town') and os.path.exists(tj):
        info['town'] = True
        info['cos'] = {c['id']: c.get('sym') for c in (js_value(tj, 'cos') or [])}
        dv = js_value(tj, 'dividends') or {}
        info['divs'] = [dict(symbol=s.get('symbol'), exAt=s.get('exAtMillis'), per=s.get('perShare')) for s in (dv.get('schemes') or []) if s.get('phase') != 'CANCELLED' and s.get('exAtMillis')]
        info['reports'] = [dict(co=r.get('co'), period=r.get('period'), capturedAt=r.get('capturedAt'), preparedAt=r.get('preparedAt'), publishedAt=r.get('publishedAt'))
                           for r in (js_value(tj, 'reports', 40_000_000) or []) if not r.get('missed')]
    return info


def load_feed(path):
    s = open(path, encoding='utf-8').read()
    return json.loads(s[s.index('{'):s.rindex('}') + 1])


def pixel_source(run):
    """同一个运行可能两边都有：town-pixel/data/（对面做的）和 pixel-data/（我们转的），用 feed.js 更新的那份。"""
    c = [os.path.join(PIXEL, 'data', run), os.path.join(PIXEL_EXTRA, run)]
    c = [x for x in c if os.path.exists(os.path.join(x, 'feed.js'))]
    return max(c, key=lambda x: os.path.getmtime(os.path.join(x, 'feed.js'))) if c else None


def pixel_info(src):
    F = load_feed(os.path.join(src, 'feed.js'))
    m = F['meta']
    return dict(title=m.get('title') or m.get('id'), end=m.get('end') or 0, days=round((m.get('end') or 0) / DAY, 1),
                desc=(m.get('desc') or '')[:120], weather=bool(m.get('weather')),
                people=[p['id'] for p in F['people'] if p.get('group') != 'system'],
                symbols=[o['symbol'] for o in F['orgs'] if o.get('kind') == 'company' and o.get('symbol') and not o.get('stopped')])


# ---------- 转像素小城（调用对面的适配器，输出到我们这边） ----------
def convert(run, kernel, title, work):
    exp = os.path.join(UI, 'data-' + run)
    if not os.path.exists(os.path.join(exp, 'run.js')): die('没有上帝视角的导出 %s，先跑 tools/export_run.py %s %s' % (exp, run, exp))
    out = os.path.join(PIXEL_EXTRA, run)
    if not title:
        old = os.path.join(out, 'feed.js')
        title = load_feed(old)['meta'].get('title') if os.path.exists(old) else '运行 ' + run
    # 运行中途导出的数据，最后几张委托可能还没写全（没有账户、股票），适配器会报错：先拷一份去掉这几张
    src = exp
    s = open(os.path.join(exp, 'run.js'), encoding='utf-8').read()
    R = json.loads(s[s.index('{'):s.rindex('}') + 1])
    bad = [o for o in R['orders'] if not all(k in o for k in ('account', 'symbol', 'side'))]
    if bad:
        src = os.path.join(work, 'export-' + run)
        shutil.rmtree(src, ignore_errors=True); os.makedirs(src)
        R['orders'] = [o for o in R['orders'] if o not in bad]
        with open(os.path.join(src, 'run.js'), 'w', encoding='utf-8') as f:
            f.write(s[:s.index('{')]); json.dump(R, f, ensure_ascii=False); f.write(';\n')
        for fn in os.listdir(exp):
            if fn != 'run.js': os.symlink(os.path.join(exp, fn), os.path.join(src, fn))
        log('%s：导出里有 %d 张委托没写全（中途导出），转像素小城时先去掉' % (run, len(bad)))
    del R, s
    cmd = ['nice', '-n', '15', PY, ADAPTER, '--export', src, '--out', out, '--title', title]
    if os.path.isdir(os.path.join(SHOW, 'runs', run)): cmd += ['--run', os.path.join(SHOW, 'runs', run)]
    if kernel:
        log('注意：--kernel 会短暂启动 Java（javac + java WeatherProbe）来算天气')
        cmd += ['--kernel', os.path.expanduser(kernel)]
    log('转像素小城：', run, '→', out)
    os.makedirs(PIXEL_EXTRA, exist_ok=True)
    subprocess.run(cmd, check=True)


def main():
    ap = argparse.ArgumentParser(description='合成 combined/：像素小城 + 上帝视角')
    ap.add_argument('--runs', default=','.join(DEFAULT_RUNS), help='逗号分隔，第一个是默认打开的运行')
    g = ap.add_mutually_exclusive_group()
    g.add_argument('--light', action='store_true', help='片头只带 1080p，不带 4K')
    g.add_argument('--no-video', action='store_true', help='不带片头视频')
    ap.add_argument('--reconvert', default='', help='逗号分隔：这些运行重新转一遍像素小城（导出更新以后用）')
    ap.add_argument('--no-convert', action='store_true', help='像素小城缺数据时不自动转（默认会自动转，不带天气）')
    ap.add_argument('--kernel', help='转像素小城时用这版内核算天气（会短暂启动 Java）')
    ap.add_argument('--title', action='append', default=[], help='运行=标题，转像素小城时用')
    ap.add_argument('--out', default=os.path.join(SHOW, 'combined'))
    a = ap.parse_args()

    runs = [r.strip() for r in a.runs.split(',') if r.strip()]
    if not runs: die('--runs 是空的')
    titles = dict(x.split('=', 1) for x in a.title)
    out = os.path.abspath(a.out)
    work = os.path.join(os.path.dirname(out), '.combined-work')
    os.makedirs(work, exist_ok=True)
    for f in ('index.html', 'js/main.js', 'js/ui.js', 'config/city.config.js'):
        if not os.path.exists(os.path.join(PIXEL, f)): die('像素小城少了 ' + f)

    # 1) 需要的话先转像素小城
    redo = {r.strip() for r in a.reconvert.split(',') if r.strip()}
    for run in runs:
        if run in redo or (not pixel_source(run) and not a.no_convert and os.path.exists(os.path.join(UI, 'data-' + run, 'run.js'))):
            convert(run, a.kernel, titles.get(run), work)

    # 2) 两边各有哪些运行
    god, pix = {}, {}
    for run in runs:
        gi = god_info(run)
        ps = pixel_source(run)
        if gi: god[run] = gi
        if ps: pix[run] = dict(pixel_info(ps), src=ps)
        log('%-16s 上帝视角：%s   像素小城：%s' % (run, '有' if gi else '没有', ps.replace(HOME, '~') if ps else '没有'))
        if not gi and not ps: die('两边都没有运行 ' + run)
    if not pix: die('一个像素小城的运行都没有，前门打不开')

    stage = os.path.join(os.path.dirname(out), '.combined-staging')
    shutil.rmtree(stage, ignore_errors=True); os.makedirs(stage)

    # 3) 像素小城（前门）
    for name in sorted(os.listdir(PIXEL)):
        if name in PIXEL_SKIP or name.startswith('.'): continue
        clone(os.path.join(PIXEL, name), os.path.join(stage, name))
    for run, info in pix.items():
        clone(info['src'], os.path.join(stage, 'data', run))
        rj = os.path.join(stage, 'data', run, 'runs.js')
        if os.path.exists(rj): os.remove(rj)
    with open(os.path.join(stage, 'data', 'runs.js'), 'w', encoding='utf-8') as f:
        lst = [dict(id=r, title=pix[r]['title'], days=pix[r]['days'], desc=pix[r]['desc'], weather=pix[r]['weather']) for r in runs if r in pix]
        f.write('window.TOWN_RUNS = ' + json.dumps(lst, ensure_ascii=False, indent=1) + ';\n')
    intro = 'none' if a.no_video else '1080' if a.light else '4k'
    idir = os.path.join(PIXEL, 'intro')
    if intro != 'none' and os.path.isdir(idir):
        for fn in sorted(os.listdir(idir)):
            if fn.startswith('.') or (intro == '1080' and re.search(r'4k', fn, re.I)): continue
            clone(os.path.join(idir, fn), os.path.join(stage, 'intro', fn))
        if not os.path.exists(os.path.join(stage, 'intro', 'opening.mp4')) and not os.path.exists(os.path.join(stage, 'intro', 'opening_4k.mp4')): intro = 'none'
    # 片头的 HLS 自适应清晰度版（tools/make_intro_hls.sh 生成，540p–4K）：有就带上，网页优先用它，mp4 留作后备
    HLS_DIR = os.path.join(SHOW, 'intro-hls')
    hls_on = intro != 'none' and os.path.exists(os.path.join(HLS_DIR, 'master.m3u8'))
    if hls_on: clone(HLS_DIR, os.path.join(stage, 'intro', 'hls'))

    # 4) 上帝视角（细看）
    for fn in GOD_FILES:
        if not os.path.exists(os.path.join(UI, fn)): die('上帝视角少了 ' + fn)
        clone(os.path.join(UI, fn), os.path.join(stage, 'god', fn))
    for run in god:
        clone(os.path.join(UI, 'data-' + run), os.path.join(stage, 'god', 'data-' + run))

    # 4b) 数据文件里记着本机的绝对路径（导出目录、账本、内核目录），界面用不到；发布到网上前换成 ~，不暴露本机用户名
    import glob
    for f in glob.glob(os.path.join(stage, 'data', '*', 'feed.js')) + glob.glob(os.path.join(stage, 'god', 'data-*', '*.js')):
        if re.search(r'prompts-\d+\.js$|prompt-index\.js$', f): continue
        raw = open(f, encoding='utf-8').read()
        if HOME in raw:
            os.remove(f)      # 克隆出来的文件：先删掉再写，不动原件
            open(f, 'w', encoding='utf-8').write(raw.replace(HOME, '~'))
    # 5) 桥
    os.makedirs(os.path.join(stage, 'bridge'))
    for fn in ('bridge.js', 'bridge.css'):
        shutil.copy2(os.path.join(SRC, fn), os.path.join(stage, 'bridge', fn))
    shutil.copy2(os.path.join(UI, 'names.js'), os.path.join(stage, 'bridge', 'names.js'))   # 名字对照：两边共用 ui/names.js
    if hls_on:
        shutil.copy2(os.path.join(SRC, 'introhls.js'), os.path.join(stage, 'bridge', 'introhls.js'))
        shutil.copy2(os.path.join(SHOW, 'vendor', 'hls-1.7.5.min.js'), os.path.join(stage, 'bridge', 'hls.min.js'))     # hls.js 1.7.5（Apache-2.0），只在标题页出来时才加载
        shutil.copy2(os.path.join(SHOW, 'vendor', 'hls-LICENSE.txt'), os.path.join(stage, 'bridge', 'hls-LICENSE.txt'))
    default_pixel = next(r for r in runs if r in pix)
    default_god = next((r for r in runs if r in god), None)
    manifest = dict(built=datetime.datetime.now().strftime('%Y-%m-%d %H:%M'), intro=intro, runs=runs,
                    defaultRun=default_god, pixelDefault=default_pixel,
                    pixel={r: {k: v for k, v in pix[r].items() if k != 'src'} for r in pix}, god=god)
    with open(os.path.join(stage, 'bridge', 'manifest.js'), 'w', encoding='utf-8') as f:
        f.write('// 自动生成（tools/build_combined.py）：这次打包两边各带了哪些运行\n')
        f.write('window.COMBINED = ' + json.dumps(manifest, ensure_ascii=False, separators=(',', ':')) + ';\n')
        f.write('window.TOWN_DEFAULT_RUN = window.TOWN_DEFAULT_RUN || ' + json.dumps(default_pixel) + ';\n')

    # 6) 把桥注入两个页面（锚点找不到就报错）
    patch(os.path.join(stage, 'index.html'), [
        ('</head>', '<link rel="icon" href="data:,">\n<link rel="stylesheet" href="bridge/bridge.css">\n<script src="bridge/manifest.js"></script>\n</head>'),     # 空图标：放在网站子路径下时浏览器不去要站点根目录的 /favicon.ico
        ('<script src="js/main.js"></script>', '<script src="bridge/names.js"></script>\n<script src="bridge/bridge.js" data-page="pixel"></script>\n<script src="js/main.js"></script>'),
    ])
    # 停业的公司：楼上的名牌不标价格、交易所大屏不滚它（大屏是 3×5 点阵字，只能显示字母数字，代码留着）
    patch(os.path.join(stage, 'js', 'render.js'), [
        ('if (org && org.symbol && this.feed.meta.tradingFromDay != null', 'if (org && org.symbol && !org.stopped && this.feed.meta.tradingFromDay != null'),
        ('const syms = feed.orgs.filter(o => o.symbol && o.listed !== false);', 'const syms = feed.orgs.filter(o => o.symbol && o.listed !== false && !o.stopped);'),
    ])
    # 涨跌统一成“今天的涨跌”（和昨收比，日界线 = 世界日 00:00，和上帝视角一样）；上市以来的涨跌另起一行
    #   priceAt 返回：ref = 昨收（前一个世界日最后一笔，没成交过就是参考价），listRef = 上市参考价，n / vol = 今天的笔数和股数，nAll = 全部笔数
    patch(os.path.join(stage, 'js', 'feed.js'), [
        ("""      if (!L || !L.length || L[0].t > t) return { price: ref, ref, last: null, n: 0, vol: 0 };
      const k = bsearch(L, t + 1, 't') - 1;
      let vol = 0; for (let i = 0; i <= k; i++) vol += L[i].qty;
      return { price: L[k].price, ref, last: L[k], n: k + 1, vol, prev: k > 0 ? L[k - 1].price : ref };""",
         """      if (!L || !L.length || L[0].t > t) return { price: ref, ref, listRef: ref, last: null, n: 0, nAll: 0, vol: 0 };
      const k = bsearch(L, t + 1, 't') - 1, d0 = Math.floor(t / this.dayMs) * this.dayMs, j = bsearch(L, d0, 't'), pc = j > 0 ? L[j - 1].price : ref;
      let vol = 0; for (let i = j; i <= k; i++) vol += L[i].qty;
      return { price: L[k].price, ref: pc, listRef: ref, last: L[k], n: Math.max(0, k - j + 1), nAll: k + 1, vol, prev: k > 0 ? L[k - 1].price : ref };"""),
    ])
    patch(os.path.join(stage, 'js', 'ui.js'), [
        ("""        if (p.n) rows.push(['最新价', p.price.toFixed(2) + '（' + pct((p.price - p.ref) / p.ref) + '），' + p.n + ' 笔，' + p.vol.toLocaleString() + ' 股']);""",
         """        if (p.nAll) rows.push(['最新价', p.price.toFixed(2) + (p.n ? '（今天 ' + pct((p.price - p.ref) / p.ref) + '），今天 ' + p.n + ' 笔，' + p.vol.toLocaleString() + ' 股' : '（今天还没有成交；昨收 ' + p.ref.toFixed(2) + '）')]);
        if (p.nAll && p.listRef) rows.push(['上市以来', pct((p.price - p.listRef) / p.listRef) + '（和开局参考价 ' + p.listRef.toFixed(2) + ' 比）']);"""),
    ])
    patch(os.path.join(stage, 'js', 'render.js'), [
        ("if (price) { const ch = (price.price - price.ref) / price.ref; g.fillStyle = ch > 0.0001 ? '#ff5a4a' : ch < -0.0001 ? '#3fdc7a' : '#e8e4da'; g.fillText(price.price.toFixed(2) + (ch > 0.0001 ? '▲' : ch < -0.0001 ? '▼' : ''),",
         "if (price) { const ch = (price.price - price.ref) / price.ref; g.fillStyle = !price.n ? '#8d939c' : ch > 0.0001 ? '#ff5a4a' : ch < -0.0001 ? '#3fdc7a' : '#e8e4da'; g.fillText(price.price.toFixed(2) + (!price.n ? '' : ch > 0.0001 ? '▲' : ch < -0.0001 ? '▼' : ''),"),
        ("+ ' ' + (ch >= 0 ? '+' : '') + ch.toFixed(1) + '% ';", "+ ' ' + (p.n ? (ch >= 0 ? '+' : '') + ch.toFixed(1) + '%' : '--') + ' ';"),
    ])
    # 被拒的气泡标题带上原因（原因已由桥翻成中文）
    patch(os.path.join(stage, 'js', 'main.js'), [
        ("(e.ok ? '' : ' · 被拒')", "(e.ok ? '' : ' · 被拒' + (e.reason ? '：' + e.reason : ''))"),
        # 第一帧 requestAnimationFrame 的时间戳可能比之前取的 performance.now() 还早，dt 成负数，快进时时间会往回倒
        ('const dt = Math.min(100, now - last); last = now;', 'const dt = Math.max(0, Math.min(100, now - last)); last = now;'),
    ])
    patch(os.path.join(stage, 'js', 'music.js'), [
        ("const KEY = 'pixelcity.bgm.v1';", "const KEY = 'market-sandbox.town.pixelcity.bgm.v1';     // 合并版：加前缀，放到网站子路径下也不和别的页面撞"),
    ])
    # 完整包默认播放 1080p；播放视频时暂停被盖住的小城，导览开始时再解码配乐。
    patch(os.path.join(stage, 'js', 'main.js'), [
        ("  const status = (s) => { const el = document.getElementById('loadmsg'); if (el) el.textContent = s; };",
         """  const status = (s) => { const el = document.getElementById('loadmsg'); if (el) el.textContent = s; };

  let introVideo = null;"""),
        ('      const dt = Math.max(0, Math.min(100, now - last)); last = now;',
         """      const dt = Math.max(0, Math.min(100, now - last)); last = now;
      // 全屏片头盖住小城时，暂停模拟和画布，字幕片头仍需要实时画面。
      if (introVideo) {
        requestAnimationFrame(loop);
        return;
      }"""),
        ('    // 片头文件：按顺序挑第一个浏览器放得了的（4K H.265 → 1080p H.264）；放到一半出错就换下一个；都不行用内置简版',
         '    // 默认按配置顺序播放，视频出错就试下一档，最后回退到内置字幕。'),
        ("    if (qs.get('intro') === '1080') list = list.filter(x => !/4k/i.test(x.src));",
         "    if (qs.get('intro') !== '4k') list = list.filter(x => !/4k/i.test(x.src));"),
        ("      const v = document.createElement('video'); v.id = 'intro-video'; v.autoplay = true; v.playsInline = true; v.preload = 'auto';",
         """      const v = document.createElement('video'); v.id = 'intro-video'; v.autoplay = true; v.playsInline = true; v.preload = 'auto';
      introVideo = v;"""),
        ('      const tryNext = () => {',
         """      const tryNext = () => {
        if (introVideo !== v) return;"""),
        ('        v.remove(); App.introFallback();',
         '        introVideo = null; v.remove(); App.introFallback();'),
        ("""      v.addEventListener('ended', done);
      v.addEventListener('error', tryNext);""",
         """      v.onended = done;
      v.onerror = tryNext;"""),
        ("    document.querySelectorAll('.introcap, #intro-video').forEach(e => e.remove());",
         """    if (introVideo) {
      introVideo.onended = introVideo.onerror = null;
      introVideo.pause();
      introVideo.removeAttribute('src');
      introVideo.load();
      introVideo.remove();
      introVideo = null;
    }
    document.querySelectorAll('.introcap').forEach(e => e.remove());"""),
    ])
    patch(os.path.join(stage, 'js', 'music.js'), [
        ('    getBuf(st.ver);                                              // 片头播放的时候先解码好\n',
         ''),
        ('    A.playIntro = function () { ensureCtx(); stop(0.6); return play.apply(this, arguments); };                                   // 「点击开始」= 用户手势：解锁声音、先解码',
         '    A.playIntro = function () { ensureCtx(); stop(0.6); return play.apply(this, arguments); };                                   // 「点击开始」= 用户手势：解锁声音'),
    ])
    patch(os.path.join(stage, 'config', 'city.config.js'), [
        ('  // 按顺序挑第一个浏览器放得了的：4K 60 帧 H.265（Mac 上的 Chrome / Safari 能放）→ 1080p H.264（哪里都能放）。网址加 ?intro=1080 强制用 1080p',
         '  // 默认播放 1080p。网址加 ?intro=4k 时，优先尝试包内的 4K 视频。'),
    ])
    patch(os.path.join(stage, 'god', 'index.html'), [
        ('</head>', '<link rel="icon" href="data:,">\n<link rel="stylesheet" href="../bridge/bridge.css">\n<script src="../bridge/manifest.js"></script>\n</head>'),
        ('var DATA_DIR = RUN_PARAM ? "data-" + RUN_PARAM : "data";',
         '// 合并版：没指定运行、或指定的运行没打进包，就打开默认运行\n'
         '  var CB = window.COMBINED || {}; if (!RUN_PARAM || !(CB.god || {})[RUN_PARAM]) RUN_PARAM = CB.defaultRun || RUN_PARAM;\n'
         '  var DATA_DIR = RUN_PARAM ? "data-" + RUN_PARAM : "data";'),
        ('<script src="app.js"></script>', '<script src="app.js"></script>\n<script src="../bridge/bridge.js" data-page="god"></script>'),
    ])

    if hls_on:
        patch(os.path.join(stage, 'index.html'), [
            ('<script src="js/main.js"></script>', '<script src="bridge/introhls.js"></script>\n<script src="js/main.js"></script>'),
        ])
        patch(os.path.join(stage, 'config', 'city.config.js'), [
            ('  intro: { sources: [', "  // 网页优先播 intro/hls/ 的自适应清晰度版（540p–4K，按网速和屏幕自动挑；浏览器支持 HEVC 就用码率减半的 HEVC 那套）；不支持或出错再用下面的 mp4\n  intro: { hls: 'intro/hls/master.m3u8', "
             + ("hlsHevc: 'intro/hls/master-hevc.m3u8', " if os.path.exists(os.path.join(HLS_DIR, 'master-hevc.m3u8')) else '') + "sources: ["),
        ])
        patch(os.path.join(stage, 'js', 'main.js'), [
            ("    document.body.append(el); document.body.classList.add('intro');",
             "    document.body.append(el); document.body.classList.add('intro');\n    if (window.IntroHLS) IntroHLS.prepare(cfg.intro);           // 标题页一出来就测网速、预加载片头前几秒"),
            ("      const v = document.createElement('video'); v.id = 'intro-video'; v.autoplay = true; v.playsInline = true; v.preload = 'auto';",
             "      const v = (window.IntroHLS && IntroHLS.take()) || document.createElement('video'); v.id = 'intro-video'; v.autoplay = true; v.playsInline = true; v.preload = 'auto';"),
            ("        if (introVideo !== v) return;\n",
             "        if (introVideo !== v) return;\n        if (v._introHls) { v._introHls = false; App.introSource = 'hls'; const pr = v.play(); if (pr && pr.catch) pr.catch(() => {}); return; }     // HLS 出错时 IntroHLS 会再触发一次这里，接着试 mp4\n"),
            ("      introVideo.pause();\n      introVideo.removeAttribute('src');",
             "      introVideo.pause();\n      if (window.IntroHLS) IntroHLS.release(introVideo);\n      introVideo.removeAttribute('src');"),
        ])

    # 7) 说明
    lines = []
    for r in runs:
        tag = '（默认）' if r == default_pixel else ''
        p = pix.get(r); gi = god.get(r)
        lines.append('  %s%s　像素小城：%s　上帝视角：%s' % (r, tag, ('有（' + p['title'] + ('，有天气' if p['weather'] else '，没有天气') + '）') if p else '没有', ('有' + ('，有经营页' if gi['town'] else '') + ('，有股市' if gi['market'] else '，还没开市')) if gi else '没有'))
    tpl = open(os.path.join(SRC, '先看我.txt'), encoding='utf-8').read()
    tpl = tpl.replace('{{RUNS}}', '\n'.join(lines)).replace('{{BUILT}}', manifest['built']).replace('{{INTRO}}', {'4k': '4K 和 1080p 都带了', '1080': '只带 1080p（轻量包）', 'none': '没带片头视频（用内置简版片头）'}[intro])
    open(os.path.join(stage, '先看我.txt'), 'w', encoding='utf-8').write(tpl)

    # 8) 换上新的（保留截图）
    old = os.path.join(os.path.dirname(out), '.combined-old')
    shutil.rmtree(old, ignore_errors=True)
    if os.path.exists(out):
        if os.path.isdir(os.path.join(out, '_shots')): os.rename(os.path.join(out, '_shots'), os.path.join(stage, '_shots'))
        os.rename(out, old)
    os.rename(stage, out)
    shutil.rmtree(old, ignore_errors=True)
    shutil.rmtree(work, ignore_errors=True)
    size = subprocess.run(['du', '-sh', out], capture_output=True, text=True).stdout.split()[0]
    log('好了：%s（%s；片头 %s；默认运行 %s）' % (out, size, intro, default_pixel))
    log('打开：' + os.path.join(out, 'index.html'))


if __name__ == '__main__':
    main()
