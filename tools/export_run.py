#!/usr/bin/env python3
"""把一次原生管线运行导出成上帝视角界面用的数据。

来源全部是这次运行自己的记录：
  - 项目账本（journal）：公开文件和稿件、阅读完成、治理动作、工资账单、开户、委托回报、成交；
  - 转接台日志（gateway.jsonl / prompts.jsonl）：每个人每次看到了什么、模型原话、整理后的决定、用的哪个模型、花费；
  - 名册和模型分配表。
运行还在进行时也能导（读到账本最后一个完整的帧为止）。

用法：python3 export_run.py 运行名 [输出目录，默认 ui/data]

小镇开局（公司先经营、后开市）的运行，另外写一份 town.js：每天收盘时各公司的现金、收入、应收、借款，
期末报告、董事会、银行和分红（见 town_export.py；和这里同一遍读账本，不重复读）。
"""
import collections
import gzip
import hashlib
import json
import os
import re
import struct
import sys

HOME = os.path.expanduser('~')
ROOT = os.environ.get('SANDBOX_ROOT') or os.path.dirname(os.path.dirname(os.path.abspath(__file__)))   # 仓库根目录
SHOW = ROOT
PROJ = os.path.join(ROOT, 'kernel')
DAY = 86_400_000


def frames(path):
    """逐帧读账本；遇到没写完的最后一帧就停。"""
    with open(path, 'rb') as f:
        while True:
            head = f.read(8)
            if len(head) < 8:
                return
            length, check = struct.unpack('>ii', head)
            if check != ~length:
                return
            size = length & 0x7FFFFFFF; payload = f.read(size); digest = f.read(32)
            if len(payload) != size or len(digest) != 32 or hashlib.sha256(payload).digest() != digest:
                return
            yield json.loads(gzip.decompress(payload) if length < 0 else payload)


def J(x):
    if isinstance(x, str):
        try:
            return json.loads(x)
        except ValueError:
            return x
    return x


def person_of(task_or_cmd):
    """'decT:31:person-decision:household-019:1:31' → ('household-019', 'person-decision:household-019:1')"""
    parts = str(task_or_cmd or '').split(':')
    if 'person-decision' in parts:
        i = parts.index('person-decision')
        if len(parts) > i + 2:
            return parts[i + 1], ':'.join(parts[i:i + 3])
    return None, None


def main():
    name = sys.argv[1]; out = sys.argv[2] if len(sys.argv) > 2 else SHOW + '/ui/data'
    run = '%s/runs/%s' % (SHOW, name); work = '%s/replay-work/%s' % (PROJ, name); os.makedirs(out, exist_ok=True)
    journal = next(os.path.join(work, f) for f in os.listdir(work) if f.endswith('.journal'))
    rc = json.load(open(run + '/run-config.json', encoding='utf-8')) if os.path.exists(run + '/run-config.json') else {}
    roster = json.load(open(rc.get('roster') or SHOW + ('/config/roster-v6.json' if 'town' in str(rc.get('mode')) else '/config/roster-v3.json'))); assign = json.load(open(run + '/assignment.json' if os.path.exists(run + '/assignment.json') else SHOW + '/config/model-assignment.json'))['assign']
    account_owner = {}

    docs, events, orders, trades, cancels = [], [], {}, [], []
    action_time = {}; action_report = collections.defaultdict(list); now = 0; run_id = None; nframes = 0; securities = []
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import town_export
    snap_rows = []
    for l in (open(run + '/accounts.jsonl', encoding='utf-8') if os.path.exists(run + '/accounts.jsonl') else []):
        try:
            snap_rows.append(json.loads(l))
        except ValueError:
            pass
    town = town_export.TownTracker([r['time'] for r in snap_rows])
    media_story, media_pub, media_seen = {}, {}, {}          # 媒体：稿件正文、发稿、读到的公开稿
    for fr in frames(journal):
        nframes += 1; run_id = run_id or fr.get('runId'); doc = None; report_t = None
        for e in fr.get('events', []):
            t = e.get('type'); p = J(e.get('payload'))
            town.feed(t, p, now)
            if t == 'CLOCK_ADVANCED_V1':
                now = int(p['timeMillis'])
            elif t == 'OPENING_REGISTRY_V1':
                securities = p.get('securities', [])
                for a in p.get('allocations', []):
                    pass
            elif t == 'DECISION_DISPATCH_V1':
                action_time[p['actionId']] = int(p['dispatchTimeMillis']); now = max(now, int(p['dispatchTimeMillis']))
            elif t == 'TASK_COMPLETED_V1' and isinstance(p, dict) and p.get('docId') and p.get('title') is not None:
                doc = {'docId': p['docId'], 'version': p.get('version', 1), 'title': p['title'], 'body': p.get('body') or '', 'publisher': p.get('publisherPartyId'), 'audience': p.get('audienceKind'), 't': now}
            elif t == 'INFORMATION_REPORT_V1' and isinstance(p, dict):
                report_t = p.get('timeMillis')
                if doc is not None and p.get('accepted') is False:
                    doc = None
            elif t == 'MEDIA_TASK_V1' and isinstance(p, dict) and p.get('kind') in ('MEDIA_STORY_SUBMIT_V1', 'MEDIA_STORY_PUBLISH_V1'):
                # 媒体稿件：交稿时的标题和正文、发稿的时间和编辑（发出去的稿子在账本里只有一条“文档变了”的状态差，没有正文）
                try:
                    a = J(p.get('payload')); b = J(a.get('body')); c = J(b.get('body'))
                except (ValueError, TypeError, AttributeError):
                    c = None
                if isinstance(c, dict) and c.get('storyId'):
                    if p['kind'] == 'MEDIA_STORY_SUBMIT_V1':
                        media_story[c['storyId']] = {'title': c.get('title'), 'body': c.get('body') or '', 'by': a.get('personPartyId'), 't': int(p.get('dueTimeMillis') or now)}
                    else:
                        media_pub.setdefault(c['storyId'], {'t': int(p.get('dueTimeMillis') or now), 'by': a.get('personPartyId'), 'desk': b.get('organizationPartyId')})
            elif t == 'INFORMATION_OBSERVATION_V1':
                if str(p.get('docId') or '').startswith('media-public:') and p['docId'] not in media_seen:
                    media_seen[p['docId']] = {'title': p.get('title'), 't': int(p.get('completedAt') or now)}
                events.append({'t': int(p.get('completedAt') or now), 'type': 'read', 'person': p.get('personPartyId'), 'docId': p.get('docId'), 'title': p.get('title')})
            elif t in ('ROLE_TRADING_REPORT_V1', 'ENGINEERING_REPORT_V1') and isinstance(p, dict):
                pid, aid = person_of(p.get('taskId') or p.get('commandId'))
                if aid:
                    action_report[aid].append({'kind': p.get('kind'), 'accepted': p.get('accepted'), 'reason': p.get('reason'), 't': p.get('timeMillis')})
                if t == 'ENGINEERING_REPORT_V1':
                    events.append({'t': int(p.get('timeMillis') or now), 'type': 'board', 'person': pid, 'company': p.get('companyPartyId'), 'kind': p.get('kind'), 'accepted': p.get('accepted'), 'reason': p.get('reason')})
            elif t == 'EXCHANGE_ORDER_REPORT_V1':
                pid, aid = person_of(p.get('taskId'))
                if aid:
                    action_report[aid].append({'kind': p.get('kind'), 'accepted': p.get('accepted'), 'reason': p.get('reason'), 't': p.get('timeMillis'), 'orderId': p.get('orderId'), 'tradeIds': p.get('tradeIds')})
                if p.get('kind') == 'EXCHANGE_ORDER_V1' and p.get('orderId') is not None:
                    orders[str(p['orderId'])] = {'id': str(p['orderId']), 't': int(p['timeMillis']), 'person': pid, 'action': aid, 'accepted': p.get('accepted'), 'reason': p.get('reason')}
                for oid in p.get('cancelledOrderIds') or []:
                    cancels.append({'t': int(p['timeMillis']), 'id': str(oid), 'why': p.get('kind')})
            elif t == 'COMPANY_BOARD_REPORT_V1' and isinstance(p, dict):
                pid, aid = person_of(p.get('taskId'))
                if aid:
                    action_report[aid].append({'kind': '董事会', 'accepted': p.get('accepted'), 'reason': p.get('reason'), 't': now})
                events.append({'t': now, 'type': 'board', 'person': pid, 'company': p.get('company'), 'kind': None, 'action': aid, 'accepted': p.get('accepted'), 'reason': p.get('reason')})
            elif t.endswith('_REPORT_V1') and t not in ('INFORMATION_REPORT_V1',) and isinstance(p, dict) and (p.get('taskId') or p.get('commandId')):
                pid, aid = person_of(p.get('taskId') or p.get('commandId'))
                if aid:
                    action_report[aid].append({'kind': p.get('kind') or t.replace('_REPORT_V1', ''), 'accepted': p.get('accepted'), 'reason': p.get('reason'), 't': p.get('timeMillis') or now})
            elif t == 'CASH_TRANSFERRED_V1' and isinstance(p, dict):
                events.append({'t': now, 'type': 'cash', 'from': p.get('fromId'), 'to': p.get('toId'), 'amount': p.get('amount'), 'what': (p.get('capital') or {}).get('evidenceRef') or p.get('commandId')})
            elif t == 'PERSONAL_SECURITIES_ACCOUNT_OPENED_V1':
                events.append({'t': int(p.get('timeMillis') or now), 'type': 'account', 'person': p.get('personPartyId')}); account_owner[p.get('accountId')] = p.get('personPartyId')
        if doc:
            if report_t is not None:
                doc['t'] = int(report_t)
            docs.append(doc)

    # 发出去的媒体稿：有人读到过的公开稿（media-public:编号:编辑部:稿件号），正文取最后一次交稿的那一版
    have = {d['docId'] for d in docs}
    for did, seen in media_seen.items():
        if did in have: continue
        sid = did.split(':', 3)[3] if did.count(':') >= 3 else did
        st, pb = media_story.get(sid, {}), media_pub.get(sid, {})
        docs.append({'docId': did, 'version': 1, 'title': seen.get('title') or st.get('title') or '媒体稿件', 'body': st.get('body') or '', 'publisher': pb.get('by') or st.get('by'),
                     'audience': 'PUBLIC', 't': min(pb.get('t') or seen['t'], seen['t']), 'desk': pb.get('desk') or did.split(':')[2]})
    tables = json.load(open(run + '/tables.json')) if os.path.exists(run + '/tables.json') else {'orders': [], 'trades': [], 'receipts': []}
    for o in tables['orders']:
        d = orders.setdefault(o['订单号'], {'id': o['订单号'], 't': int(o['受理毫秒'])})
        pid, aid = person_of(o['委托任务'])
        d.update(person=d.get('person') or pid, action=d.get('action') or aid, account=o['账户'], symbol=o['标的'], side=o['方向'], kind=o['类型'], price=float(o['限价']) if o['限价'] else None, qty=int(o['数量']), filled=int(o['已成交']), status=o['状态'])
        account_owner.setdefault(o['账户'], pid)
    for t in tables['trades']:
        trades.append({'id': t['成交号'], 't': int(t['成交毫秒']), 'symbol': t['标的'], 'price': float(t['成交价']), 'qty': int(t['股数']), 'buyOrder': t['买方订单'], 'sellOrder': t['卖方订单'],
                       'buyer': account_owner.get(t['买方账户'], t['买方账户']), 'seller': account_owner.get(t['卖方账户'], t['卖方账户'])})

    # 决定：转接台日志
    decisions = []; prompts = {}; by_key = {}
    for aid, t in action_time.items():
        by_key[(aid.split(':')[1], t)] = aid
    listing_ref = {}                                         # 股票 → (上市参考价, 第一次看到的时间, 来源)
    REF_RE = re.compile(r'"symbol":\s*"([A-Z0-9-]+)",\s*"lastPrice"(?:(?!"symbol").){0,900}?"referencePrice":\s*"([\d.]+)",\s*"referenceSource":\s*"(\w+)"', re.S)
    if os.path.exists(run + '/prompts.jsonl'):
        for line in open(run + '/prompts.jsonl', encoding='utf-8'):
            try:
                p = json.loads(line)                        # 运行还在写时最后一行可能没写完
            except ValueError:
                continue
            prompts[p['n']] = {'user': p['user'], 'raw': p['raw']}
            # 上市参考价：开局里写的 initialReferencePrice 只是占位，真正的上市参考价（例如按第一期每股净资产）
            # 在开市后人们看到的行情里（market[].referencePrice / priceBand.basis）。按时间取每只股票第一次看到的那个
            if '"referencePrice"' in p['user']:
                for m in REF_RE.finditer(p['user']):
                    sym, px, src = m.group(1), m.group(2), m.group(3)
                    if sym not in listing_ref or (p.get('simTime') or 0) < listing_ref[sym][1]:
                        listing_ref[sym] = (float(px), p.get('simTime') or 0, src)
            if p.get('looks'):                              # 小循环：他中途查了什么、查到了什么
                prompts[p['n']]['looks'] = p['looks']
    counts = collections.Counter(); cost = collections.Counter(); auto_by = collections.Counter()
    stash = {}                                               # 模型想得太久：世界先拿到“还在想”（busy），想好的那份（detached）在下次叫醒时才交出（late）
    for line in open(run + '/gateway.jsonl', encoding='utf-8'):
        try:
            r = json.loads(line)
        except ValueError:
            continue
        counts[r.get('mode') or 'error'] += 1
        if r.get('detached'):
            stash[r['person']] = r; continue
        if r.get('mode') == 'late':
            base = stash.pop(r['person'], None)
            if not base:
                continue
            r = dict(base, simTime=r['simTime'], late=True, lateFrom=base['simTime']); r.pop('detached', None)
        if r.get('mode') in ('auto', 'busy') or (r.get('mode') == 'secretary' and r.get('tool') == 'role.wait'):   # 秘书代办的“接着等”也没叫模型，和自动续等一样只计数
            auto_by[r['person']] += 1; continue
        args = r.get('args') if isinstance(r.get('args'), dict) else {}
        co = r.get('company') or args.get('companyPartyId') or args.get('companyId') or town_export.company_of_person(r['person'])
        d = r.get('decision') or {}; aid = by_key.get((r['person'], r['simTime']))
        cost[r.get('model')] += r.get('cost') or 0
        decisions.append({'n': r['n'], 't': r['simTime'], 'person': r['person'], 'model': r.get('model'), 'mode': r.get('mode'), 'tool': r.get('tool'), 'args': r.get('args'),
                          'basis': d.get('basis'), 'review': d.get('reviewAfterMillis'), 'watch': d.get('marketWatch'), 'fixes': r.get('fixes') or [], 'alsoRead': r.get('alsoRead'), 'seconds': r.get('seconds'), 'cost': r.get('cost'),
                          'usage': r.get('usage'), 'error': r.get('error'), 'reports': action_report.get(aid, []) if aid else [], 'hasPrompt': r['n'] in prompts,
                          'looks': [(x.get('look') or '') + (':' + str(x.get('symbol')) if x.get('symbol') else '') for x in r.get('looks') or []] or None, 'note': r.get('note'),
                          'co': co if co in town_export.CO_IDS else None, 'gov': r.get('gov'), 'meeting': r.get('meeting'), 'late': r.get('lateFrom')})

    tool_by_aid = {}
    for (pid, t), aid in by_key.items():
        pass
    for d in decisions:
        aid = by_key.get((d['person'], d['t']))
        if aid:
            tool_by_aid[aid] = d.get('tool')
    for e in events:
        if e.get('type') == 'board' and e.get('action'):
            e['tool'] = tool_by_aid.get(e['action'])
    seen = set(); uniq = []                       # 同一个动作的“开始办理”和“办结”各有一条回执，界面里只留一条（保留被拒的那条）
    for e in sorted(events, key=lambda e: (e['t'], e.get('accepted') is not False)):
        key = (e.get('type'), e.get('person'), e.get('action'), e.get('docId'), e.get('from'), e.get('to'), e.get('what')) if e.get('type') in ('board',) else None
        if key and key in seen:
            continue
        if key:
            seen.add(key)
        uniq.append(e)
    events = uniq
    people = []
    first_prompt = {}
    for d in decisions:
        if d['hasPrompt'] and d['person'] not in first_prompt:
            first_prompt[d['person']] = prompts[d['n']]['user']
    investor_by = {}
    for line in open(run + '/gateway.jsonl', encoding='utf-8'):
        if '"investor"' in line:
            try:
                g = json.loads(line)
            except ValueError:
                continue
            if g.get('investor'):
                investor_by[g['person']] = g['investor']
    for r in roster:
        p = {'id': r['id'], 'name': r['name'], 'kind': r['kind'], 'roles': r['roles'], 'model': assign.get(r['id']), 'netWorth0': r.get('netWorth'), 'auto': auto_by.get(r['id'], 0)}
        nb = next((f for f in ('%s/notebooks/%s.history.jsonl' % (run, r['id']), '%s/notebooks/%s.jsonl' % (run, r['id'])) if os.path.exists(f)), None)   # 本人写过的全部笔记（含已被挤掉的）
        if nb:
            p['notebook'] = [{'t': x['t'], 'note': x['note'], 'about': x.get('about'), 'kind': x.get('kind'), 'symbol': x.get('symbol')} for x in (json.loads(l) for l in open(nb, encoding='utf-8'))]
        if r['id'] in investor_by:                    # 新开局里的全职个人投资者：单列一类，带上投资风格
            p['kind'] = '全职投资者'; p['style'] = investor_by[r['id']]
        fp = first_prompt.get(r['id'])
        if fp and r['kind'] == '居民':
            try:
                a, b = fp.split('\n', 2)[:2]; a = json.loads(a); b = json.loads(b)      # 第一行是“你”和“目标”，第二行是此刻的情况，后面是给模型的提示语
                p['profile'] = a.get('你'); p['account0'] = b.get('账户'); p['holdings0'] = b.get('持仓')
            except ValueError:
                pass
        people.append(p)

    companies = [{'symbol': s['symbol'], 'issuer': s.get('issuerOrganizationId'), 'shares': s.get('issuedShares'), 'ref': s.get('initialReferencePrice')} for s in securities]
    for c in companies:                                       # 有开市后看到的上市参考价就用它，开局占位价留在 ref0
        if c['symbol'] in listing_ref and listing_ref[c['symbol']][0] != c['ref']:
            c['ref0'] = c['ref']; c['ref'] = listing_ref[c['symbol']][0]; c['refSource'] = listing_ref[c['symbol']][2]
    end = max([now] + [d['t'] for d in decisions] + [t['t'] for t in trades])
    summary = json.load(open(run + '/summary.json')) if os.path.exists(run + '/summary.json') else {}
    RUN = {'meta': {'name': name, 'runId': run_id, 'frames': nframes, 'start': min([d['t'] for d in decisions] or [0]), 'end': end, 'counts': dict(counts), 'costByModel': {k: round(v, 3) for k, v in cost.items() if k},
                    'summary': summary, 'note': '全部数据来自这次运行的项目账本和转接台日志', 'town': bool(town.town_loop)},
           'companies': companies, 'people': people, 'docs': docs, 'events': sorted(events, key=lambda e: e['t']), 'orders': sorted(orders.values(), key=lambda o: o['t']),
           'trades': sorted(trades, key=lambda t: (t['t'], int(t['id']))), 'cancels': cancels, 'decisions': decisions}
    open(out + '/run.js', 'w', encoding='utf-8').write('window.RUN = ' + json.dumps(RUN, ensure_ascii=False) + ';\n')
    # 每次决定的“看到了什么 / 原话”分块存，界面按需加载
    ns = sorted(prompts); CH = 150
    for old in [f for f in os.listdir(out) if f.startswith('prompts-')]:
        os.remove(os.path.join(out, old))
    for i in range(0, len(ns), CH):
        chunk = {n: prompts[n] for n in ns[i:i + CH]}
        open('%s/prompts-%03d.js' % (out, i // CH), 'w', encoding='utf-8').write('window.PROMPTS = Object.assign(window.PROMPTS || {}, ' + json.dumps(chunk, ensure_ascii=False) + ');\n')
    idx = {str(n): i // CH for i, n in enumerate(ns)}
    open(out + '/prompt-index.js', 'w', encoding='utf-8').write('window.PROMPT_CHUNK = ' + json.dumps(idx) + ';\n')
    if town.town_loop:
        town_export.write(town, snap_rows, out)
    elif os.path.exists(out + '/town.js'):
        os.remove(out + '/town.js')
    print('导出 %s：帧 %d，决定 %d（另有自动续等 %d），文件 %d，事件 %d，委托 %d，成交 %d，撤单 %d；run.js %.0f KB' % (
        name, nframes, len(decisions), sum(auto_by.values()), len(docs), len(events), len(orders), len(trades), len(cancels), os.path.getsize(out + '/run.js') / 1024))


if __name__ == '__main__':
    main()
