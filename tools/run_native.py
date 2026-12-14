#!/usr/bin/env python3
"""启动并看管一次“原生管线”运行：项目自己的自主循环 + 转接台。

做的事：起转接台和世界服务 → 打开各场景路由 → 把世界手动推进到起始时刻 → 启动项目的自主运行到目标时刻 →
每隔一会儿记一行进度（世界时间、调用、自动续等、花费、失败）→ 到目标、到墙上时间上限、失败过多或花费到上限就停 →
导出委托表 / 成交表 / 回执表和一份小结。结束时关掉自己起的两个进程，并关掉「让路」。

用法：python3 run_native.py --name 运行名 --target-hm 第几天:时:分 [--start-hm 0:9:25] [--max-wall 分钟] [--max-calls N] [--resume]
"""
import argparse
import json
import os
import signal
import subprocess
import sys
import time
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from worldclient import World  # noqa: E402

HOME = os.path.expanduser('~')
ROOT = os.environ.get('SANDBOX_ROOT') or os.path.dirname(os.path.dirname(os.path.abspath(__file__)))   # 仓库根目录
SHOW = ROOT
PROJ = os.path.join(ROOT, 'kernel')
JAVA = '/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home/bin/java'
YIELD = os.environ.get('SANDBOX_YIELD_CMD', 'true')
DAY = 86_400_000


def hm(text):
    d, h, m = (int(x) for x in text.split(':'))
    return d * DAY + (h * 60 + m) * 60000


def clock(t):
    d, r = divmod(int(t), DAY)
    return '第%d天 %02d:%02d:%02d' % (d + 1, r // 3600000, r % 3600000 // 60000, r % 60000 // 1000)


def gw_state(port):
    try:
        with urllib.request.urlopen('http://127.0.0.1:%d/' % port, timeout=5) as r:
            return json.loads(r.read().decode())
    except Exception:
        return {}


def snap_accounts(w, run, t, force=False):
    """每个世界日往 <运行目录>/accounts.jsonl 记一行账户余额：居民合计一项，其余账户逐个记。事后看钱怎么流不用再重开存档。"""
    try:
        day = int(t or 0) // 86400000
        if not force and getattr(snap_accounts, 'day', None) == day:
            return
        st, v = w.get('/api/admin/view', timeout=60)
        if st != 200:
            return
        snap_accounts.day = day
        acc = {}; households = 0.0; persons = 0.0
        for a in v['accounts']:
            c = float(a['cash']); i = a['accountId']
            if i.startswith('HOUSEHOLD-') or i in ('INV', 'HOUSE-NINA', 'HOUSE-OMAR'):
                households += c
            elif i.startswith('PERSON-SEC-'):
                persons += c
            else:
                acc[i] = c
        acc['居民合计'] = round(households, 2); acc['董事经理个人户合计'] = round(persons, 2)
        open(run + '/accounts.jsonl', 'a', encoding='utf-8').write(json.dumps({'time': int(t or 0), 'day': day, 'accounts': acc}, ensure_ascii=False) + '\n')
    except Exception:
        pass


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--name', required=True); ap.add_argument('--target-hm', required=True); ap.add_argument('--start-hm', default='0:9:25')
    ap.add_argument('--port', type=int, default=18097); ap.add_argument('--gw-port', type=int, default=18200)
    ap.add_argument('--max-wall', type=float, default=30); ap.add_argument('--max-calls', type=int, default=0); ap.add_argument('--force')
    ap.add_argument('--trading-conc', type=int, default=6); ap.add_argument('--quantum', type=int, default=30000, help='世界按多少毫秒一格推进'); ap.add_argument('--yield-hours', type=float, default=0)
    ap.add_argument('--mode', default='world-households-100-balanced'); ap.add_argument('--assign', default=SHOW + '/config/model-assignment.json')
    ap.add_argument('--workers', type=int, default=8); ap.add_argument('--gov-conc', type=int, default=4)
    ap.add_argument('--poll', type=int, default=20, help='世界循环的轮询间隔（毫秒）；项目原值 250'); ap.add_argument('--no-merge', action='store_true', help='不合并发问（回到一组一组问）')
    ap.add_argument('--jvm', default='', help='额外的 JVM 参数，空格分隔'); ap.add_argument('--facts', action='store_true', help='告诉每个人这个市场有多大'); ap.add_argument('--loop', type=int, default=0, help='小循环：每次叫醒最多查几次；0 是关'); ap.add_argument('--market-only', action='store_true', help='只唤醒市场角色（有证券账户的人和基金岗位），董事、媒体不动；用项目自带的 startMarket'); ap.add_argument('--off', default='', help='关掉哪些场景，逗号分隔：trading（居民、投资者、基金交易）、governance（董事、经理）、media、research；比如只让公司先跑就写 trading'); ap.add_argument('--desc', default='', help='这一轮改了什么（一句话，打分报告里用）')
    ap.add_argument('--trace', action='store_true'); ap.add_argument('--xmx', default='16g'); ap.add_argument('--media-conc', type=int, default=4); ap.add_argument('--research-conc', type=int, default=2)
    ap.add_argument('--gov', default='', help='治理终端：llm 或 mock；不填是关')
    ap.add_argument('--media-loop', action='store_true', help='媒体人走编辑部终端（转接台 medialoop）'); ap.add_argument('--shares', type=int, default=100000, help='每家公司股数（合股开局 5000），写进规则说明')
    ap.add_argument('--no-yield', action='store_true', help='不动“让路”开关（另有一次运行正在用它时）')
    ap.add_argument('--roster', default='', help='转接台用的人物名册；不填时小镇开局用 roster-v6，其它用 roster-v3')
    ap.add_argument('--pause', default='', help='起跑前先暂停这些人的决定：一个 JSON 文件（人物标识的数组）。被暂停的人不会被叫醒')
    ap.add_argument('--persons2', default='', help='第二段叫醒的名单（JSON 文件）：世界走到 --switch-hm 以后换成这份名单，比如开市那天把居民也叫醒')
    ap.add_argument('--switch-hm', default='', help='换名单的时刻 d:h:m；和 --persons2 一起用')
    ap.add_argument('--persons', default='', help='只叫醒名单里的人：一个 JSON 文件（人物标识的数组）。和 --market-only 二选一')
    a = ap.parse_args()
    run = '%s/runs/%s' % (SHOW, a.name); work = '%s/replay-work/%s' % (PROJ, a.name); os.makedirs(run, exist_ok=True); os.makedirs(work, exist_ok=True)
    log = open(run + '/progress.log', 'a', encoding='utf-8')
    json.dump(json.load(open(a.assign)), open(run + '/assignment.json', 'w', encoding='utf-8'), ensure_ascii=False)
    json.dump(vars(a), open(run + '/run-config.json', 'w', encoding='utf-8'), ensure_ascii=False, indent=1)

    def say(msg):
        line = time.strftime('%H:%M:%S ') + msg; print(line, flush=True); log.write(line + '\n'); log.flush()

    procs = []

    def cleanup(*_):
        for p in procs:
            try:
                p.terminate()
            except Exception:
                pass
        if not a.no_yield:
            subprocess.run([YIELD, '关'], capture_output=True)
        say('已关闭转接台和世界服务' + ('' if a.no_yield else '，已关让路'))
        sys.exit(0)
    signal.signal(signal.SIGTERM, cleanup); signal.signal(signal.SIGINT, cleanup)

    if 'town-loop' in a.mode:
        os.environ['TOWN_LOOP'] = '1'                       # 转接台和各终端据此换成第七版的公司名字和八只股票
    if not a.no_yield:
        subprocess.run([YIELD, '开', str(a.yield_hours or round(a.max_wall / 60 + 0.2, 1)), '股票项目跑模型'], capture_output=True)
    gw_cmd = [sys.executable, SHOW + '/tools/gateway.py', '--port', str(a.gw_port), '--assign', a.assign, '--roster', a.roster or SHOW + ('/config/roster-v7.json' if 'town-loop' in a.mode else '/config/roster-v6.json' if 'town' in a.mode else '/config/roster-v3.json'), '--dir', run]
    if a.force:
        gw_cmd += ['--force', a.force]
    if a.facts:
        gw_cmd += ['--facts']
    if a.media_loop:
        gw_cmd += ['--media-loop']
    if a.shares != 100000:
        gw_cmd += ['--shares', str(a.shares)]
    if a.loop:
        gw_cmd += ['--loop', str(a.loop), '--world', 'http://127.0.0.1:%d' % a.port]
    if a.gov:
        gw_cmd += ['--gov', a.gov]
    if a.desc:
        open(run + '/desc.txt', 'w', encoding='utf-8').write(a.desc)
    if a.max_calls:
        gw_cmd += ['--max-calls', str(a.max_calls)]
    procs.append(subprocess.Popen(gw_cmd, stdout=open(run + '/gateway.out', 'a'), stderr=subprocess.STDOUT))
    cp = '%s:%s/runtime/lib/*' % (os.environ.get('CLASSES', os.path.join(ROOT, 'kernel', 'target', 'classes')), PROJ)      # CLASSES：换一份编译好的内核
    procs.append(subprocess.Popen([JAVA, '-Xmx' + a.xmx, '-Dfile.encoding=UTF-8', '-Dworld.writer.pollMillis=%d' % a.poll] + ([] if a.no_merge else ['-Dworld.autonomy.mergeGroups=true']) + (['-Dworld.autonomy.trace=true'] if a.trace else []) + a.jvm.split() + [ '-Dworld.model.endpoint=http://127.0.0.1:%d/chat/completions' % a.gw_port, '-Dworld.autonomy.quantumMillis=%d' % a.quantum, '-Dworld.live.workers=%d' % a.workers, '-cp', cp,
                                   'edu.cufe.auction.app.WorldWebApp', work, os.environ.get('SANDBOX_SLOTS', '-'), str(a.port), a.mode],
                                  stdout=open(run + '/world.out', 'a'), stderr=subprocess.STDOUT, cwd=PROJ))
    w = World('http://127.0.0.1:%d' % a.port)
    for _ in range(600):
        if procs[-1].poll() is not None:                      # 世界进程自己退出了（多半是开局登记报错）：不用等满十分钟
            say('世界服务启动失败，见 %s/world.out：%s' % (run, open(run + '/world.out', encoding='utf-8', errors='replace').read()[:300].replace('\n', ' '))); cleanup()
        try:
            w.admin_local(); break
        except Exception:
            time.sleep(1)
    else:
        say('世界服务没起来'); cleanup()
    st, r = w.get('/api/admin/routes'); conc = {'trading': a.trading_conc, 'media': a.media_conc, 'governance': a.gov_conc, 'research': a.research_conc, 'evaluation': 1}
    routes = [dict({k: x[k] for k in ('scene', 'slotId', 'model', 'maxCalls', 'maxTotalTokens', 'budgetPolicy')}, enabled=x['scene'] != 'evaluation' and x['scene'] not in a.off.split(','), maxOutputTokens=6000 if a.loop else 1200, maxConcurrency=conc[x['scene']]) for x in r['routes']]
    st, r2 = w.post('/api/admin/routes', {'expectedRevision': r['revision'], 'routes': routes})
    if st != 200:
        say('保存路由失败 %s %s' % (st, r2)); cleanup()
    st, d = w.get('/api/admin/world'); start = hm(a.start_hm); target = hm(a.target_hm)
    if int(d['timeMillis']) < start:
        st, adv = w.post('/api/admin/advance', {'expectedPosition': d['position'], 'targetMillis': str(start)}, timeout=600)
    if a.pause:
        st, d2 = w.get('/api/admin/world'); pos = d2['position']; n_ok = 0
        for person in json.load(open(a.pause, encoding='utf-8')):
            st, pr = w.post('/api/admin/person-decision-pause', {'expectedPosition': int(pos), 'person': person, 'paused': True})
            if st == 200:
                pos = pr['position']; n_ok += 1
            else:
                say('暂停 %s 失败 %s %s' % (person, st, pr))
        say('已暂停 %d 人的决定（这些人本次不会被叫醒）' % n_ok)
    st, au = w.get('/api/admin/autonomy'); st, r = w.get('/api/admin/routes')
    final_target = target; phase2 = bool(a.persons2 and a.switch_hm)
    if phase2:
        target = min(hm(a.switch_hm), final_target)               # 第一段只跑到换名单的时刻
    body = {'action': 'startMarket' if a.market_only else 'start', 'expectedPosition': au['position'], 'expectedRevision': r['revision'], 'targetMillis': str(target), 'stepMillis': '3600000'}
    if a.persons:
        body['persons'] = json.load(open(a.persons, encoding='utf-8'))
    st, res = w.post('/api/admin/autonomy', body)
    say('启动：世界 %s，从 %s 到 %s，返回 %s %s' % (d['runId'], clock(au['timeMillis']), clock(target), st, {k: res.get(k) for k in ('running', 'reason', 'persons', 'error', 'message')} if isinstance(res, dict) else res))
    t0 = time.time(); last_fail = 0; reason = '到墙上时间上限'; last = None; stall = 0; snap_at = time.time()
    while time.time() - t0 < a.max_wall * 60:
        time.sleep(20)
        try:
            st, au = w.get('/api/admin/autonomy')
        except Exception as e:
            say('读状态失败 %s' % e); stall += 3
            if stall >= 15:
                reason = '世界服务五分钟没有回应'; break
            continue
        g = gw_state(a.gw_port); cost = g.get('run_cost') or {}
        say('%s｜周期 %s 调用 %s（模型 %s，自动续等 %s）失败 %s｜本次花费 %s' % (clock(au['timeMillis']), au.get('cycles'), au.get('calls'), g.get('model'), g.get('auto'), au.get('failures'),
                                                           ' '.join('%s %.2f' % kv for kv in cost.items()) or '0'))
        if not au.get('running') and phase2 and au.get('reason') == 'TARGET_REACHED':
            phase2 = False                                         # 第一段到点了：换成第二份名单，接着跑到最终目标
            st, r2 = w.get('/api/admin/routes')
            body2 = {'action': 'start', 'expectedPosition': au['position'], 'expectedRevision': r2['revision'], 'targetMillis': str(final_target), 'stepMillis': '3600000',
                     'persons': json.load(open(a.persons2, encoding='utf-8'))}
            st, res = w.post('/api/admin/autonomy', body2)
            say('换名单：从 %s 起叫醒第二份名单，返回 %s %s' % (clock(au['timeMillis']), st, {k: res.get(k) for k in ('running', 'reason', 'persons', 'error', 'message')} if isinstance(res, dict) else res))
            if st != 200 or not (isinstance(res, dict) and res.get('running')):
                reason = '换名单以后没能启动'; break
            continue
        if not au.get('running'):
            reason = '项目自己停了：%s' % au.get('reason'); break
        if any(g.get('cost', {}).get(p, 0) >= c for p, c in (g.get('caps') or {}).items()):
            reason = '有一家模型到了花费上限'; break
        if a.max_calls and (g.get('model') or 0) >= a.max_calls:
            reason = '到调用上限'; break
        if (au.get('failures') or 0) - last_fail >= 25:
            reason = '20 秒内失败 25 次以上'; break
        last_fail = au.get('failures') or 0
        key = (au.get('timeMillis'), au.get('calls')); stall = stall + 1 if key == last else 0; last = key
        snap_accounts(w, run, au.get('timeMillis'))               # 每进入新的一个世界日，记一份账户快照
        if time.time() - snap_at > 300:
            snap_at = time.time()
            try:
                st, d = w.get('/api/admin/world'); tables = {}
                for name in ('orders', 'trades', 'receipts'):
                    st, t = w.get('/api/admin/course/%s' % name, timeout=30)
                    tables[name] = [dict(zip(t['columns'], row)) for row in t['rows']] if st == 200 else []
                json.dump(tables, open(run + '/tables.json', 'w', encoding='utf-8'), ensure_ascii=False)
                say('　　快照：委托 %d 张，成交 %d 笔' % (len(tables['orders']), len(tables['trades'])))
            except Exception as e:
                say('快照失败 %s' % e)
        if stall >= 15:
            reason = '五分钟没有任何进展'; break
    try:
        w.post('/api/admin/autonomy', {'action': 'stop'}); time.sleep(6)
        st, au = w.get('/api/admin/autonomy'); st, d = w.get('/api/admin/world'); tables = {}
        for name in ('orders', 'trades', 'receipts'):
            st, t = w.get('/api/admin/course/%s' % name, timeout=60)
            tables[name] = [dict(zip(t['columns'], row)) for row in t['rows']] if st == 200 else []
        json.dump(tables, open(run + '/tables.json', 'w', encoding='utf-8'), ensure_ascii=False)
        snap_accounts(w, run, d['timeMillis'], force=True)
        g = gw_state(a.gw_port)
        summary = {'name': a.name, 'runId': d['runId'], 'stopReason': reason, 'simEnd': int(d['timeMillis']), 'simEndClock': clock(d['timeMillis']), 'position': d['position'], 'wallSeconds': round(time.time() - t0),
                   'autonomy': {k: au.get(k) for k in ('cycles', 'calls', 'failures', 'persons')}, 'gateway': {k: g.get(k) for k in ('calls', 'auto', 'model', 'run_cost', 'cost')},
                   'orders': len(tables['orders']), 'trades': len(tables['trades']), 'journal': work}
        json.dump(summary, open(run + '/summary.json', 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
        say('结束：%s｜世界停在 %s｜委托 %d 张，成交 %d 笔｜墙上 %d 秒' % (reason, clock(d['timeMillis']), len(tables['orders']), len(tables['trades']), time.time() - t0))
    except Exception as e:
        say('收尾出错 %s' % e)
    cleanup()


if __name__ == '__main__':
    main()
