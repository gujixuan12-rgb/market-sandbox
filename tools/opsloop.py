#!/usr/bin/env python3
"""经营终端：在任经理每次被叫醒时看到的一页。

项目给经理的原始输入有三万多字，其中真正和经营有关的只有几千字：本行业的经营台账（现金、库存、合同、报价、预算余额、
最近的回执，项目自己已经把每个动作要填的字段写在里面）、董事会批的预算、可用动作的参数表。其余是行情、通用说明和别的岗位用不上的内容。
经营终端只给他这几千字，再加三样可以查的东西：读过的资料、公司的开局资料、还没读的资料目录。

经营上的每个决定都由经理本人（模型）做，终端不替他拿主意，也不改他的动作；世界照常核对权限、预算、现金和时间。
"""
import json
import re
import govloop

DAY = 86_400_000; MIN = 60_000
ACT_TOOLS = ('hydro.act', 'aged.act', 'digital.act', 'resource.act')      # 这几个行业动作的 arguments 里所有值都必须是文本
REQUEST = 'budget.request'                                                   # 终端里的动作：向董事会申请预算（不是世界里的工具）
OUTCOME = {'INTENT': '已提交，世界已受理并执行（结果见台账的回执）', 'WAIT': '等待', 'TECHNICAL_FAILED': '没有执行：格式或参数不对', 'REJECTED': '被拒绝'}
# 第八批内核新加的两个拒绝原因：回执里只有英文代码，这里给经理一句中文解释
REASON_TEXT = {'BUYER_CANNOT_PAY': '买家账上的钱不够付清已挂账的货款加这一笔，系统不让卖（等买家有钱了再卖）',
               'CUSTOMER_PRODUCT_MISMATCH': '这个客户只买指定的那一种产品（等创新药的病人只买 NEW-P），签别的产品会被拒'}
CO_NAMES = {'aged-company': '岚醴酒业', 'digital-company': '云岫数智', 'eng-a': '栖构工程', 'hydro': '清峦水电', 'mfg-struct': '衡储能源', 'mfg-tech': '澄曜光联',
            'mfg-versa': '砺晶新材', 'north': '澜衡银行', 'pharma': '循证医药', 'resources': '朔川资源'}
import townloop_names as _TL
if _TL.LOOP:
    CO_NAMES.update(_TL.CO)
MGR_TOOLS = ('operations.', 'hydro.', 'digital.', 'aged.', 'resource.', 'research.', 'engineering.', 'bank.', 'periodic.', 'labor.', 'company.', 'issuer.')
KEEP = ('issuerCredit', 'managerships', 'namedLabor')


def dumps(o):
    return json.dumps(o, ensure_ascii=False, separators=(',', ':'))


def hm(t):
    r = int(t) % DAY; return '第%d天 %02d:%02d' % (int(t) // DAY + 1, r // 3600000, r % 3600000 // 60000)


def trim(node):
    """经营台账里的回执很多是系统自动结算的流水：只留最近几条人为动作和被拒的。"""
    if isinstance(node, list):
        return [trim(x) for x in node]
    if not isinstance(node, dict):
        return node
    out = {}
    for k, v in node.items():
        if k == 'reportsHistory':
            continue
        if k == 'reports' and isinstance(v, list):
            human = [r for r in v if isinstance(r, dict) and r.get('action') != 'SETTLE'][-6:]
            rejected = [r for r in v if isinstance(r, dict) and r.get('accepted') is False][-4:]
            out[k] = human + [r for r in rejected if r not in human]
            continue
        out[k] = trim(v)
    return out


def company_of(inp):
    for a in inp.get('appointments') or []:
        if a.get('role') == 'COMPANY_MANAGER' and a.get('organizationPartyId') in CO_NAMES:
            return a
    return None


# 每家公司的动作各占哪一类预算（对照 WorldRuntime 里 reserveBudget 的类别；真跑里云岫数智只申请了采购额度，试点一整期都被拒）
BUDGET_USE = {
    'digital-company': '试点 BEGIN_PILOT、验证 BEGIN_VALIDATION、交付服务 DELIVER 花的都是“生产人工”（PRODUCTION_LABOR）额度；这家公司用不到采购额度。',
    'aged-company': '收原料 RECEIVE_RAW 花“采购”（PROCUREMENT）额度；投产 PRODUCE 花“生产人工”（PRODUCTION_LABOR）额度。两类都要申请。',
    'mfg-tech': '订料 ORDER_MATERIAL 花“采购”（PROCUREMENT）额度；开工生产 START_BATCH 花“生产人工”（PRODUCTION_LABOR）额度。两类都要申请。',
    'mfg-versa': '订料 ORDER_MATERIAL 花“采购”（PROCUREMENT）额度；开工生产 START_BATCH 花“生产人工”（PRODUCTION_LABOR）额度。两类都要申请。',
    'resources': '开采、发电、送煤、扩产这些要付钱的动作，花的都是“采购”（PROCUREMENT）额度；这家公司用不到生产人工额度。'
                 '另外：取暖煤的买家天冷了手里才有钱（大约第 60 天入冬以后），电网只在水电交不够时才向你买电；天暖时卖出去的煤和电只能挂账，要等买家有钱才收得回，一笔货款必须整笔付清；新版本里买家付不起时系统直接不让卖（BUYER_CANNOT_PAY）。',
    'hydro': '检修 MAINTENANCE 花“采购”（PROCUREMENT）额度；放水发电本身不占预算。',
    'eng-a': '开工 startWork 一次要同时占两类额度：这段活的成本（工日数 × 单位成本）里约六成算“生产人工”（PRODUCTION_LABOR），约四成算“采购”（PROCUREMENT，分包和材料）。'
             '哪一类不够都开不了工，所以两类都要申请。例：开 10 个工日、单位成本 40 的活，要生产人工 240、采购 160；开 8 个工日、单位成本 260 的活，要生产人工 1248、采购 832。',
}


def page(person, name, inp):
    E = inp.get('engineering') or {}; P = inp.get('profile') or {}; now = int(inp['time']); ap = company_of(inp); co = ap['organizationPartyId']
    duty = E.get('personalDuty') or {}
    d = {'你': '%s，%s（%s）的经理，任期到第 %d 天。你本人持有公司 1%% 的股份。' % (name, CO_NAMES[co], co, int(ap.get('endsAt') or 0) // DAY),
         '现在': {'time': now, '时刻': hm(now), '办公时段': '09:00–12:00、13:00–15:00（工作日）', '此刻在办公时段内': bool(duty.get('routineOpen')), '本期': '第 %d 期（30 天一期，第 %d 天结束）' % (now // (30 * DAY), (now // (30 * DAY) + 1) * 30)},
         '目标': [{'id': o.get('id'), '内容': o.get('purpose')} for o in (E.get('deliberation') or {}).get('objectives') or []]}
    for k, v in E.items():
        if v and (k.endswith('Operations') or k in KEEP):
            d[k] = trim(v)
    rd = (E.get('deliberation') or {}).get('recentDecisions') or []
    outs = []
    for x in rd[:4]:
        if isinstance(x, dict):
            outs.append('%s %s → %s%s' % (hm(x.get('observedAt') or 0), x.get('tool'), OUTCOME.get(x.get('outcome'), x.get('outcome')),
                                          '（%s%s）' % (x.get('protocolReason') or x.get('reason'), '：' + REASON_TEXT[x.get('protocolReason') or x.get('reason')] if (x.get('protocolReason') or x.get('reason')) in REASON_TEXT else '') if (x.get('protocolReason') or x.get('reason')) else ''))
    if outs:
        d['你最近几次动作（从近到远）'] = outs
    with govloop.LOCK:
        pk = (govloop.STATE.get('packets') or {}).get(co)
    if co in BUDGET_USE:
        d['哪类动作花哪类预算'] = BUDGET_USE[co] + ' 申请时类别填错，批下来的额度也用不上，动作会被拒（BUDGET_EXCEEDED）。'
    if co != 'north':
        d['预算申请'] = ('还没有向董事会申请过。' if not pk else '你在 %s 提交的申请：%s。计划：%s。状态：%s' % (
            hm(pk['time']), govloop.lines_text(pk['lines']), pk.get('plan'), {'pending': '已交给董事会秘书，等主席召集会议', 'convened': '董事会正在审议（会议 %s）' % pk.get('meeting'),
                                                                         'approved': '已批准并生效', 'rejected': '被董事会否决（%s）' % pk.get('tally')}.get(pk.get('status'), pk.get('status'))))
    read = [x for x in P.get('readExperiences') or [] if isinstance(x, dict)]; seen = {(x.get('docId'), x.get('version')) for x in read}
    d['资料'] = {'读过的（可用 look 重看）': [x.get('docId') for x in read][-10:],
               '还没读的': [{'docId': c['docId'], 'version': c['version'], '标题': c.get('title'), '约几分钟': round((c.get('readDurationMillis') or 0) / 60000, 1)}
                        for c in P.get('catalog') or [] if (c.get('docId'), c.get('version')) not in seen and (co in str(c.get('docId')) or (co == 'eng-a' and 'opportunity' in str(c.get('docId'))) or str(c.get('docId')).startswith('cert:'))][:10]}
    if P.get('activeReadings'):
        d['正在读'] = P['activeReadings']
    tools = [t for t in inp.get('tools') or [] if (t['name'].startswith(MGR_TOOLS) and not t['name'].startswith('periodic.')) or t['name'] in ('role.reading.start', 'role.wait')]   # 期末报告由秘书代办
    if co != 'north':
        tools.append({'name': REQUEST, 'parameters': [{'name': 'lines', 'type': 'array，每项 {"period":期号,"category":"PROCUREMENT 或 PRODUCTION_LABOR","amount":"金额，两位小数"}'},
                                                       {'name': 'plan', 'type': 'string，这笔预算打算怎么用、预计什么时候回款，不超过 300 字'}],
                      'procedure': '向董事会申请预算。董事会秘书把申请和计划分发给各位董事，主席召集预算会议，表决通过并实施后预算才生效，一般要一两个小时。董事要看到具体用途和回款安排才会批。'
                                   'amount 是这一期这一类的总上限（已经花掉的、已经下单还没付的都算在内），不是在原有额度上追加多少：原来批了 1 万、已用 8 千、还想再用 5 千，就填 13000.00；填得比已用的还少会被驳回。'
                                   '申请已经交上去、还在等董事会的时候不要重复申请；申请前先算清楚要买几件、单价多少，别超过公司账上付得起的钱。'})
    d['此刻可用的动作（参数表）'] = tools
    if co == 'eng-a':                                       # 真跑里开工 42 次只成功 3 次：period 填成了毫秒或工期，世界按“这一期没有预算”拒（BUDGET_NOT_SET）
        cur = now // (30 * DAY)
        d['开工时 period 怎么填'] = 'engineering.startWork 的 period 是预算期号：现在是第 %d 期，就填 %d。不是毫秒，也不是工期；填错了会按“这一期没有预算”（BUDGET_NOT_SET）被拒。' % (cur, cur)
    tb = TOWN.get('tb')
    if tb:
        d['镇上公开的消息'] = '；'.join(str(tb[k]) for k in ('date', 'temperature', 'fluNotice', 'weather', 'festival', 'outsideOrders') if tb.get(k))
    # 千问 4 前缀缓存：基本不变的（身份、预算类别、参数表）放最前面，每次都变的（时刻、台账、最近动作）放后面
    first = ('你', '哪类动作花哪类预算', '此刻可用的动作（参数表）')
    d = {**{k: d[k] for k in first if k in d}, **{k: v for k, v in d.items() if k not in first}}
    return dumps(d), co


SYSTEM = ('你是一座虚构小镇上一家上市公司的经理，由董事会任命，对公司的经营负责。请完全站在这位经理的处境上，为公司的长远利益独立判断。\n\n'
          '【小镇】镇上有十家上市公司，各有董事会；全镇一百户居民，很多人持有这些公司的股票，交易所开市以后大家会根据公司的经营和报告来买卖。'
          '公司每 30 天一期，期末要出经营报告：由你编制，三位以上董事批准后公开。没人经营的时候，固定费用和折旧照样发生。\n\n'
          '【时间】time 是开局起的毫秒数，一天 86,400,000 毫秒，开局那天是周一。你只能在办公时段里发起新动作；已经排上的事（到货、生产、试点）到时会自己完成。\n\n'
          '【你面前有什么】每次叫你，给你一页“此刻”：本行业的经营台账（现金、库存、合同、报价、预算余额、最近的回执；每个动作要填的字段写在台账的 actionFields 里）、'
          '董事会批的预算（预算是每期可以新承诺的支出上限，不是现金；没有预算的类别不能花）、你最近几次动作的结果、可用动作的参数表。'
          '台账里的数字就是你能依据的全部事实，没写的不要编。\n\n'
          '【可以查的】回复 {"look":"doc","docId":"…"} 重看一份读过的资料全文；{"look":"evidence"} 重看公司的开局资料。一次查一样，这次叫醒最多查 2 次，查东西不花时间。'
          '没读过的资料要用动作 role.reading.start 去读，要花时间。\n\n'
          '【决定】只做一件事，回复：{"tool":"动作名","args":{…},"decision":{"objective":"目标 id","basis":"一两句话的理由","reviewAfterMillis":毫秒数}}\n'
          '等待用 role.wait（不带 args）。args 严格按参数表和台账里的字段说明填，标识符（公司、合同、物料、客户）原样取自台账。'
          'objective 原样取“目标”里的一个 id。reviewAfterMillis 是多久以后再来叫你：手头有在途的事就等到它办完，没有就隔几小时到一天看一次，不要习惯性地写一分钟。'
          '动作被拒绝不要紧，回执里有原因，下次改。\n\n'
          '【预算】预算由你申请、董事会审批：用 budget.request 写明每一期每一类要多少、打算怎么用。预算不够（回执里是 BUDGET_EXCEEDED 或 BUDGET_NOT_SET）时，同一个动作再试也没用，要么改小，要么去申请。\n\n'
          '【不要重复】已经生效的指令会一直保持（比如放水流量、已下的订单、已签的合同），台账里看得到。下指令之前先看台账是不是已经是你要的状态；一样的指令不要下第二遍。读过的资料用 look 重看，不要重新去读。\n\n'
          '每次只输出一个 JSON 对象，不要别的文字。')


def parse(text):
    t = (text or '').split('</think>')[-1]
    dec = json.JSONDecoder(); i = t.find('{')
    while i >= 0:
        try:
            obj, _ = dec.raw_decode(t[i:])
            if isinstance(obj, dict) and (isinstance(obj.get('look'), str) or isinstance(obj.get('tool'), str)):
                return obj
        except ValueError:
            pass
        i = t.find('{', i + 1)
    return None


def look(inp, q, co):
    read = [x for x in (inp.get('profile') or {}).get('readExperiences') or [] if isinstance(x, dict)]
    did = 'role-evidence:%s:1' % co if q.get('look') == 'evidence' else str(q.get('docId') or '')
    x = next((r for r in read if r.get('docId') == did), None)
    if not x:
        return '你没读过“%s”。读过的有：%s。没读过的要用动作 role.reading.start 去读。' % (did, '、'.join(str(r.get('docId')) for r in read[-12:]) or '无')
    return dumps({'docId': x.get('docId'), 'version': x.get('version'), '标题': x.get('title'), '正文': (x.get('body') or '')[:6000]})


def contract_guard(obj, a, now):
    """制造公司签约前核对交货期：定得太近货赶不出来，合同过期作废，还占着客户的钱。返回提示文字或 None。"""
    if obj.get('tool') != 'operations.act' or a.get('action') != 'SIGN_CONTRACT':
        return None
    f = a.get('fields') if isinstance(a.get('fields'), dict) else a.get('arguments') if isinstance(a.get('arguments'), dict) else {}
    if str(f.get('customerId')) == 'utility-new' and str(f.get('productId')) != 'NEW-P':       # 等创新药的病人只买创新药（内核没拦，终端拦）
        return ('这张合同先不提交：买家 utility-new 是等创新药的病人，他们只买 NEW-P（创新药），不买 %s。'
                '常用药 MAT-P 卖给药店和诊所（customerId 填 utility-x）。NEW-P 要先过审批（REQUEST_CERT）才能签。') % f.get('productId')
    try:
        promised = int(float(f.get('promisedAt'))); expires = int(float(f.get('expiresAt')))
    except (TypeError, ValueError):
        return None
    if promised - now > 21 * DAY:                                    # 太远：在那之前一件也交不了（真跑里有人填到第 300 天）
        return ('这张合同的最早交货时刻定得太远，先不提交。现在是 %s（time=%d），你填的最早交货时刻 promisedAt=%d 是 %s。'
                '规则是：只能在“最早交货时刻”到“交货截止”之间交货，在最早交货时刻之前，货做好了也交不出去、收不到钱。'
                '请重新签：promisedAt 比现在晚 6 到 10 天，expiresAt 比 promisedAt 晚 30 天左右。例如 promisedAt=%d（%s），expiresAt=%d（%s）。'
                '时间都是从开局算起的毫秒数，一天是 86400000。') % (hm(now), now, promised, hm(promised), now + 7 * DAY, hm(now + 7 * DAY), now + 37 * DAY, hm(now + 37 * DAY))
    if promised - now >= 6 * DAY and expires - promised >= 14 * DAY:
        return None
    return ('这张合同的交货期定得太紧，先不提交。现在是 %s（time=%d）。你填的最早交货时刻是 %s，交货截止是 %s。'
            '规则是：只能在“最早交货时刻”到“交货截止”之间交货，过了截止就再也交不了，这张合同还会一直占着客户的钱，要你另外取消。'
            '而订料到货要 1 天，生产一批要 2 到 3 天，采购和人工额度不够还要等董事会开会批。'
            '请重新签：promisedAt 至少比现在晚 6 天，expiresAt 至少比 promisedAt 晚 14 天。例如 promisedAt=%d（%s），expiresAt=%d（%s）。'
            '时间都是从开局算起的毫秒数，一天是 86400000。') % (hm(now), now, hm(promised), hm(expires), now + 7 * DAY, hm(now + 7 * DAY), now + 37 * DAY, hm(now + 37 * DAY))


def stale_contracts(inp, now):
    """已经过了交货截止、还占着客户钱的合同。"""
    out = []
    ops = (inp.get('engineering') or {}).get('companyOperations')
    for c in ops if isinstance(ops, list) else [ops] if isinstance(ops, dict) else []:
        for k, v in (c.get('contracts') or {}).items() if isinstance(c, dict) else []:
            try:
                if v.get('status') == 'ACTIVE' and int(v.get('expiresAt')) < now and int(v.get('reserved') or 0) > 0:
                    out.append('%s（%s 件没交，截止日是 %s）' % (k, v.get('reserved'), hm(int(v.get('expiresAt')))))
            except (TypeError, ValueError):
                pass
    return out


TOWN = {'tb': None}       # 转接台从居民的输入里记下的最新一份“镇上公开的消息”（日期、气温、流感、节庆、镇外景气），全镇都看得到


def town_temp():
    """镇上公开的今天气温（整数，度）；还没见过公告就返回 None。"""
    tb = TOWN.get('tb') or {}
    m = re.match(r'\s*(-?\d+)', str(tb.get('temperature') or ''))
    return int(m.group(1)) if m else None


COLD_T = 10              # 居民 14 度以下就开始烧取暖煤，越冷烧得越多；10 度以下买家账上攒钱已经比较快


def coal_cold(inp):
    """资源公司：天冷了、矿上还有煤 → 值得提醒经理再试卖煤（转接台也用它决定要不要提前叫醒经理一次）。"""
    o = (inp.get('engineering') or {}).get('resourceOperations')
    t = town_temp()
    if not isinstance(o, dict) or t is None or t > COLD_T:
        return False
    try:
        return float((o.get('mineCoal') or {}).get('quantity') or 0) > 0
    except (TypeError, ValueError):
        return False


def coal_hint(inp):
    if not coal_cold(inp):
        return None
    o = inp['engineering']['resourceOperations']
    tried = [r for r in o.get('reports') or [] if isinstance(r, dict) and r.get('action') == 'SELL_COAL']
    last = tried[-1] if tried else None
    if last and last.get('accepted') is not False:
        return None                                      # 最近一次卖煤成功了，说明他知道该卖，不再提醒
    why = ('你上次卖煤（%s）因为 BUYER_CANNOT_PAY 被拒，那时买家账上的钱不够；' % hm(int(last.get('timeMillis') or 0))) if last and last.get('reason') == 'BUYER_CANNOT_PAY' else ''
    return ('镇上今天 %d 度，已经入冬：居民天天在烧取暖煤，取暖煤买家的账上会随之攒钱。%s'
            '矿上还有 %s 公斤煤。卖煤（SELL_COAL）现在可能卖得出去了；买家钱不够时系统照样会拒，不会有损失。卖不卖、卖多少由你定。') % (
        town_temp(), why, (o.get('mineCoal') or {}).get('quantity'))


def ledger_hints(inp, now):
    """制造公司台账里两件容易漏的事：到期没收的货款；最早交货时刻定得太远的合同。"""
    out = []
    ops = (inp.get('engineering') or {}).get('companyOperations')
    for c in ops if isinstance(ops, list) else [ops] if isinstance(ops, dict) else []:
        if not isinstance(c, dict):
            continue
        due = []; far = []
        for k, v in (c.get('receivables') or {}).items():
            try:
                if v.get('status') == 'OPEN' and int(v.get('dueAt')) <= now and float(v.get('outstanding') or 0) > 0:
                    due.append('%s（%s 元）' % (k, v.get('outstanding')))
            except (TypeError, ValueError):
                pass
        for k, v in (c.get('contracts') or {}).items():
            try:
                if v.get('status') == 'ACTIVE' and int(v.get('promisedAt')) - now > 21 * DAY and int(v.get('reserved') or 0) > 0:
                    far.append('%s（%s 件，要到 %s 才能开始交）' % (k, v.get('reserved'), hm(int(v.get('promisedAt')))))
            except (TypeError, ValueError):
                pass
        if due:
            out.append('这几笔货款已经到期，客户账上有钱就能收：%s。用 operations.act 的 COLLECT（参数 receivableId）一笔一笔收回来。' % '；'.join(due))
        if far:
            out.append('这几张合同的最早交货时刻定得很远，在那之前货做好了也交不出去：%s。如果是时间填错了，用 CANCEL_CONTRACT（参数 contractId）取消，'
                       '再按“promisedAt 比现在晚 6 到 10 天”重新签。' % '；'.join(far))
    E = inp.get('engineering') or {}
    for key, tool in (('digitalOperations', 'digital.act'), ('resourceOperations', 'resource.act')):       # 数字服务和资源公司的应收：到期了同样要自己收
        o = E.get(key); due = []
        for k, v in ((o.get('receivables') or {}).items() if isinstance(o, dict) else []):
            try:
                left = float(v.get('amount') or 0) - float(v.get('paid') or 0)
                if v.get('status') == 'OPEN' and int(v.get('dueAt')) <= now and left > 0:
                    due.append('%s（%.2f 元）' % (k, left))
            except (TypeError, ValueError):
                pass
        if due:
            out.append('这几笔应收款已经到期，客户账上有钱就能收：%s。用 %s 的 COLLECT（参数 receivableId）一笔一笔收回来；客户的钱不够付清整笔时会被拒，过几天再试。' % ('；'.join(due), tool))
    return out


SPENDING = {'BEGIN_PILOT', 'BEGIN_VALIDATION', 'RECEIVE_RAW', 'PRODUCE', 'ORDER_MATERIAL', 'START_BATCH', 'BEGIN_EXTRACTION', 'BEGIN_POWER', 'TRANSFER_TO_PLANT',
            'START_EXPANSION', 'MAINTENANCE', 'engineering.startWork', 'engineering.paySupplier'}     # 花董事会预算的动作（签约、交货被拒 BUDGET_EXCEEDED 多半是客户的预算，不算）


def budget_reject_hint(inp, now):
    """最近三天里有要花钱的动作因为董事会批的额度不够被拒：提醒重新申请本期的额度，并说明新批的数是总上限。"""
    E = inp.get('engineering') or {}; hit = set()
    for x in (E.get('deliberation') or {}).get('recentDecisions') or []:
        if isinstance(x, dict) and x.get('reason') == 'BUDGET_EXCEEDED' and now - int(x.get('observedAt') or 0) <= 3 * DAY:
            a = x.get('args') if isinstance(x.get('args'), dict) else {}
            act = a.get('action') or x.get('tool')
            if act in SPENDING or x.get('tool') in SPENDING:
                hit.add(str(act))
    for k, v in E.items():
        for c in (v if isinstance(v, list) else [v]) if k.endswith('Operations') else []:
            for r in (c.get('reports') or []) if isinstance(c, dict) else []:
                try:
                    if isinstance(r, dict) and r.get('accepted') is False and r.get('reason') == 'BUDGET_EXCEEDED' and r.get('action') in SPENDING and now - int(r.get('timeMillis') or 0) <= 3 * DAY:
                        hit.add(r['action'])
                except (TypeError, ValueError):
                    pass
    if not hit:
        return None
    lines = []
    for m in E.get('managerships') or []:
        for p_ in ((m or {}).get('budgetWindow') or {}).get('periods') or []:
            if int(p_.get('startsAtMillis') or 0) <= now < int(p_.get('endsAtExclusiveMillis') or 0):
                lines = ['%s 上限 %s、还剩 %s' % ({'PROCUREMENT': '采购', 'PRODUCTION_LABOR': '生产人工'}.get(l.get('category'), l.get('category')), l.get('cap'), l.get('available')) for l in p_.get('lines') or []]
    return ('你最近有动作（%s）因为董事会批的额度不够被拒（BUDGET_EXCEEDED）。本期的额度：%s。要继续做，用 budget.request 重新申请本期的额度。'
            '注意两点：类别要对（见“哪类动作花哪类预算”）；新批下来的数是这一期这一类的总上限，会替换原来的上限，不是在原来的基础上加，所以要填“已经用掉的 + 接下来还要用的”。') % (
        '、'.join(sorted(hit)), '；'.join(lines) or '还没有任何额度')


def credit_hints(inp, now, co):
    """第八批：贷款流程每一步容易卡住的地方（申请后要借款方自己接受、批了要提款、提款进的是存款要取成现金、到期要自己付息还本；银行经理看不到谁在等他批）。"""
    ic = (inp.get('engineering') or {}).get('issuerCredit') or {}
    out = []
    contracts = [c for c in ic.get('contracts') or [] if isinstance(c, dict)]
    if co == 'north':
        wait = [c for c in contracts if c.get('status') == 'ACCEPTED']
        if wait:
            out.append('这几笔贷款借款方已经接受了条款，在等你审批：%s。看过借款公司的现金、订单和用途觉得能还上，用 bank.loan.approve（参数 loanId）批；不批就等着或在说明里讲清原因。'
                       '本行准备金现在 %s 元，借款公司把贷款从存款取成现金时，钱从准备金里出。' % ('；'.join('%s（%s 借 %s 元，年利率 %.1f%%，%d 天，用途：%s）' % (
                           c.get('loanId'), c.get('borrower'), c.get('amount'), (c.get('rateU') or 0) / 10000, int(c.get('tenorMs') or 0) // DAY, c.get('purpose')) for c in wait[:5]),
                           next((b.get('reserve') for b in ic.get('managedBanks') or [] if isinstance(b, dict)), '?')))
        return out
    mine = [c for c in contracts if c.get('borrower') == co]
    for c in mine:
        lid = c.get('loanId'); st = c.get('status')
        if st == 'PROPOSED' and not c.get('borrowerAccepted'):
            out.append('你申请的贷款 %s 还差一步：要你自己用 bank.loan.accept（参数 loanId=%s）接受这份条款，银行经理才能审批。' % (lid, lid))
        elif st == 'APPROVED':
            out.append('贷款 %s 银行已经批了，但钱还没放：用 bank.loan.draw（参数 loanId=%s）提款，钱会进你在银行的存款。' % (lid, lid))
        elif st == 'DRAWN':
            try:
                due = int(c.get('maturityAt') or 0)
            except (TypeError, ValueError):
                due = 0
            if c.get('overdue') or (due and due - now <= 5 * DAY):
                out.append('贷款 %s 快到期或已到期（到期 %s）：利息用 bank.loan.payInterest、本金用 bank.loan.repay 从你的银行存款里还；存款不够先用 bank.cash.deposit 把现金存进去。拖着不还会被银行计提坏账。' % (lid, hm(due) if due else '?'))
    for b in ic.get('managedBorrowers') or []:
        try:
            dep = float(b.get('deposit') or 0)
        except (TypeError, ValueError):
            dep = 0
        if b.get('borrower') == co and dep >= 100:
            out.append('你在银行存款里有 %.2f 元。经营上的付款（订料、开工、扩产）只认公司现金户，要花之前用 bank.cash.withdraw 取出来（参数 bank=north、borrower=%s、amount）。' % (dep, co))
    return out


def budget_hint(inp, now, co):
    """本期没有预算额度，或者快到期末而下一期还没有额度时，提醒经理现在就申请。银行没有预算。"""
    if co == 'north':
        return None
    for m in (inp.get('engineering') or {}).get('managerships') or []:
        periods = ((m or {}).get('budgetWindow') or {}).get('periods') or []
        cur = next((p for p in periods if int(p.get('startsAtMillis') or 0) <= now < int(p.get('endsAtExclusiveMillis') or 0)), None)
        nxt = next((p for p in periods if int(p.get('startsAtMillis') or 0) > now), None)
        if cur is not None and not cur.get('lines'):
            return ('本期（第 %s 期）还没有任何预算额度：采购、开工、交付服务这些要花钱的动作现在都做不了。'
                    '用 budget.request 向董事会申请本期的额度（可以把下一期的一起申请），写清楚要买什么、做什么、钱什么时候回来。') % cur.get('period')
        if cur is not None and nxt is not None and not nxt.get('lines') and int(cur.get('endsAtExclusiveMillis') or 0) - now <= 6 * DAY:
            return ('再过 %.0f 天就进入第 %s 期，而下一期还没有任何预算额度。到时候在董事会批下来之前，要花钱的动作都做不了。'
                    '现在就可以用 budget.request 申请第 %s 期的额度（预算行里 period 填 %s）。') % ((int(cur['endsAtExclusiveMillis']) - now) / DAY, nxt.get('period'), nxt.get('period'), nxt.get('period'))
    return None


def periodic_auto(person, inp, now, co):
    """期末报告的程序性步骤（不调模型）：关账后把系统生成的报告交给董事会；三位董事批准后签发授权；然后发布。返回 (工具, 参数, 说明) 或 None。"""
    E = inp.get('engineering') or {}; tools = {t['name'] for t in inp.get('tools') or []}
    with govloop.LOCK:
        done = govloop.STATE.setdefault('ops', {}).setdefault('periodic:' + person, {})
    def once(key):                                             # 同一步两小时内不重复交
        if now - int(done.get(key) or -10 ** 12) < 2 * 3600000:
            return False
        with govloop.LOCK:
            done[key] = now; govloop.save()
        return True
    for m in E.get('managerships') or []:
        for row in (m or {}).get('periodic') or []:
            p = row.get('period'); opens = int(row.get('opensAt') or 0); closes = int(row.get('closesAt') or 0)
            draft = row.get('myDraft') or {}; auth = row.get('pendingAuthorization') or {}
            if int(row.get('publishedVersions') or 0) > 0:
                continue
            if not draft and row.get('meetingStatus') == 'CONVENED' and 'periodic.prepare' in tools and opens + 5 * MIN <= now < closes - 3600000 and once('prepare:%s' % p):
                return 'periodic.prepare', {'companyPartyId': co, 'period': p, 'note': ''}, '第 %s 期已经关账：把系统按账本生成的期末报告交给董事会审阅' % p
            if draft and auth.get('authorizationId') and auth.get('publisherPersonId') == person and 'periodic.publish' in tools \
                    and now < int(auth.get('expiresAt') or 0) - 10 * MIN and once('publish:%s' % p):
                return 'periodic.publish', {'companyPartyId': co, 'period': p, 'draftId': auth.get('draftId'), 'draftVersion': auth.get('draftVersion'),
                                            'authorizationId': auth.get('authorizationId')}, '董事会已批准，对外发布第 %s 期报告' % p
            if draft.get('draftId') and not auth and int(draft.get('approvals') or 0) >= 3 and 'periodic.authorize' in tools and once('authorize:%s' % p):
                return 'periodic.authorize', {'companyPartyId': co, 'period': p, 'draftId': draft.get('draftId'), 'draftVersion': draft.get('version'),
                                              'publisherPersonId': person, 'expiresAt': now + 5 * DAY}, '第 %s 期报告已有三位董事批准：签发发布授权' % p
    return None


def handle(person, name, inp, call):
    """在任经理的一次叫醒。返回 None（不是在任经理）或 (回答原文, 用量, 花费, 记录)。"""
    if not company_of(inp):
        return None
    first, co = page(person, name, inp)
    auto = periodic_auto(person, inp, int(inp['time']), co)
    if auto:
        objs0 = (inp.get('engineering') or {}).get('deliberation', {}).get('objectives') or [{}]
        oid = next((o.get('id') for o in objs0 if str(o.get('id', '')).startswith('manager:')), objs0[0].get('id'))
        final = {'tool': auto[0], 'args': auto[1], 'decision': {'objective': oid, 'basis': '〔秘书代办〕' + auto[2], 'reviewAfterMillis': 10 * MIN}}
        return dumps(final), {'in': 0, 'hit': 0, 'out': 0}, 0.0, {'page': first, 'system': '', 'looks': [], 'raw': '', 'fallback': False, 'company': co, 'request': None}
    names = {t['name'] for t in inp.get('tools') or []} | ({REQUEST} if co != 'north' else set())
    P = inp.get('profile') or {}; now = int(inp['time'])
    read_keys = {(x.get('docId'), x.get('version')) for x in P.get('readExperiences') or [] if isinstance(x, dict)}
    with govloop.LOCK:
        last = dict((govloop.STATE.setdefault('ops', {}).get(person) or {}))
    nudged = False; guarded = 0
    stale = stale_contracts(inp, now)
    if stale:
        first += ('\n\n【终端提醒】这几张合同已经过了交货截止日，再也交不了了，但它们还占着客户的钱，客户没法再向你下新订单：%s。'
                  '用 operations.act 的 CANCEL_CONTRACT（参数 contractId）把它们取消，释放客户的钱，再按做得出来的交货期重新签。' % '；'.join(stale))
    for h in ledger_hints(inp, now) + credit_hints(inp, now, co) + ([coal_hint(inp)] if co == 'resources' and coal_hint(inp) else []):
        first += '\n\n【终端提醒】' + h
    pending = (govloop.STATE.get('packets') or {}).get(co) or {}
    hint = None if pending.get('status') in ('pending', 'convened') else budget_hint(inp, now, co)
    if hint:
        first += '\n\n【终端提醒】' + hint
    hint2 = None if hint or co == 'north' or pending.get('status') in ('pending', 'convened') else budget_reject_hint(inp, now)
    if hint2:
        first += '\n\n【终端提醒】' + hint2
    msgs = [{'role': 'user', 'content': first + '\n\n以上是你此刻看到的。先查还是直接决定，由你定；只输出一个 JSON 对象。'}]
    usage = {'in': 0, 'hit': 0, 'out': 0}; cost = 0.0; looks = []; text = ''; final = None
    for _ in range(5):
        text, u, c = call(SYSTEM, msgs)
        for k in usage:
            usage[k] += u.get(k, 0)
        cost += c; obj = parse(text)
        if obj is None:
            msgs += [{'role': 'assistant', 'content': (text or '')[:300]}, {'role': 'user', 'content': '看不懂这个回答。只输出一个 JSON 对象：要么 {"look":…}，要么 {"tool":…,"decision":{…}}。'}]; continue
        if isinstance(obj.get('look'), str):
            if len(looks) >= 2:
                msgs += [{'role': 'assistant', 'content': dumps(obj)}, {'role': 'user', 'content': '这次不能再查了。现在给出你的决定：{"tool":…,"decision":{…}}。'}]; continue
            a = look(inp, obj, co); looks.append({'q': obj, 'a': a})
            msgs += [{'role': 'assistant', 'content': dumps(obj)}, {'role': 'user', 'content': a + '\n\n现在可以再查一次，或者直接给出决定。'}]; continue
        if obj.get('tool') in names:
            a = obj.get('args') if isinstance(obj.get('args'), dict) else {}
            if obj['tool'] in ACT_TOOLS and isinstance(a.get('arguments'), dict):       # 行业动作的参数必须是文本：替他转一下
                a['arguments'] = {k: (v if isinstance(v, str) else json.dumps(v, ensure_ascii=False) if isinstance(v, (dict, list)) else str(v)) for k, v in a['arguments'].items()}
            guard = contract_guard(obj, a, now)
            if guard and guarded < 2:                              # 交货期太紧的合同不提交，最多拦两次
                guarded += 1; looks.append({'q': {'look': '终端提示'}, 'a': guard})
                msgs += [{'role': 'assistant', 'content': dumps(obj)}, {'role': 'user', 'content': guard}]; continue
            warn = None
            if obj['tool'] == 'role.reading.start' and (a.get('docId'), a.get('version')) in read_keys:
                warn = '这份资料你已经读过了，重看全文用 {"look":"doc","docId":"%s"}，不花时间。' % a.get('docId')
            elif obj['tool'] not in ('role.wait', 'role.reading.start', REQUEST) and last.get('tool') == obj['tool'] and last.get('args') == a and now - int(last.get('time') or 0) < DAY:
                warn = '这条指令和你 %s 下的那条完全一样。如果那条已经生效（看台账和回执），就不用再下；如果那条被拒绝了，原样再下结果也一样。确实要再下一次，就原样再回复一遍。' % hm(last.get('time') or 0)
            if warn and not nudged:
                nudged = True; looks.append({'q': {'look': '终端提示'}, 'a': warn})
                msgs += [{'role': 'assistant', 'content': dumps(obj)}, {'role': 'user', 'content': warn + ' 请重新给出你的决定。'}]; continue
            final = obj; break
        msgs += [{'role': 'assistant', 'content': dumps(obj)}, {'role': 'user', 'content': '此刻没有“%s”这个动作。可用的动作见参数表。' % obj.get('tool')}]
    fallback = final is None
    objs = (inp.get('engineering') or {}).get('deliberation', {}).get('objectives') or [{}]
    if fallback:
        final = {'tool': 'role.wait', 'decision': {'objective': objs[0].get('id'), 'basis': '【没有给出可用的决定，按等待处理】', 'reviewAfterMillis': 3600000}}
    request = None
    if final.get('tool') == REQUEST:                          # 预算申请：交给董事会秘书分发；世界里这一步记为等待
        a = final.get('args') if isinstance(final.get('args'), dict) else {}
        lines = govloop.clean_lines(a.get('lines')); dec = final.get('decision') if isinstance(final.get('decision'), dict) else {}
        if lines and pending.get('status') in ('pending', 'convened') and now - int(pending.get('time') or 0) < DAY:
            basis = '【上一份预算申请（%s 交的）还在董事会审议，这次没有重复提交；等结果出来再说】' % hm(int(pending.get('time') or 0))
        elif lines:
            request = {'by': person, 'time': now, 'lines': lines, 'plan': str(a.get('plan') or dec.get('basis') or '')[:400], 'status': 'pending'}
            with govloop.LOCK:
                govloop.STATE.setdefault('packets', {})[co] = request; govloop.save()
            basis = '向董事会申请预算：%s。%s' % (govloop.lines_text(lines), request['plan'])
        else:
            basis = '【预算申请里没有可用的预算行，这次没有提交】'
        final = {'tool': 'role.wait', 'decision': {'objective': dec.get('objective') or objs[0].get('id'), 'basis': basis[:590], 'reviewAfterMillis': 45 * MIN}}
    with govloop.LOCK:
        govloop.STATE.setdefault('ops', {})[person] = {'tool': final.get('tool'), 'args': final.get('args') if isinstance(final.get('args'), dict) else {}, 'time': now}; govloop.save()
    return dumps(final), usage, cost, {'page': first, 'system': SYSTEM, 'looks': looks, 'raw': text, 'fallback': fallback, 'company': co, 'request': request}
