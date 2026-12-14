#!/usr/bin/env python3
"""治理终端：董事会秘书 + 董事的表决台。

董事会的流程很长（召集 → 到会 → 加材料 → 提案 → 读材料 → 表决 → 实施），每一步都有时间窗口，
错过一步整场会就作废，任命还可能卡死。项目原来让每位董事每一步都读一万多字的输入、自己排时间，又贵又容易错。

治理终端把事情分成两类：
- 程序性的事由“董事会秘书”代办，不调模型：读开局资料、登记到会、把材料挂到会上、排会议时间、会后办实施手续、没事时等着。
  这些动作仍然以董事本人的名义交给世界，依据里标明〔秘书代办〕，上帝视角看得出哪些是代办的。
- 要拿主意的事交给本人（模型）：经理选谁、任期多长，预算批多少，每一票投赞成、反对还是弃权。
  给他的是一页短材料：公司是做什么的、账上有什么、候选人怎么说、这场会的提案是什么。

世界的规则一条没变：每个动作照样由世界核对权限、时间和材料。
"""
import json, os, re, threading

DAY = 86_400_000; MIN = 60_000
SESSIONS = ((540, 720), (780, 900))          # 董事的办公时段（分钟）：09:00–12:00、13:00–15:00，工作日
LIVE = ('CONVENED', 'MATERIALS_FROZEN', 'VOTING', 'ADOPTED')
MANAGERS = {'aged-company': 'aged-manager', 'north': 'bank-manager', 'eng-a': 'eng-manager', 'digital-company': 'digital-manager', 'hydro': 'hydro-manager',
            'mfg-struct': 'mfgstruct-mgr', 'mfg-tech': 'mfgtech-mgr', 'mfg-versa': 'mfgversa-mgr', 'pharma': 'kate', 'resources': 'resource-manager'}
CO_NAMES = {'aged-company': '岚醴酒业', 'digital-company': '云岫数智', 'eng-a': '栖构工程', 'hydro': '清峦水电', 'mfg-struct': '衡储能源', 'mfg-tech': '澄曜光联',
            'mfg-versa': '砺晶新材', 'north': '澜衡银行', 'pharma': '循证医药', 'resources': '朔川资源'}
import townloop_names as _TL
if _TL.LOOP:
    CO_NAMES.update(_TL.CO)
H = {'cname': CO_NAMES}                      # 公司标识 → 显示名
STATE = {}                                   # person → 这个人在本次运行里的小状态（比如某场会已经试过几次提案）
LOCK = threading.Lock()


def setup(helpers):
    """helpers：run_dir（存放小状态的运行目录）、names（人物标识 → 姓名）。"""
    H.update(helpers)
    p = _state_path()
    if p and os.path.exists(p):
        STATE.update(json.load(open(p, encoding='utf-8')))


def _state_path():
    return os.path.join(H['run_dir'], 'gov-state.json') if H.get('run_dir') else None


def save():
    p = _state_path()
    if p:
        json.dump(STATE, open(p, 'w', encoding='utf-8'), ensure_ascii=False)


def clean_lines(lines):
    out = []
    for x in lines if isinstance(lines, list) else []:
        try:
            amt = float(str(x.get('amount')).replace(',', '')); per = int(x.get('period')); cat = str(x.get('category')).upper()
        except (TypeError, ValueError, AttributeError):
            continue
        if cat in ('PROCUREMENT', 'PRODUCTION_LABOR') and amt >= 0 and per >= 0:
            out.append({'period': per, 'category': cat, 'amount': '%.2f' % amt})
    return out


def lines_text(lines):
    return '；'.join('第 %s 期%s %s 元' % (x.get('period'), {'PROCUREMENT': '采购', 'PRODUCTION_LABOR': '生产人工'}.get(x.get('category'), x.get('category')), x.get('amount')) for x in lines or []) + \
           '（合计 %.2f 元）' % sum(float(x.get('amount') or 0) for x in lines or [])


def packet(co, meeting=None):
    pk = (STATE.get('packets') or {}).get(co)
    return pk if pk and (meeting is None or pk.get('meeting') == meeting) else None


def who(person):
    n = (H.get('names') or {}).get(person)
    return '%s（%s）' % (n, person) if n and n != person else str(person)


def dumps(o):
    return json.dumps(o, ensure_ascii=False, separators=(',', ':'))


def hm(t):
    r = int(t) % DAY; return '第%d天 %02d:%02d' % (int(t) // DAY + 1, r // 3600000, r % 3600000 // 60000)


# ---------------------------------------------------------------- 办公时段
def in_hours(t):
    m = t % DAY // MIN
    return t // DAY % 7 < 5 and any(a <= m < b for a, b in SESSIONS)


def next_start(t):
    """不早于 t 的第一个办公时刻。"""
    if in_hours(t):
        return t
    d = t // DAY; m = t % DAY // MIN
    for _ in range(9):
        if d % 7 < 5:
            for a, _b in SESSIONS:
                if m < a:
                    return d * DAY + a * MIN
        d += 1; m = -1
    return t


def work_minutes(a, b):
    """[a, b) 里有多少分钟落在办公时段。"""
    n = 0; t = a
    while t < b:
        if in_hours(t):
            n += 1
        t += MIN
    return n


def session_left(t):
    """当前办公时段还剩几分钟；不在时段里返回 0。"""
    m = t % DAY // MIN
    for a, b in SESSIONS:
        if t // DAY % 7 < 5 and a <= m < b:
            return b - m
    return 0


def plan_meeting(now):
    """排一场会：材料截止、开会、关会、任命生效的时刻。
    召集、加材料、提案要在办公时段里做（开头二十来分钟），到会、读材料、投票不受时段限制；实施要在办公时段里做，
    所以关会到生效之间至少留四十分钟办公时间。"""
    md = now + 25 * MIN; op = now + 60 * MIN; cl = op + 30 * MIN; eff = cl + 40 * MIN
    while work_minutes(cl, eff) < 40:
        eff += 10 * MIN
    return md, op, cl, eff


# ---------------------------------------------------------------- 读输入
def view(inp):
    E = inp.get('engineering') or {}; P = inp.get('profile') or {}
    ds = E.get('directorships') or []
    if not ds:
        return None
    D = ds[0]; now = int(inp['time']); tools = {t['name'] for t in inp.get('tools') or []}
    objs = (E.get('deliberation') or {}).get('objectives') or []
    obj = next((o['id'] for o in objs if str(o.get('id', '')).startswith('director:')), objs[0]['id'] if objs else None)
    read = {(x.get('docId'), x.get('version')): x for x in P.get('readExperiences') or [] if isinstance(x, dict)}
    reading = {(x.get('docId'), x.get('version')) for x in P.get('activeReadings') or [] if isinstance(x, dict)}
    cat = {(c.get('docId'), c.get('version')): c for c in P.get('catalog') or []}
    duty = E.get('personalDuty') or {}
    return dict(D=D, now=now, tools=tools, objective=obj, read=read, reading=reading, catalog=cat, company=D.get('companyPartyId'), chair=bool(D.get('chair')),
                routine=bool(duty.get('routineOpen')), duty=duty, meetings=D.get('meetings') or [])


def act(v, tool, args, basis, review, auto=True):
    d = {'tool': tool, 'decision': {'objective': v['objective'], 'basis': ('〔秘书代办〕' if auto else '') + basis, 'reviewAfterMillis': max(1000, min(int(review), 30 * DAY))}}
    if args is not None:
        d['args'] = args
    return d


def wait(v, basis, until=None, ms=None):
    ms = ms if ms is not None else (until - v['now'] + 2000 if until else 4 * 3600000)
    return act(v, 'role.wait', None, basis, ms)


def live(v, topic):
    ms = [m for m in v['meetings'] if m.get('topic') == topic and m.get('status') in LIVE]
    return ms[-1] if ms else None


def doc_key(v):
    return (v['D'].get('decisionMaterialDocId'), v['D'].get('decisionMaterialVersion'))


def read_minutes(v, key):
    c = v['catalog'].get(key) or {}
    return max(1, int((c.get('readDurationMillis') or 20 * MIN) / MIN))


# ---------------------------------------------------------------- 秘书：程序性的事
def secretary(person, inp):
    """返回 (代办的动作, None) 或 (None, 要本人拿主意的事)。要拿主意的事是 ('appoint'|'budget'|'vote', 会议)。两者都空表示这个人不归治理终端管。"""
    v = view(inp)
    if not v or not v['objective']:
        return None, None, v
    D = v['D']; now = v['now']; tools = v['tools']; co = v['company']; st = STATE.setdefault(person, {})
    key = doc_key(v)
    # 1 到会登记：有时限，办公时段外也可以办
    for m in v['meetings']:
        if m.get('status') == 'CONVENED' and not m.get('attended') and now < int(m['opensAt']) - 3000 and 'board.attend' in tools:
            return act(v, 'board.attend', {'companyPartyId': co, 'meetingId': m['meetingId']}, '登记到会：%s（%s 开会）' % (m['meetingId'], hm(m['opensAt'])), 5000), None, v
    # 2 读会议材料：没读完不能投票
    for m in v['meetings']:
        if m.get('status') not in LIVE:
            continue
        for mat in m.get('materials') or []:
            k = (mat.get('docId'), mat.get('version'))
            if not mat.get('read') and mat.get('readable', True) and k not in v['reading'] and 'role.reading.start' in tools:
                return act(v, 'role.reading.start', {'docId': k[0], 'version': k[1]}, '读会议材料 %s（约 %d 分钟）' % (k[0], read_minutes(v, k)), read_minutes(v, k) * MIN + 5000), None, v
    # 3 表决：要本人拿主意
    for m in v['meetings']:
        if m.get('status') == 'VOTING' and m.get('attended') and not m.get('recused') and not m.get('ownBallot') and 'board.vote' in tools \
                and int(m['opensAt']) <= now < int(m['closesAt']) - 3000 and all(x.get('read') for x in m.get('materials') or []) and (m.get('materials') or []):
            return None, ('vote', m), v
    # 3b 期末：读完经理编的报告以后，给经理这一期打分、决定批不批准对外发布（一次问清，两个动作分两次办）
    for row in D.get('periodic') or []:
        mid = row.get('meetingId'); m = next((x for x in v['meetings'] if x.get('meetingId') == mid), None)
        if not m or row.get('meetingStatus') != 'MATERIALS_FROZEN' or not (int(row.get('opensAt') or 0) <= now < int(row.get('closesAt') or 0) - 3000):
            continue
        if not (m.get('materials') or []) or not all(x.get('read') for x in m['materials']):
            continue
        rv = st.setdefault('review', {}).get(mid)
        if rv is None:
            if 'periodic.score' in tools or 'periodic.approve' in tools:
                return None, ('review', dict(row, attended=m.get('attended'), recused=m.get('recused'), materials=m.get('materials'))), v
            continue
        draft = row.get('myDraft') or {}
        if rv.get('approve') and draft.get('draftId') and not row.get('myApproval') and draft.get('preparedBy') != person and 'periodic.approve' in tools \
                and rv.get('approved') != draft.get('draftId'):
            rv['approved'] = draft.get('draftId'); save()
            return act(v, 'periodic.approve', {'companyPartyId': co, 'period': row.get('period'), 'draftId': draft.get('draftId'), 'draftVersion': draft.get('version')},
                       '按本人已经拿定的主意，批准第 %s 期报告对外发布' % row.get('period'), 5000), None, v
    # 以下是要在办公时段里办的事
    if not v['routine']:
        nxt = min([int(m['opensAt']) for m in v['meetings'] if m.get('status') == 'CONVENED' and now < int(m['opensAt'])] +
                  [int(m['closesAt']) for m in v['meetings'] if m.get('status') in ('VOTING', 'MATERIALS_FROZEN')] + [next_start(now + 1000)])
        return wait(v, '不在办公时段，等到 %s' % hm(nxt), until=nxt), None, v
    # 4 实施：关会以后办手续。主席先办；过了十分钟还没人办，其他董事补办
    for m in v['meetings']:
        if m.get('topic') == 'DIVIDEND_AUTHORIZATION' and m.get('status') == 'ADOPTED' and now >= int(m['closesAt']) and v['chair'] and 'issuer.dividend.authorize' in tools:
            tried = st.setdefault('impl', {}); tried[m['meetingId']] = tried.get(m['meetingId'], 0) + 1
            if tried[m['meetingId']] <= 3:
                return act(v, 'issuer.dividend.authorize', {'companyPartyId': co, 'meetingId': m['meetingId']}, '授权实施分红：%s 已表决通过' % m['meetingId'], 10000), None, v
    for m in v['meetings']:
        if m.get('topic') == 'DIVIDEND_AUTHORIZATION':
            continue
        if m.get('status') == 'ADOPTED' and now >= int(m['closesAt']) and 'board.implement' in tools:
            eff = int((m.get('appointmentRequest') or {}).get('effectiveAt') or 0)
            if eff and now > eff - 3000:
                continue                                            # 任命的实施窗口已经过了，再交也会被拒
            if v['chair'] or now >= int(m['closesAt']) + 10 * MIN:
                # 同一场会只让一位董事去办：几位董事同一轮被叫醒时，后面几位会因“已实施”被拒（NOT_ADOPTED）。secretary() 本来就在 LOCK 里调用
                claims = STATE.setdefault('implClaims', {}); c = claims.get(m['meetingId'])
                if c and c[0] != person and now - c[1] < 5 * MIN:
                    continue
                claims[m['meetingId']] = [person, now]
                tried = st.setdefault('impl', {}); tried[m['meetingId']] = tried.get(m['meetingId'], 0) + 1
                if tried[m['meetingId']] <= 3:
                    return act(v, 'board.implement', {'companyPartyId': co, 'meetingId': m['meetingId']}, '办理实施手续：%s 已表决通过' % m['meetingId'], 10000), None, v
    # 4b 公告：决议实施以后，由主席在广场上发一则公告（全镇都看得到），一场会只发一次
    if v['chair'] and 'platform.post' in tools:
        done = st.setdefault('announced', [])
        for m in v['meetings']:
            if m.get('status') == 'IMPLEMENTED' and m.get('topic') in ('MANAGER_APPOINTMENT', 'BUDGET') and m['meetingId'] not in done:
                done.append(m['meetingId']); save()
                name = CO_NAMES.get(co, co)
                if m.get('appointmentRequest'):
                    r = m['appointmentRequest']; days = (int(r.get('endsAt') or 0) - int(r.get('effectiveAt') or 0)) // DAY
                    title = '【公告】%s任命经理' % name
                    body = '%s董事会于%s表决通过：任命%s为公司经理，自%s起生效，任期 %d 天。' % (name, hm(m['closesAt']), who(r.get('personPartyId')), hm(r.get('effectiveAt') or 0), days)
                elif m.get('proposedLines'):
                    title = '【公告】%s预算获批' % name
                    body = '%s董事会于%s表决通过预算：%s。预算是当期可以新承诺的支出上限，不是拨款。' % (name, hm(m['closesAt']), '；'.join(
                        '第 %s 期%s上限 %s 元' % (x.get('period'), {'PROCUREMENT': '采购', 'PRODUCTION_LABOR': '生产人工'}.get(x.get('category'), x.get('category')), x.get('amount')) for x in m['proposedLines']))
                else:
                    continue
                return act(v, 'platform.post', {'title': title, 'body': body + '（本公告由董事会秘书依据会议记录代主席发布。）'}, '发布董事会决议公告：' + m['meetingId'], 15000), None, v
    # 5 预读开局资料：公司是做什么的、账上有什么、候选人怎么说
    if key[0] and key not in v['read'] and 'role.reading.start' in tools:
        if key in v['reading']:
            return wait(v, '正在读公司的开局资料', ms=5 * MIN), None, v
        return act(v, 'role.reading.start', {'docId': key[0], 'version': key[1]}, '读本公司的开局资料 %s（约 %d 分钟）' % (key[0], read_minutes(v, key)), read_minutes(v, key) * MIN + 5000), None, v
    # 6 会上的材料和提案（已到会、还没过材料截止）
    for m in v['meetings']:
        if m.get('status') != 'CONVENED' or not m.get('attended') or m.get('recused') or now >= int(m['materialDeadline']) - 3000:
            continue
        if not (m.get('materials') or []) and v['chair'] and key[0] and 'board.addMaterial' in tools and m.get('topic') in ('MANAGER_APPOINTMENT', 'BUDGET', 'DIVIDEND_AUTHORIZATION'):
            return act(v, 'board.addMaterial', {'companyPartyId': co, 'meetingId': m['meetingId'], 'materialId': 'mat-' + m['meetingId'], 'sourceRef': key[0], 'version': key[1]},
                       '把公司的开局资料登记为 %s 的会议材料' % m['meetingId'], 5000), None, v
        if v['chair'] and m.get('topic') == 'MANAGER_APPOINTMENT' and not m.get('appointmentRequest') and 'board.proposeAppointment' in tools and st.get('declined') != m['meetingId']:
            return None, ('appoint', m), v
        if v['chair'] and m.get('topic') == 'BUDGET' and not m.get('proposedLines') and 'board.proposeBudget' in tools and st.get('declined') != m['meetingId']:
            return None, ('budget', m), v
        if v['chair'] and m.get('topic') == 'DIVIDEND_AUTHORIZATION' and not m.get('dividendRequest') and 'issuer.dividend.propose' in tools and st.get('declined') != m['meetingId']:
            return None, ('div_propose', m), v
    # 7 主席召集：经理空缺要开任命会，本期没有预算要开预算会
    if v['chair'] and 'board.convene' in tools and session_left(now) >= 30:
        need = []
        if D.get('managerVacant') and not live(v, 'MANAGER_APPOINTMENT') and not pending_appointment(v):
            need.append('MANAGER_APPOINTMENT')
        pk = packet(co); st0 = STATE.setdefault('co', {}).setdefault(co, {})
        if not D.get('managerVacant') and not st0.get('managerSince'):
            st0['managerSince'] = now; save()
        if D.get('budgetProposalSupported', True) and not live(v, 'BUDGET'):
            if pk and pk.get('status') == 'pending':
                need.append('BUDGET')                               # 经理提交了预算申请
            elif not has_budget(v) and not pk and st0.get('managerSince') and work_minutes(st0['managerSince'], now) >= 120:
                need.append('BUDGET')                               # 经理上任两小时还没申请，公司又没有预算：主席自己提
        L = div_limits(v); per = now // (30 * DAY)
        if L and not need and 'issuer.dividend.convene' in tools and per >= 1 and now % (30 * DAY) >= 5 * DAY and st.get('divAsked') != per \
                and not live(v, 'DIVIDEND_AUTHORIZATION') and L['room'] >= 1000 and L['maxps'] >= 0.001:
            st['divAsked'] = per; save()
            md, op, cl, _ = plan_meeting(now)
            return None, ('div_convene', {'meetingId': '%s-dividend-%d' % (co, per), 'materialDeadline': md, 'opensAt': op, 'closesAt': cl, 'period': per}), v
        for topic in need:
            n = st.setdefault('convened', {}); n[topic] = n.get(topic, 0) + 1; save()
            if n[topic] > 12:
                continue                                            # 同一件事召集了十二次还没办成：不再自动召集，留给人看
            md, op, cl, _ = plan_meeting(now)
            mid = '%s-%s-%d-%d' % (co, 'appoint' if topic == 'MANAGER_APPOINTMENT' else 'budget', now // DAY, n[topic])
            if topic == 'BUDGET' and pk and pk.get('status') == 'pending':
                pk['status'] = 'convened'; pk['meeting'] = mid; save()
            return act(v, 'board.convene', {'companyPartyId': co, 'meetingId': mid, 'topic': topic, 'materialDeadline': md, 'opensAt': op, 'closesAt': cl},
                       '召集%s会议 %s：%s 材料截止，%s 开会，%s 关会' % ('经理任命' if topic == 'MANAGER_APPOINTMENT' else '预算', mid, hm(md), hm(op), hm(cl)), 5000), None, v
    # 8 没有要办的事：等到下一个要紧的时刻
    times = [int(m['opensAt']) for m in v['meetings'] if m.get('status') in ('CONVENED', 'MATERIALS_FROZEN') and now < int(m['opensAt'])] + \
            [int(m['closesAt']) for m in v['meetings'] if m.get('status') in ('VOTING', 'ADOPTED', 'MATERIALS_FROZEN') and now < int(m['closesAt'])]
    if times:
        return wait(v, '等会议的下一个时点 %s' % hm(min(times)), until=min(times)), None, v
    for m in v['meetings']:                                    # 预算会有了结果：告诉经理（记在申请上）
        pk = packet(co, m['meetingId'])
        if pk and pk.get('status') == 'convened' and m.get('status') in ('IMPLEMENTED', 'REJECTED', 'ADJOURNED_NO_QUORUM', 'IMPLEMENTATION_FAILED'):
            pk['status'] = 'approved' if m['status'] == 'IMPLEMENTED' else 'rejected'; pk['tally'] = '会议 %s：%s' % (m['meetingId'], m['status']); save()
    if v['chair'] and D.get('budgetProposalSupported', True) and not has_budget(v):
        return wait(v, '公司还没有预算，等经理的申请', ms=20 * MIN), None, v
    if v['chair']:
        return wait(v, '董事会眼下没有要办的事', ms=60 * MIN), None, v
    return wait(v, '董事会眼下没有要办的事', ms=4 * 3600000), None, v


def pending_appointment(v):
    """已经通过并实施、只是还没到生效时刻的任命。"""
    for m in v['meetings']:
        if m.get('topic') == 'MANAGER_APPOINTMENT' and m.get('status') == 'IMPLEMENTED':
            eff = int((m.get('appointmentRequest') or {}).get('effectiveAt') or 0)
            if eff and v['now'] < eff + 5 * MIN:
                return True
    return False


def has_budget(v):
    D = v['D']
    if D.get('authorizedBudgets'):
        return True
    cur = D.get('currentBudgetPeriod')
    return any(p.get('period') == cur and p.get('lines') for p in (D.get('budgetWindow') or {}).get('periods') or [])


# ---------------------------------------------------------------- 本人拿主意：给模型的一页材料
def evidence(v):
    x = v['read'].get(doc_key(v)) or {}
    body = x.get('body') or ''
    try:
        return json.loads(body)
    except ValueError:
        return {'正文': body[:4000]}


def company_page(v, name):
    ev = evidence(v); co = v['company']
    # 千问 4 前缀缓存：同一家公司的几位董事常在同一场会里先后被问，公司资料放最前面、“你是谁”“现在几点”放在资料后面，前缀才能共用
    page = {'公司': '%s（%s）' % (H.get('cname', {}).get(co, co), co)}
    for k_src, k_dst in (('business', '业务'), ('openingFinancials', '开局时的账'), ('openingOperations', '开局时的经营条件'), ('orderTerms', '订货条件'), ('financialEvidenceMissing', '账目说明'),
                         ('operatingEvidenceLimit', '经营资料说明'), ('candidateDossiers', '经理人选的自述'), ('candidateLimit', '关于人选')):
        if ev.get(k_src) is not None:
            page[k_dst] = ev[k_src]
    ds = ev.get('candidateDossiers')
    if isinstance(ds, list) and ds and all(isinstance(x, dict) and x.get('experience') for x in ds):      # 小镇开局：人选有履历
        page.pop('经理人选的自述', None)
        page['经理人选的履历（本人陈述）'] = [{'人选': '%s（%s）' % (x.get('name'), x.get('personPartyId')), '经历': x.get('experience'), '擅长': x.get('strengths'), '短处': x.get('weakness'),
                                    '其它': '%s；%s' % (x.get('interestDeclaration'), x.get('conflict'))} for x in ds]
    page['你'] = '%s，本公司董事%s' % (name, '会主席' if v['chair'] else ''); page['现在'] = hm(v['now'])
    D = v['D']
    page['经理'] = '空缺' if D.get('managerVacant') else [who(m.get('personPartyId')) for m in D.get('activeManagers') or []]
    going = []
    for m in v['meetings']:                                   # 董事会眼下在办的事：免得各场会互相不知道（比如批预算时不知道任命已经在表决）
        if m.get('status') in LIVE or m.get('status') == 'IMPLEMENTED':
            going.append('%s｜%s｜%s｜%s 开会，%s 关会｜%s' % (m['meetingId'], {'MANAGER_APPOINTMENT': '经理任命', 'BUDGET': '预算', 'OPERATING_REVIEW': '经营考核'}.get(m.get('topic'), m.get('topic')),
                         {'CONVENED': '已召集，等开会', 'MATERIALS_FROZEN': '材料已冻结', 'VOTING': '表决中', 'ADOPTED': '已通过，待办实施手续', 'IMPLEMENTED': '已实施'}.get(m.get('status'), m.get('status')),
                         hm(m['opensAt']), hm(m['closesAt']), proposal_text(m)))
    if going:
        page['董事会正在办和已经办成的事'] = going
    pk = packet(co)
    if pk:
        page['经理提交的预算申请（董事会秘书分发）'] = {'提交人': who(pk.get('by')), '时间': hm(pk.get('time') or 0), '申请': lines_text(pk.get('lines')), '用途和回款安排': pk.get('plan'),
                                       '状态': {'pending': '待审议', 'convened': '正在审议（会议 %s）' % pk.get('meeting'), 'approved': '已批准', 'rejected': '已否决'}.get(pk.get('status'), pk.get('status'))}
    failed = [m for m in v['meetings'] if m.get('topic') == 'BUDGET' and m.get('status') in ('REJECTED', 'ADJOURNED_NO_QUORUM')]
    if failed:
        page['没有通过的预算提案'] = ['%s：%s' % (m['meetingId'], proposal_text(m)) for m in failed[-3:]]
    page['已批准的预算'] = [p for p in (D.get('budgetWindow') or {}).get('periods') or [] if p.get('lines')] or '还没有'
    s = dumps(page)
    return s if len(s) <= 9000 else s[:9000] + '…（后面省略）'


SYSTEM = ('你是一座虚构小镇上一家上市公司的董事。请完全站在这位董事的立场上，为公司和股东的长远利益独立判断。你本人持有公司 1% 的股份。'
          '董事会的程序性事务（排会议时间、登记到会、分发材料、会后办手续）由董事会秘书代办，你只需要对下面这一件事拿主意。'
          '依据只能来自给你的材料，材料里没有的不要编。只输出一个 JSON 对象，不要别的文字。')

ASK = {
    'appoint': ('经理任命会议 {mid} 已经召集，材料截止之前要由你（主席）提出人选。公司现在没有经理：没有人能采购、生产、签约、收款，固定费用和折旧照样发生。\n'
                '登记在册的经理人选：{cands}，履历见上。任命以后董事会可以随时开会罢免，也可以到期不续；任期可以先短后长。\n'
                '回复：{{"propose":true,"personPartyId":"人选的标识","termDays":任期天数（90 到 360）,"basis":"一两句话的理由"}}；'
                '如果你认为现在不该任命任何人，回复 {{"propose":false,"basis":"理由"}}。'),
    'budget': ('预算会议 {mid} 已经召集，材料截止之前要由你（主席）提出预算。经理如果提交了申请（见上），你可以照提、削减或改动；董事们表决时也看得到经理的申请和计划。'
               '以前没通过的提案也列在上面，照原样再提多半还是通不过。预算是每一期（30 天一期，现在是第 {period} 期）经理可以新承诺的支出上限，分两类：'
               'PROCUREMENT（采购）和 PRODUCTION_LABOR（生产人工）。它只是上限，不是拨款，也不会凭空多出现金。某一期某一类没有预算或预算为零，经理在那一期就不能采购、不能开工，公司只能空转。'
               '经理的任命如果正在办（见“董事会正在办和已经办成的事”），通过以后当天就会上任，预算要给他留出可以开工的余地；经理花钱时还受公司实际现金的限制，董事会期末可以考核他。'
               '各行合计超过 1000 元时要五席里四席赞成，不超过只要三席。可以一次批本期和下一期。\n'
               '回复：{{"propose":true,"lines":[{{"period":{period},"category":"PROCUREMENT","amount":"金额，两位小数"}},{{"period":{period},"category":"PRODUCTION_LABOR","amount":"…"}}],"basis":"一两句话的理由"}}；'
               '如果你认为现在不该批预算，回复 {{"propose":false,"basis":"理由"}}。'),
    'review': ('第 {rperiod} 期（30 天一期）已经关账。经理编好了这一期的报告（正文由系统按账本生成，见上方“期末报告”），你已经读过。有两件事要你拿主意：\n'
               '一、给经理这一期的表现打分，每项 0 到 100 分。这一期能打分的方面有：{dims}。打分只形成记录，不会自动罢免或奖惩经理，但董事会以后续不续聘、批不批预算可以参考它。\n'
               '二、批不批准把这份报告对外发布。五席里要有三席批准，经理才能发布；不发布，居民和投资者就看不到公司这一期的账。报告是系统按账本生成的，数字本身不会错。\n'
               '回复：{{"scores":{{{example}}},"approve":true 或 false,"basis":"一两句话的理由"}}。'),
    'div_convene': ('第 {period} 期（30 天一期）已经开始，上一期的报告已经出来。按内核核定的限额（见上方“分红限额”）：可分配利润 {profit} 元，'
                    '参与分红的股数 {shares} 股（创始人账户的股份不参与），经营现金户可转出 {cash} 元，分红后现金不得低于 {floor} 元，其它已授权未派息的方案 {committed} 元。'
                    '按这些数字，这一期最多能分每股约 {maxps} 元。\n'
                    '你是主席，要决定这一期要不要召集分红会议。分红把公司的钱按持股发给股东（居民、基金、董事经理），公司现金相应减少；'
                    '不分红，钱留在公司里周转或扩产。召集以后还要董事提方案、五席里三席赞成、你授权，才会真的派息。\n'
                    '回复：{{"propose":true,"basis":"一两句话的理由"}} 表示召集；{{"propose":false,"basis":"理由"}} 表示这一期不分。'),
    'div_propose': ('分红会议 {mid} 已经召集，材料截止之前要由你（主席）提出方案：每股分多少钱。按内核核定的限额：可分配利润 {profit} 元，参与分红的股数 {shares} 股，'
                    '经营现金户可转出 {cash} 元，分红后现金不得低于 {floor} 元，其它已授权未派息 {committed} 元，所以每股最多约 {maxps} 元；超过会被拒。'
                    '登记日、除息日、派息日由董事会秘书按规则排好（登记日 {record}，除息日 {ex}，派息日 {pay}）。\n'
                    '回复：{{"propose":true,"perShare":"每股金额，元，最多四位小数","basis":"一两句话的理由"}}；如果你认为不该分，回复 {{"propose":false,"basis":"理由"}}。'),
    'vote': ('会议 {mid}（{topic}）正在表决，{closes} 截止。提案：{proposal}\n'
             '表决规则：五席里要有三席投赞成才通过（预算合计超过 1000 元要四席）；弃权不算赞成，效果和反对一样。\n'
             '{stakes}\n'
             '回复：{{"vote":"YES 或 NO 或 ABSTAIN","basis":"一两句话的理由"}}。'),
}


def parse(text):
    t = (text or '').split('</think>')[-1]
    dec = json.JSONDecoder(); i = t.find('{')
    while i >= 0:
        try:
            obj, _ = dec.raw_decode(t[i:])
            if isinstance(obj, dict):
                return obj
        except ValueError:
            pass
        i = t.find('{', i + 1)
    return None


def proposal_text(m):
    if m.get('appointmentRequest'):
        r = m['appointmentRequest']
        return '任命 %s 为公司经理，%s 生效，任期到 %s（共 %d 天）。' % (r.get('personPartyId'), hm(r.get('effectiveAt') or 0), hm(r.get('endsAt') or 0), (int(r.get('endsAt') or 0) - int(r.get('effectiveAt') or 0)) // DAY)
    if m.get('proposedLines'):
        return '预算：' + '；'.join('第 %s 期 %s %s 元' % (x.get('period'), {'PROCUREMENT': '采购', 'PRODUCTION_LABOR': '生产人工'}.get(x.get('category'), x.get('category')), x.get('amount')) for x in m['proposedLines']) + \
               '。合计 %.2f 元。' % sum(float(x.get('amount') or 0) for x in m['proposedLines'])
    if m.get('dividendRequest'):
        r = m['dividendRequest']
        return '现金分红：每股 %s 元，%s 登记、%s 除息、%s 派息。' % (r.get('perShare'), hm(int(r.get('recordAtMillis') or 0)), hm(int(r.get('exAtMillis') or 0)), hm(int(r.get('payAtMillis') or 0)))
    return '（会议上还没有提案）'


def div_limits(v):
    """内核给的分红限额，外加按限额算出的每股上限（留一分钱余量）。没有限额（不支持分红的档）返回 None。"""
    L = v['D'].get('dividendLimits')
    if not isinstance(L, dict):
        return None
    f = lambda k: float(L.get(k) or 0)
    shares = max(1, int(L.get('outstandingShares') or 0))
    room = min(f('distributableProfit'), f('transferableCash') - f('cashFloor') - f('committedDividends'))
    return dict(L, maxps=max(0.0, int(room / shares * 10000) / 10000 - 0.0001), room=room, shares=shares)


def trading_day_at(t, minute):
    """t 所在日（若非交易日则顺延到下一个工作日）的某个分钟时刻。"""
    d = t // DAY
    while d % 7 >= 5:
        d += 1
    return d * DAY + minute * MIN


def div_dates(after):
    """按规则排登记、除息、派息：关会后第三天收盘后登记，下一个交易日开盘前除息，再过两个交易日派息。"""
    rec = trading_day_at(after + 3 * DAY, 15 * 60 + 30)
    ex = trading_day_at(rec + DAY, 9 * 60)
    pay = trading_day_at(ex + 2 * DAY, 10 * 60)
    return rec, ex, pay


def mock_brain(kind, v, m):
    """压力测试用：不调模型，按固定规则拿主意，只用来测流程。"""
    if kind == 'appoint':
        return {'propose': True, 'personPartyId': MANAGERS.get(v['company']), 'termDays': 180, 'basis': '（流程测试）'}
    if kind == 'budget':
        p = int(v['D'].get('currentBudgetPeriod') or 0)
        return {'propose': True, 'lines': [{'period': q, 'category': c, 'amount': '400.00'} for q in (p, p + 1) for c in ('PROCUREMENT', 'PRODUCTION_LABOR')], 'basis': '（流程测试）'}
    if kind == 'div_convene':
        return {'propose': True, 'basis': '（流程测试）'}
    if kind == 'div_propose':
        L = div_limits(v) or {}
        return {'propose': True, 'perShare': '%.4f' % max(0.0001, min(0.01, L.get('maxps') or 0)), 'basis': '（流程测试）'}
    return {'vote': 'YES', 'basis': '（流程测试）'}


DIMS = {'OPERATING_COMMITMENT': '履约和经营', 'CASH_SOLVENCY': '现金和偿付', 'RISK': '风险', 'DISCLOSURE': '信息披露', 'LONG_TERM_INVESTMENT': '长期投入'}


def review(person, name, row, v, call, mock):
    """期末：一次问清打分和批不批准。先交评分；批准记在小状态里，下次叫醒由秘书代办。"""
    co = v['company']; usage = {'in': 0, 'hit': 0, 'out': 0}; cost = 0.0; raw = ''; st = STATE.setdefault(person, {}); mid = row.get('meetingId')
    ev = {}                                                    # 维度 → 第一条可用的证据（字段要逐字照抄，否则世界不认）
    for e in row.get('evidence') or []:
        if isinstance(e, dict) and e.get('sourceRef') and e.get('asOf') is not None:
            for dim in e.get('dimensions') or []:
                ev.setdefault(dim, e)
    dims = [d for d in DIMS if d in ev]
    key = (row.get('materialDocId'), row.get('materialVersion')); body = str((v['read'].get(key) or {}).get('body') or '')[:6000]
    page = company_page(v, name) + '\n\n期末报告（第 %s 期，系统按账本生成）：\n%s' % (row.get('period'), body or '（正文没有取到）')
    ask = ASK['review'].format(rperiod=row.get('period'), dims='、'.join('%s（%s）' % (DIMS[d], d) for d in dims) or '（这一期没有可以打分的方面，scores 留空）',
                               example=', '.join('"%s": 分数' % d for d in dims))
    obj = None
    if mock:
        obj = {'scores': {d: 70 for d in dims}, 'approve': True, 'basis': '（流程测试：照章批准）'}; raw = dumps(obj)
    else:
        msgs = [{'role': 'user', 'content': page + '\n\n' + ask}]
        for _ in range(2):
            raw, u, c = call(SYSTEM, msgs)
            for k in usage:
                usage[k] += u.get(k, 0)
            cost += c; obj = parse(raw)
            if obj is not None and 'approve' in obj:
                break
            obj = None; msgs += [{'role': 'assistant', 'content': (raw or '')[:300]}, {'role': 'user', 'content': '看不懂这个回答。只输出一个 JSON 对象，格式见上。'}]
    basis = str((obj or {}).get('basis') or '')[:300] or '（没有说明理由）'
    metrics = []
    for d in dims:
        try:
            score = round(min(100.0, max(0.0, float(((obj or {}).get('scores') or {}).get(d)))), 2)
        except (TypeError, ValueError):
            continue
        metrics.append({'dimension': d, 'score': score, 'sourceRef': ev[d]['sourceRef'], 'asOf': ev[d]['asOf']})
    with LOCK:
        st.setdefault('review', {})[mid] = {'approve': bool((obj or {}).get('approve')), 'scores': {x['dimension']: x['score'] for x in metrics}}; save()
    rec = {'kind': 'review', 'meeting': mid, 'page': page, 'ask': ask, 'raw': raw, 'answer': obj}
    if metrics and row.get('attended') and not row.get('recused') and not row.get('myBallotSubmitted') and 'periodic.score' in v['tools']:
        return act(v, 'periodic.score', {'companyPartyId': co, 'period': row.get('period'), 'metrics': metrics, 'rationale': basis}, basis, 5000, auto=False), usage, cost, rec
    return act(v, 'role.wait', None, ('批准发布第 %s 期报告：' if (obj or {}).get('approve') else '不批准发布第 %s 期报告：') % row.get('period') + basis, 5000, auto=False), usage, cost, rec


def decide(person, name, inp, kind, m, v, call, mock=False):
    """让本人对一件事拿主意，返回 (世界动作, 用量, 花费, 记录)。"""
    if kind == 'review':
        return review(person, name, m, v, call, mock)
    co = v['company']; usage = {'in': 0, 'hit': 0, 'out': 0}; cost = 0.0; raw = ''; st = STATE.setdefault(person, {})
    page = company_page(v, name)
    ask = '' if kind in ('div_convene', 'div_propose') else ASK[kind].format(mid=m['meetingId'], cands='、'.join(sorted({MANAGERS.get(co)} | {d.get('personPartyId') for d in evidence(v).get('candidateDossiers') or []} - {None})),
                           period=int(v['D'].get('currentBudgetPeriod') or 0), topic={'MANAGER_APPOINTMENT': '经理任命', 'BUDGET': '预算', 'DIVIDEND_AUTHORIZATION': '现金分红'}.get(m.get('topic'), m.get('topic')),
                           closes=hm(m['closesAt']), proposal=proposal_text(m),
                           stakes=('通过的结果：这个人按提案的日期上任，在董事会批的预算和公司实际现金之内经营；董事会可以随时再开会罢免他，也可以到期不续，期末还要考核。'
                                   '不通过的结果：公司继续没有经理，没有人能采购、生产、签约、收款，固定费用和折旧照常发生，直到董事会另行通过一项任命。'
                                   if m.get('topic') == 'MANAGER_APPOINTMENT' else
                                   '通过的结果：经理在这些上限之内可以新承诺支出，实际花钱还受公司现金限制。不通过的结果：这些期间、这些类别没有预算，经理不能采购、不能开工，直到董事会另行通过一份预算。'
                                   if m.get('topic') == 'BUDGET' else
                                   '通过的结果：主席授权后按方案派息，公司现金按持股发给股东（创始人账户的股份不参与），公司账上的钱相应减少。不通过的结果：这一期不分红，钱留在公司。'
                                   if m.get('topic') == 'DIVIDEND_AUTHORIZATION' else ''))
    if kind in ('div_convene', 'div_propose'):
        L = div_limits(v) or {}; rec_, ex_, pay_ = div_dates(int(m.get('closesAt') or v['now']))
        ask = ASK[kind].format(mid=m['meetingId'], period=int(m.get('period') or v['now'] // (30 * DAY)), profit=L.get('distributableProfit'), shares=L.get('shares'),
                               cash=L.get('transferableCash'), floor=L.get('cashFloor'), committed=L.get('committedDividends'), maxps='%.4f' % (L.get('maxps') or 0),
                               record=hm(rec_), ex=hm(ex_), pay=hm(pay_))
        page = page[:-1] + ', "分红限额": ' + dumps({k: L.get(k) for k in ('symbol', 'outstandingShares', 'distributableProfit', 'cashFloor', 'committedDividends', 'transferableCash', 'maxPayDelayDays')}) + '}' if page.endswith('}') else page
    obj = None
    if mock:
        obj = mock_brain(kind, v, m); raw = dumps(obj)
    else:
        msgs = [{'role': 'user', 'content': page + '\n\n' + ask}]
        for _ in range(2):
            raw, u, c = call(SYSTEM, msgs)
            for k in usage:
                usage[k] += u.get(k, 0)
            cost += c; obj = parse(raw)
            if obj is not None and (('vote' in obj) if kind == 'vote' else ('propose' in obj)):
                break
            obj = None; msgs += [{'role': 'assistant', 'content': (raw or '')[:300]}, {'role': 'user', 'content': '看不懂这个回答。只输出一个 JSON 对象，格式见上。'}]
    rec = {'kind': kind, 'meeting': m['meetingId'], 'page': page, 'ask': ask, 'raw': raw, 'answer': obj}
    basis = str((obj or {}).get('basis') or '')[:300] or '（没有说明理由）'
    if kind == 'vote':
        vote = str((obj or {}).get('vote') or '').upper()
        if vote not in ('YES', 'NO', 'ABSTAIN'):
            vote = 'ABSTAIN'; basis = '【没有给出可用的表决，按弃权处理】'
        return act(v, 'board.vote', {'companyPartyId': co, 'meetingId': m['meetingId'], 'vote': vote}, basis, max(5000, int(m['closesAt']) - v['now'] + 2000), auto=False), usage, cost, rec
    if not obj or not obj.get('propose'):
        st['declined'] = m['meetingId']
        return act(v, 'role.wait', None, '不提案：' + basis, max(5000, int(m['closesAt']) - v['now'] + 2000), auto=False), usage, cost, rec
    if kind == 'div_convene':
        return act(v, 'issuer.dividend.convene', {'companyPartyId': co, 'meetingId': m['meetingId'], 'materialDeadline': m['materialDeadline'], 'opensAt': m['opensAt'], 'closesAt': m['closesAt']},
                   '召集分红会议：' + basis, 5000, auto=False), usage, cost, rec
    if kind == 'div_propose':
        L = div_limits(v) or {}
        try:
            ps = round(float(str(obj.get('perShare')).replace('元', '').strip()), 4)
        except (TypeError, ValueError):
            ps = 0.0
        if ps > (L.get('maxps') or 0):
            ps = round(L.get('maxps') or 0, 4); basis += '（超过限额，按每股上限 %.4f 元提出）' % ps
        if ps <= 0:
            st['declined'] = m['meetingId']
            return act(v, 'role.wait', None, '【没有给出可用的每股金额，这次不提案】' + basis, max(5000, int(m['closesAt']) - v['now'] + 2000), auto=False), usage, cost, rec
        rec_, ex_, pay_ = div_dates(int(m['closesAt']))
        return act(v, 'issuer.dividend.propose', {'companyPartyId': co, 'meetingId': m['meetingId'], 'schemeId': 'div-' + m['meetingId'], 'perShare': '%.4f' % ps,
                                                  'recordAtMillis': rec_, 'exAtMillis': ex_, 'payAtMillis': pay_}, basis, 5000, auto=False), usage, cost, rec
    if kind == 'appoint':
        who = str(obj.get('personPartyId') or '').strip()
        cands = {MANAGERS.get(co)} | {d.get('personPartyId') for d in evidence(v).get('candidateDossiers') or []}
        if who not in cands:
            who = MANAGERS.get(co); basis += '（人选不在登记的名单里，按登记人选处理）'
        try:
            days = max(90, min(360, int(obj.get('termDays') or 180)))
        except (TypeError, ValueError):
            days = 180
        _, _, _, eff = plan_meeting(int(m['createdAt'])); eff = max(eff, int(m['closesAt']) + 40 * MIN)
        while work_minutes(int(m['closesAt']), eff) < 40:
            eff += 10 * MIN
        return act(v, 'board.proposeAppointment', {'companyPartyId': co, 'meetingId': m['meetingId'], 'appointmentId': 'appt-' + m['meetingId'], 'personPartyId': who, 'action': 'APPOINT',
                                                    'effectiveAt': eff, 'endsAt': eff + days * DAY}, basis, 5000, auto=False), usage, cost, rec
    lines = clean_lines(obj.get('lines'))
    if not lines:
        st['declined'] = m['meetingId']
        return act(v, 'role.wait', None, '【没有给出可用的预算行，这次不提案】', max(5000, int(m['closesAt']) - v['now'] + 2000), auto=False), usage, cost, rec
    return act(v, 'board.proposeBudget', {'companyPartyId': co, 'meetingId': m['meetingId'], 'lines': lines}, basis, 5000, auto=False), usage, cost, rec


def handle(person, name, inp, call, mock=False):
    """治理终端的入口。返回 None（不归它管）或 (动作, 用量, 花费, 记录, 是否代办)。"""
    E = inp.get('engineering') or {}
    if not E.get('directorships'):
        # 经理人选：被任命之前没有任何经营权，等董事会的决定；上任以后交给经营那一侧处理。
        objs = (E.get('deliberation') or {}).get('objectives') or []
        if person in MANAGERS.values() and objs and not any(a.get('role') == 'COMPANY_MANAGER' for a in inp.get('appointments') or []):
            return ({'tool': 'role.wait', 'decision': {'objective': objs[0]['id'], 'basis': '〔秘书代办〕还没有被任命，等董事会的决定', 'reviewAfterMillis': 2 * 3600000}},
                    {'in': 0, 'hit': 0, 'out': 0}, 0.0, {'kind': 'secretary'}, True)
        if person in MANAGERS.values() and objs and not mock:      # 在任经理：上任先读公司的开局资料；手上有资料在读就等读完
            P = inp.get('profile') or {}; co = next((a.get('organizationPartyId') for a in inp.get('appointments') or [] if a.get('role') == 'COMPANY_MANAGER'), None)
            oid = next((o['id'] for o in objs if str(o.get('id', '')).startswith('manager:')), objs[0]['id'])
            if P.get('activeReadings'):
                return ({'tool': 'role.wait', 'decision': {'objective': oid, 'basis': '〔秘书代办〕手上的资料还没读完', 'reviewAfterMillis': 3 * MIN}}, {'in': 0, 'hit': 0, 'out': 0}, 0.0, {'kind': 'secretary'}, True)
            key = ('role-evidence:%s:1' % co, 1); cat = {(c.get('docId'), c.get('version')): c for c in P.get('catalog') or []}
            done = {(x.get('docId'), x.get('version')) for x in P.get('readExperiences') or [] if isinstance(x, dict)}
            duty = E.get('personalDuty') or {}
            if co and key in cat and key not in done and duty.get('routineOpen') and 'role.reading.start' in {t['name'] for t in inp.get('tools') or []}:
                mins = max(1, int((cat[key].get('readDurationMillis') or 5 * MIN) / MIN))
                return ({'tool': 'role.reading.start', 'args': {'docId': key[0], 'version': 1}, 'decision': {'objective': oid, 'basis': '〔秘书代办〕上任先读公司的开局资料（约 %d 分钟）' % mins, 'reviewAfterMillis': mins * MIN + 5000}},
                        {'in': 0, 'hit': 0, 'out': 0}, 0.0, {'kind': 'secretary'}, True)
        if mock and person in MANAGERS.values() and objs:          # 流程测试：期末报告的三步照样代办
            import opsloop
            co = next((a.get('organizationPartyId') for a in inp.get('appointments') or [] if a.get('role') == 'COMPANY_MANAGER'), None)
            auto = opsloop.periodic_auto(person, inp, int(inp['time']), co) if co else None
            if auto:
                return ({'tool': auto[0], 'args': auto[1], 'decision': {'objective': objs[0]['id'], 'basis': '〔秘书代办〕' + auto[2], 'reviewAfterMillis': 10 * MIN}},
                        {'in': 0, 'hit': 0, 'out': 0}, 0.0, {'kind': 'secretary'}, True)
        if mock and person in MANAGERS.values() and objs:          # 流程测试：在任经理不经营，隔八小时看一次，好让时间走得快
            return ({'tool': 'role.wait', 'decision': {'objective': objs[0]['id'], 'basis': '（流程测试：经理不经营）', 'reviewAfterMillis': 8 * 3600000}},
                    {'in': 0, 'hit': 0, 'out': 0}, 0.0, {'kind': 'secretary'}, True)
        return None
    with LOCK:
        auto, need, v = secretary(person, inp)
    if auto is not None:
        return auto, {'in': 0, 'hit': 0, 'out': 0}, 0.0, {'kind': 'secretary'}, True
    if need is None:
        return None
    out, usage, cost, rec = decide(person, name, inp, need[0], need[1], v, call, mock)
    return out, usage, cost, rec, False
