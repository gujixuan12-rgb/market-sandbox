#!/usr/bin/env python3
"""编辑部终端：记者和编辑每次被叫醒时看到的一页。

项目给媒体人的原始输入有三四万字（行情全表、交易规则、家庭开销、研究笔记合同……），写稿真正要用的只有几千字：
本部是谁、跑什么口、新出了哪些公开材料、自己读过哪些（投稿只能引用读过的）、手头稿子走到哪一步、约了谁采访、镇上公开的消息。
编辑部终端只给这些，再加可以查的东西（重看读过的资料全文）。

选题、写稿、审稿、发不发，都由本人（模型）决定；终端不替他选题、不改稿。世界照常核对引用、来源数、工时和权限。
"""
import json
import govloop
import townloop_names as _TL

DAY = 86_400_000; MIN = 60_000
MEDIA_TOOLS = ('media.', 'interview.')
OTHER_TOOLS = ('role.reading.start', 'role.reading.cancel', 'role.library.search', 'role.wait', 'platform.post', 'social.send')
STATUS = {'AWAITING_SUBMISSION': '已立题，等记者投稿', 'DRAFT': '已立题，还没投稿', 'SUBMITTED': '已投稿，等编辑审', 'IN_REVIEW': '编辑审阅中', 'APPROVED': '编辑已批准，可以发表',
          'PUBLISHED': '已发表', 'WITHDRAWN': '已撤稿', 'REJECTED': '编辑退回', 'RETURNED': '编辑退回，要改了再投', 'CORRECTED': '已更正', 'PROPOSED': '已立题'}
# 八个编辑部各跑什么口、什么节奏（只是本部的定位说明，写不写、写什么由本人定）
BEATS = {
    'wire': ('通讯社', '公告一出就发短讯：董事会决议、经营报告、分红、停复牌、大额成交。求快、求准，一条一事。', '有新公告就值得看一眼'),
    'investigative': ('调查编辑部', '深度调查：约经理和董事采访，追问经营数字和公告之间对不上的地方，核对多方说法。', '一周左右一篇'),
    'markets-desk': ('证券编辑部', '股市：股价异动、成交、分红除息、公司披露和投资者关系。区分公司披露、采访和作者判断。', '开市日每天一两篇'),
    'vertical-desk': ('行业价格资讯', '行业价格：电价、煤价、酒价、药价、设备价，交付量和订单。说明样本、口径和日期。', '每周一两篇'),
    'local-desk': ('区域商业报', '镇上的生活和生意：天气、流感、节庆、用工、商铺、工程项目。注明现场范围和没核实的部分。', '每周两篇左右'),
    'cross-border-desk': ('跨市场编辑部', '镇外景气对本镇公司的影响：外地订单、外地客商、两地口径对比。', '每周一篇左右'),
    'aggregator-desk': ('资讯终端', '汇编各家已发表的稿件：标题和摘要，保留原始出处，转发不算新来源。', '别家有新稿就可以汇编'),
    'independent-desk': ('独立作者工作室', '评论和观点：只能引用已经公开的材料，区分个人意见和可核验的事实，编辑独立审。', '每周一篇左右'),
}


MEDIA_REASON = {
    'EVIDENCE': '证据不合格：引用的材料凑不出一个“独立来源”。广场上的公告帖、别人的帖子可以一起引用，但不能单独算来源；要配上一份算来源的材料（比如这家公司的开局章程 company-governance:公司:1）',
    'INSUFFICIENT_SOURCES': '独立来源不够：这个模板要求的来源组数没凑够（同一家公司的材料只算一组）',
    'EVIDENCE_NOT_READ': '引用了没读过（或读完已经记不起）的材料：只能引用“读过的”列表里的',
    'EVIDENCE_NOT_PUBLIC': '引用了不公开的材料',
    'EVIDENCE_INDEX': 'index 填错了：index 要原样抄“读过的”列表里 lastReadRef 的 index',
    'EVIDENCE_NOT_RECALLABLE': '那份材料读得太早，已经记不清了：重读一遍再引用',
    'EVIDENCE_PROVENANCE': '引用材料的出处查不清',
    'DUPLICATE': '这个题已经立过了：不要再立题，直接用“本部的稿子”里那个 storyId 投稿',
    'NOT_AUTHORIZED': '没有权限：storyId 不是你名下的稿子（storyId 要原样抄“本部的稿子”里的，不要自己加前缀）',
    'VERSION': 'expectedRevision 填错了：原样填“本部的稿子”里的版次 revisionNo',
    'STATE': '这篇稿子现在的状态不能做这个动作',
    'TIME': '时间不对（比如稿子刚改过）：等一会儿再做',
    'BUDGET': '本部工时不够了：等明天释放新的工时',
    'UNKNOWN_STORY': '没有这篇稿子：storyId 要原样抄“本部的稿子”里的',
    'DRAFT_NOT_READ': '编辑要先把这一版内稿读完（role.reading.start 读 draftDocId 那一版），才能审',
    'DRAFT_NOT_RECALLABLE': '那版内稿读得太早已经记不清了：重读一遍再审',
    'TEMPLATE_NOT_ENABLED': '本部没有这个模板：template 填“每篇最少独立来源组数”里的那个键',
}


def is_source(doc_id):
    return str(doc_id or '').startswith(('company-governance:', 'interview'))


def source_note(doc_id):
    d = str(doc_id or '')
    if d.startswith('company-governance:'):
        return '算来源（这家公司的开局章程，一家公司算一组）'
    if d.startswith('media-public:'):
        return '已发表的稿件：可以引用，来源按它自己的出处算'
    if d.startswith(('PDOC-PPOST', 'PDOC-')):
        return '广场帖子/公告帖：可以一起引用，但不能单独算来源'
    if d.startswith('interview'):
        return '采访原话：当事人亲口讲亲历的事才算来源'
    return '可以引用；单独能不能算来源要看世界核对'


def dumps(o):
    return json.dumps(o, ensure_ascii=False, separators=(',', ':'))


def hm(t):
    r = int(t) % DAY; return '第%d天 %02d:%02d' % (int(t) // DAY + 1, r // 3600000, r % 3600000 // 60000)


def post_of(inp):
    """本人的编辑部任职：(目标行, 角色)。不是媒体人返回 None。"""
    for o in ((inp.get('engineering') or {}).get('deliberation') or {}).get('objectives') or []:
        if isinstance(o, dict) and str(o.get('id', '')).startswith('appointment:') and o.get('role') in ('JOURNALIST', 'EDITOR'):
            return o, o['role']
    for a in inp.get('appointments') or []:
        if a.get('role') in ('JOURNALIST', 'EDITOR'):
            return {'id': None, 'organizationPartyId': a.get('organizationPartyId')}, a['role']
    return None


SYM = {c[0]: '%s（%s）' % (c[1], c[0]) for c in getattr(_TL, 'COMPANIES', [])}


def market_rows(market):
    rows = []
    for m in market or []:
        try:
            last = m.get('lastPrice'); ref = m.get('referencePrice')
            chg = '' if last in (None, '') or ref in (None, '') else '%+.2f%%' % ((float(last) / float(ref) - 1) * 100)
        except (TypeError, ValueError, ZeroDivisionError):
            chg = ''
        rows.append('%s｜最新 %s %s｜买一 %s 卖一 %s｜参考价 %s' % (SYM.get(m.get('symbol'), m.get('symbol')), m.get('lastPrice') or '无成交', chg, m.get('bestBid') or '—', m.get('bestAsk') or '—', m.get('referencePrice')))
    return rows


def page(person, name, inp):
    E = inp.get('engineering') or {}; P = inp.get('profile') or {}; now = int(inp['time'])
    obj, role = post_of(inp); org = obj.get('organizationPartyId')
    beat = BEATS.get(org, (org, '', ''))
    duty = E.get('personalDuty') or {}
    d = {'你': '%s，%s的%s。' % (name, beat[0], '记者' if role == 'JOURNALIST' else '编辑'),
         '本部定位': {'跑什么': beat[1], '节奏参考': beat[2], '读者': obj.get('intendedAudience'), '编辑守则': obj.get('editorialPractice'),
                  '每篇最少独立来源组数（按模板）': obj.get('minimumIndependentSources')},
         '分工': ('你负责找选题、读材料、约采访、写稿投稿（media.story.propose → media.story.submit）。稿子要由本部编辑读过并批准才能发表。'
                '一个题只立一次；投稿时 storyId 原样抄“本部的稿子”里的（世界会给你的题加上前缀，不要自己再加），expectedRevision 填那里的版次。'
                '证据里至少要有一份“算来源”的材料（看“读过的”列表里每份后面的说明），只引用广场公告帖会被退回。'
                if role == 'JOURNALIST' else
                '你负责审稿：先读完记者投来的那一版内稿（role.reading.start 读 draftDocId/draftVersion），再决定批准或退回（media.story.review），批准后可以发表（media.story.publish）。你自己不写稿。'),
         '投稿规则': E.get('editorialProcedure')}
    tools = [t for t in inp.get('tools') or [] if t['name'].startswith(MEDIA_TOOLS) or t['name'] in OTHER_TOOLS]
    d['此刻可用的动作（参数表）'] = tools
    # —— 以上基本不变（吃缓存），以下每次在变 ——
    d['现在'] = {'time': now, '时刻': hm(now), '办公时段': '工作日 09:00–12:00、13:00–15:00', '此刻在办公时段内': bool(duty.get('routineOpen'))}
    for off in ((inp.get('interview') or {}).get('officeWorkBudgets') or {}).get('offices') or []:
        if off.get('organizationPartyId') == org:
            d['现在']['本部可用工时'] = '%.1f 分钟（写一篇稿约 10 秒、审稿 3 秒、采访按预约时长占用）' % (float(off.get('availableMillis') or 0) / MIN)
    stories = [s for s in inp.get('media') or [] if isinstance(s, dict)]
    if stories:
        d['本部的稿子'] = [{'storyId': s.get('storyId'), '题目': s.get('topic'), '模板': s.get('template'), '状态': STATUS.get(s.get('status'), s.get('status')),
                         '版次 revisionNo': s.get('revisionNo'), '是我的': s.get('own'), '我能审': s.get('canReview'), '我能发表': s.get('canPublish'),
                         '内稿': ('%s 第 %s 版' % (s.get('draftDocId'), s.get('draftVersion'))) if s.get('draftDocId') else '还没投稿',
                         '已发表': ('%s 第 %s 版' % (s.get('publicDocId'), s.get('publicVersion'))) if s.get('publicDocId') else None,
                         '审稿意见': s.get('reviewNotes')} for s in stories[-8:]]
        pub = [s for s in stories if s.get('status') == 'PUBLISHED']
        d['本部已发表'] = '%d 篇' % len(pub)
    else:
        d['本部的稿子'] = '本部还没有立过题。'
    read = [x for x in P.get('readExperiences') or [] if isinstance(x, dict)]; seen = {(x.get('docId'), x.get('version')) for x in read}
    srcs = [x for x in read if is_source(x.get('docId'))]; rest = [x for x in read if not is_source(x.get('docId'))][-10:]
    d['读过的（投稿只能引用这些；重看全文用 look）'] = [{'docId': x.get('docId'), 'version': x.get('version'), '标题': x.get('title'),
                                          '引用填 lastReadRef': x.get('lastReadRef'), '能不能算来源': source_note(x.get('docId'))} for x in srcs + rest]
    if not srcs:
        d['读过的（投稿只能引用这些；重看全文用 look）'].append('你还没读过任何“算来源”的材料：投稿前至少先读一份相关公司的开局章程（还没读的材料里 docId 以 company-governance: 开头的）。')
    cat = [c for c in P.get('catalog') or [] if (c.get('docId'), c.get('version')) not in seen]
    d['还没读的公开材料（读要花时间）'] = [{'docId': c['docId'], 'version': c['version'], '标题': c.get('title'), '约几分钟': round((c.get('readDurationMillis') or 0) / 60000, 1)}
                              for c in cat][:15]
    if len(cat) > 15:
        d['还没读的公开材料（读要花时间）'].append('……另有 %d 份，可以用 role.library.search 按关键词找' % (len(cat) - 15))
    if P.get('activeReadings'):
        d['正在读'] = P['activeReadings']
    feed = (inp.get('groups') or {}).get('feed') or []
    if feed:
        d['广场和新闻流（标题）'] = [{'docId': x.get('docId'), 'version': x.get('version'), '标题': x.get('title'), '发布人': x.get('publisher') or x.get('publisherName')} for x in feed[:10]]
    iv = inp.get('interview') or {}
    if iv.get('invites') or iv.get('sessions'):
        d['采访'] = {'邀请': iv.get('invites'), '进行中/约好的': iv.get('sessions')}
    tb = ((E.get('householdLife') or {}).get('townBulletin'))
    if tb:
        d['镇上公开的消息'] = '；'.join(str(tb[k]) for k in ('date', 'temperature', 'fluNotice', 'weather', 'festival', 'outsideOrders') if tb.get(k))
    if P.get('market') and org in ('markets-desk', 'wire', 'aggregator-desk', 'investigative'):
        d['行情（简表）'] = market_rows(P['market'])
    notes = sorted([n for n in inp.get('notices') or [] if isinstance(n, dict)], key=lambda n: int(n.get('timeMillis') or 0))
    med = [n for n in notes if 'MEDIA' in str(n.get('kind')) or 'INTERVIEW' in str(n.get('kind'))][-6:]
    if med or notes:
        d['最近几次动作的回执'] = ['%s %s → %s%s' % (hm(n.get('timeMillis') or 0), n.get('kind'), '受理' if n.get('accepted') else '被拒',
                                              '（%s：%s）' % (n.get('reason'), MEDIA_REASON.get(n.get('reason'), '')) if n.get('reason') and not n.get('accepted') else '')
                               for n in (med or notes[-6:])]
    bad = [n for n in med if not n.get('accepted') and n.get('reason') in MEDIA_REASON]
    if bad:
        d['【终端提醒】'] = '你最近一次被退回的原因：%s。照原样再投结果一样，先按这个原因改。' % MEDIA_REASON[bad[-1]['reason']]
    return dumps(d), org


SYSTEM = ('你是一座虚构小镇上一家编辑部的记者或编辑，请完全站在这个人的处境上，按新闻职业的标准独立判断。\n\n'
          '【小镇】镇上有十家上市公司（其中两家已停业）、一家银行、一家基金，一百户居民，很多人持有这些公司的股票。交易所开市以后，大家会根据公司公告、经营报告和新闻来买卖。'
          '你们写的稿子会进全镇的新闻流，订了本部刊物的居民会收到通知。你写的东西会影响别人的判断，所以只写有材料支撑的事。\n\n'
          '【时间】time 是开局起的毫秒数，一天 86,400,000 毫秒，开局那天是周一。工作日 09:00–12:00、13:00–15:00 是办公时段。\n\n'
          '【你面前有什么】每次叫你，给你一页“此刻”：本部定位、分工、投稿和引用规则、本部的稿子走到哪一步、你读过的材料（投稿只能引用这些）、还没读的公开材料、广场和新闻流、采访、镇上公开的消息、可用动作的参数表。'
          '页面上没写的事不要编。\n\n'
          '【可以查的】回复 {"look":"doc","docId":"…"} 重看一份读过的材料全文。一次查一样，这次叫醒最多查 1 次，查东西不花时间。没读过的要用 role.reading.start 去读，要花时间。\n\n'
          '【决定】只做一件事，回复：{"tool":"动作名","args":{…},"decision":{"objective":"目标 id","basis":"一两句话的理由","reviewAfterMillis":毫秒数}}\n'
          '等待用 role.wait（不带 args）。args 严格按参数表填，storyId、docId、version、lastReadRef 这类标识符原样取自页面。objective 填页面里本人编辑部任职那一行的 id（appointment: 开头）。'
          '没有值得写的就等，不必为了发稿而发稿；有新材料、新公告、约好的采访、待审的稿子时再来。reviewAfterMillis 写多久以后再看：有待办就短一些，没有就隔几小时。\n\n'
          '【写稿】标题和正文用中文，像真正的报道：先说发生了什么，再说依据是哪份材料，区分事实和判断，不确定的写明没核实。只引用读过的材料，来源组数要够模板的要求。\n\n'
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


def look(inp, q):
    read = [x for x in (inp.get('profile') or {}).get('readExperiences') or [] if isinstance(x, dict)]
    did = str(q.get('docId') or '')
    x = next((r for r in reversed(read) if r.get('docId') == did), None)
    if not x:
        return '你没读过“%s”。读过的有：%s。没读过的要用动作 role.reading.start 去读。' % (did, '、'.join(str(r.get('docId')) for r in read[-12:]) or '无')
    return dumps({'docId': x.get('docId'), 'version': x.get('version'), '标题': x.get('title'), 'lastReadRef': x.get('lastReadRef'), '正文': (x.get('body') or '')[:6000]})


def wake_view(inp):
    """媒体人在意的“新事”：新的公开材料、新闻流、本部稿子的状态、采访。行情不算。"""
    P = inp.get('profile') or {}
    return dumps({'cat': sorted('%s@%s' % (c.get('docId'), c.get('version')) for c in P.get('catalog') or [] if isinstance(c, dict)),
                  'feed': [x.get('docId') for x in (inp.get('groups') or {}).get('feed') or [] if isinstance(x, dict)],
                  'media': [(s.get('storyId'), s.get('status'), s.get('revisionNo'), s.get('draftVersion')) for s in inp.get('media') or [] if isinstance(s, dict)],
                  'iv': (inp.get('interview') or {}).get('invites'), 'ivs': (inp.get('interview') or {}).get('sessions')})


def idle(inp):
    """手上没有要写的稿（自己名下未投或被退回）、没有能审能发的稿、没有采访邀请或约好的采访。"""
    mine = [x for x in inp.get('media') or [] if isinstance(x, dict)]
    if any(x.get('own') and x.get('status') in ('DRAFT', 'RETURNED') for x in mine) or any(x.get('canReview') or x.get('canPublish') for x in mine):
        return False
    iv = inp.get('interview') or {}
    return not (iv.get('invites') or iv.get('sessions'))


def story_guard(inp, tool, a):
    """明显填错、交给世界一定会被退回的稿件动作：先拦下，告诉本人错在哪，让他自己重新决定。"""
    mine = [x for x in inp.get('media') or [] if isinstance(x, dict)]
    ids = {x.get('storyId') for x in mine}
    own_draft = [x for x in mine if x.get('own') and x.get('status') in ('DRAFT', 'RETURNED')]
    read = [x for x in (inp.get('profile') or {}).get('readExperiences') or [] if isinstance(x, dict)]
    if tool == 'media.story.propose' and own_draft:
        x = own_draft[0]
        return '你已经有一个还没投稿的题：《%s》（storyId=%s，版次 %s）。先把它写好投出去（media.story.submit，storyId 原样填 %s），不要再立新题；不想写了就用 media.work.cancel。' % (
            x.get('topic'), x.get('storyId'), x.get('revisionNo'), x.get('storyId'))
    if tool in ('media.story.submit', 'media.story.review', 'media.story.publish', 'media.story.correction') and a.get('storyId') not in ids:
        cand = own_draft if tool == 'media.story.submit' else [x for x in mine if x.get('canReview') or x.get('canPublish')]
        return 'storyId “%s” 不是本部的稿子。可用的是：%s。storyId 要一字不差地照抄。' % (
            a.get('storyId'), '；'.join('%s（《%s》，%s）' % (x.get('storyId'), x.get('topic'), STATUS.get(x.get('status'), x.get('status'))) for x in cand) or '暂时没有')
    if tool == 'media.story.submit':
        ev = a.get('evidence') if isinstance(a.get('evidence'), list) else []
        if not any(is_source((e or {}).get('docId')) for e in ev if isinstance(e, dict)):
            srcs = [x for x in read if is_source(x.get('docId'))]
            if srcs:
                return '这篇稿的证据里没有一份“算来源”的材料，交上去会按“证据不合格”退回。你读过、算来源的有：%s。把相关的那份加进 evidence（docId、version、index 照抄 lastReadRef）。' % (
                    '；'.join('%s（%s，index=%s）' % (x.get('docId'), x.get('title'), (x.get('lastReadRef') or {}).get('index')) for x in srcs[-6:]))
            return '这篇稿的证据里没有一份“算来源”的材料，你也还没读过任何一份（公司开局章程 company-governance:公司:1 这类）。先用 role.reading.start 读一份相关公司的开局章程，读完再投。'
    if tool == 'media.story.review':
        x = next((y for y in mine if y.get('storyId') == a.get('storyId')), None)
        if x and not x.get('canReview'):
            return '这篇稿现在不能审：%s。只有记者已经投稿、你又读完了那一版内稿（draftDocId）的稿子才能审。' % STATUS.get(x.get('status'), x.get('status'))
    return None


def handle(person, name, inp, call):
    """媒体人的一次叫醒。返回 None（不是媒体任职）或 (回答原文, 用量, 花费, 记录)。"""
    if not post_of(inp):
        return None
    first, org = page(person, name, inp)
    names = {t['name'] for t in inp.get('tools') or []}
    read_keys = {(x.get('docId'), x.get('version')) for x in (inp.get('profile') or {}).get('readExperiences') or [] if isinstance(x, dict)}
    now = int(inp['time'])
    with govloop.LOCK:
        last = dict((govloop.STATE.setdefault('media', {}).get(person) or {}))
    msgs = [{'role': 'user', 'content': first + '\n\n以上是你此刻看到的。先查还是直接决定，由你定；只输出一个 JSON 对象。'}]
    usage = {'in': 0, 'hit': 0, 'out': 0}; cost = 0.0; looks = []; text = ''; final = None; nudged = False; guarded = 0
    for _ in range(5):
        text, u, c = call(SYSTEM, msgs)
        for k in usage:
            usage[k] += u.get(k, 0)
        cost += c; obj = parse(text)
        if obj is None:
            msgs += [{'role': 'assistant', 'content': (text or '')[:300]}, {'role': 'user', 'content': '看不懂这个回答。只输出一个 JSON 对象：要么 {"look":…}，要么 {"tool":…,"decision":{…}}。'}]; continue
        if isinstance(obj.get('look'), str):
            if len(looks) >= 1:
                msgs += [{'role': 'assistant', 'content': dumps(obj)}, {'role': 'user', 'content': '这次不能再查了。现在给出你的决定：{"tool":…,"decision":{…}}。'}]; continue
            a = look(inp, obj); looks.append({'q': obj, 'a': a})
            msgs += [{'role': 'assistant', 'content': dumps(obj)}, {'role': 'user', 'content': a + '\n\n现在给出你的决定。'}]; continue
        if obj.get('tool') in names:
            a = obj.get('args') if isinstance(obj.get('args'), dict) else {}
            warn = None
            if obj['tool'] == 'role.reading.start' and (a.get('docId'), a.get('version')) in read_keys:
                warn = '这份材料你已经读过了，重看全文用 {"look":"doc","docId":"%s"}，不花时间。' % a.get('docId')
            elif obj['tool'] not in ('role.wait', 'role.reading.start') and last.get('tool') == obj['tool'] and last.get('args') == a and now - int(last.get('time') or 0) < DAY:
                warn = '这个动作和你 %s 做的那次完全一样。如果那次已经受理（看回执和稿子状态），就不用再做；如果被拒了，原样再做结果也一样。确实要再做一次，就原样再回复一遍。' % hm(last.get('time') or 0)
            guard = story_guard(inp, obj['tool'], a) if guarded < 2 else None
            if guard:
                guarded += 1; looks.append({'q': {'look': '终端提示'}, 'a': guard})
                msgs += [{'role': 'assistant', 'content': dumps(obj)}, {'role': 'user', 'content': guard + ' 请重新给出你的决定。'}]; continue
            if warn and not nudged:
                nudged = True; looks.append({'q': {'look': '终端提示'}, 'a': warn})
                msgs += [{'role': 'assistant', 'content': dumps(obj)}, {'role': 'user', 'content': warn + ' 请重新给出你的决定。'}]; continue
            final = obj; break
        msgs += [{'role': 'assistant', 'content': dumps(obj)}, {'role': 'user', 'content': '此刻没有“%s”这个动作。可用的动作见参数表。' % obj.get('tool')}]
    fallback = final is None
    if fallback:
        oid = (post_of(inp)[0] or {}).get('id') or (((inp.get('engineering') or {}).get('deliberation') or {}).get('objectives') or [{}])[0].get('id')
        final = {'tool': 'role.wait', 'decision': {'objective': oid, 'basis': '【没有给出可用的决定，按等待处理】', 'reviewAfterMillis': 3600000}}
    with govloop.LOCK:
        govloop.STATE.setdefault('media', {})[person] = {'tool': final.get('tool'), 'args': final.get('args') if isinstance(final.get('args'), dict) else {}, 'time': now}; govloop.save()
    return dumps(final), usage, cost, {'page': first, 'system': SYSTEM, 'looks': looks, 'raw': text, 'fallback': fallback, 'company': org}
