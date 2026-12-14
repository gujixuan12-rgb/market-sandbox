#!/usr/bin/env python3
"""一次叫醒里的“小循环”：行情终端 + 本人的笔记本。

世界照常按事件叫醒一个人、每次只收一个动作；变的是这个人怎么想：
先拿到一页很短的“此刻”，想看细的就自己查（盘口、逐笔、K 线、持仓盈亏、读过的资料、自己的笔记、规则细节），
查完只交一个决定，可以顺手在笔记本上记一句。查东西不花世界时间，读没读过的资料仍然是世界里的动作、要花时间。

信息边界：
- 盘口、逐笔、K 线是公开行情，取自世界的委托表和成交表，给个人看的是匿名后的汇总；
- 账户、持仓、成本、挂单、读过的资料、私信只来自世界给这个人的那份输入；
- 笔记本存在运行目录的 notebooks/ 下，一人一个文件，不进世界的账本，只有本人和上帝视角看得到。
"""
import collections, json, os, threading, time
TOWN_ORGS = '镇上还有银行、一家基金公司、八个编辑部（会发稿）和一个公开的广场（谁都能发帖）。'   # 媒体没开工时由转接台改写

DAY = 86_400_000
H = {}                                   # 转接台启动时注入：clock、cname、session_open、reject、companies


def setup(helpers, run_dir, world_url):
    H.update(helpers); H['market'] = Market(world_url); H['notes'] = Notebook(os.path.join(run_dir, 'notebooks'))
    H['nw0_path'] = os.path.join(run_dir, 'networth0.json')                 # 每个人第一次被叫醒时的净资产，用来算“开局以来”
    H['nw0'] = json.load(open(H['nw0_path'], encoding='utf-8')) if os.path.exists(H['nw0_path']) else {}


COMMISSION, STAMP = 0.0002, 0.0003       # 小镇开局的收费：佣金买卖都收，印花税只收卖方


def is_town(inp):
    """世界给的交易规则里带收费说明的，就是小镇开局（第六版）。"""
    return 'tradingFees' in ((inp.get('engineering') or {}).get('exchangeSessions') or {})


def baseline(person, net_worth):
    with NW_LOCK:
        if person not in H['nw0']:
            H['nw0'][person] = net_worth
            json.dump(H['nw0'], open(H['nw0_path'], 'w', encoding='utf-8'))
        return H['nw0'][person]


NW_LOCK = threading.Lock()


def rules(topic):
    t = RULES.get(topic)
    if t and H.get('town'):
        t = t.replace('买卖没有手续费。', '每笔成交都收费：佣金是成交金额的 0.02%，买卖双方各付；卖出另收 0.03% 的印花税。成交以后从账户里扣，挂单和撤单不收费。')
        t = t.replace('单子进簿但不成交，可以撤。', '单子进簿但不成交；09:25 之前可以撤，09:25 到 09:30 不能撤。')
        t = t.replace('账单到期时现金不够会欠费。', '账单到期时现金不够会欠费。每户隔一阵还有一笔大额开销（“现在”里写着金额和还有几天），到期自动扣，钱不够就整笔记成欠款，之后要用 household.pay 补上。')
    return t


def hm(t):
    r = int(t) % DAY; return '%02d:%02d' % (r // 3600000, r % 3600000 // 60000)


def dumps(o):
    return json.dumps(o, ensure_ascii=False, separators=(',', ':'))


# ---------------------------------------------------------------- 公开行情
class Market:
    def __init__(self, world_url):
        self.url = world_url; self.w = None; self.t = None; self.orders = []; self.trades = []; self.lock = threading.Lock(); self.fail = 0

    def refresh(self, now):
        with self.lock:
            if self.t == now:
                return
            try:
                if self.w is None:
                    from worldclient import World
                    self.w = World(self.url); self.w.admin_local()
                tabs = {}
                for name in ('orders', 'trades'):
                    st, t = self.w.get('/api/admin/course/%s' % name, timeout=8)
                    if st != 200:
                        raise RuntimeError('行情表 %s 返回 %s' % (name, st))
                    tabs[name] = [dict(zip(t['columns'], row)) for row in t['rows']]
                self.orders, self.trades, self.t = tabs['orders'], tabs['trades'], now
            except Exception:
                self.fail += 1; self.w = None                 # 取不到就沿用上一份，下次再连

    def book(self, symbol):
        bids = collections.Counter(); asks = collections.Counter()
        for o in self.orders:
            if o['标的'] == symbol and o['状态'] == 'ACTIVE' and o['类型'] == 'LIMIT' and o['限价']:
                rem = int(o['数量']) - int(o['已成交'])
                if rem > 0:
                    (bids if o['方向'] == 'BUY' else asks)[float(o['限价'])] += rem
        return sorted(bids.items(), reverse=True), sorted(asks.items())

    def indicative(self, symbol, anchor):
        """集合竞价收单阶段：如果现在撮合，会是什么价、成交多少（能成交数量最多的价；并列取买卖余量差最小、再取离参考最近、再取较低）。"""
        bids, asks = self.book(symbol); best = None
        for p in sorted({x for x, _ in bids} | {x for x, _ in asks}):
            b = sum(q for x, q in bids if x >= p); a = sum(q for x, q in asks if x <= p); v = min(a, b)
            if v > 0:
                key = (-v, abs(a - b), abs(p - anchor), p)
                if best is None or key < best[0]:
                    best = (key, p, v)
        return (best[1], best[2]) if best else (None, 0)

    def sym_trades(self, symbol, day=None):
        ts = [t for t in self.trades if t['标的'] == symbol and (day is None or int(t['成交毫秒']) // DAY == day)]
        return sorted(ts, key=lambda t: (int(t['成交毫秒']), int(t['成交号'])))

    def bars(self, symbol, period, day):
        out = collections.OrderedDict()
        for t in self.sym_trades(symbol, None if period == 'day' else day):
            ms = int(t['成交毫秒']); key = ms // DAY if period == 'day' else ms // (60000 if period == '1m' else 300000)
            p = float(t['成交价']); q = int(t['股数']); b = out.get(key)
            if b is None:
                out[key] = [p, p, p, p, q, 1]
            else:
                b[1] = max(b[1], p); b[2] = min(b[2], p); b[3] = p; b[4] += q; b[5] += 1
        return out


# ---------------------------------------------------------------- 笔记本
NOTE_CAPS = {'看法': 10, '计划': 3, '教训': 5, '流水': 6}; NOTE_LEN = 120
_KIND = {'看法': '看法', 'view': '看法', '计划': '计划', 'plan': '计划', '教训': '教训', 'lesson': '教训', '经验': '教训', '流水': '流水', 'log': '流水'}


class Notebook:
    """每人一本，四栏：看法（每只股票只留最新一条）、计划、教训、流水；每栏有上限，写满了新的挤掉旧的。
    <人>.json 是当前的本子（模型看到的就是它，大小有上限）；<人>.history.jsonl 是写过的全部（上帝视角用，模型只能按关键词调回几条）。"""

    def __init__(self, d):
        self.d = d; os.makedirs(d, exist_ok=True); self.lock = threading.Lock()

    def load(self, person):
        p = os.path.join(self.d, person + '.json')
        return json.load(open(p, encoding='utf-8')) if os.path.exists(p) else {'看法': {}, '计划': [], '教训': [], '流水': []}

    def add(self, person, t, kind, text, symbol=None, about=None):
        kind = _KIND.get(str(kind or '').strip().lower(), _KIND.get(str(kind or '').strip(), '流水')); text = str(text).strip()[:NOTE_LEN]
        if not text:
            return
        if kind == '看法' and not symbol:
            kind = '流水'
        with self.lock:
            nb = self.load(person); item = {'t': t, '时刻': H['clock'](t), '话': text}
            if kind == '看法':
                nb['看法'][symbol] = item
                while len(nb['看法']) > NOTE_CAPS['看法']:
                    nb['看法'].pop(min(nb['看法'], key=lambda k: nb['看法'][k]['t']))
            else:
                nb[kind] = (nb[kind] + [item])[-NOTE_CAPS[kind]:]
            json.dump(nb, open(os.path.join(self.d, person + '.json'), 'w', encoding='utf-8'), ensure_ascii=False)
            with open(os.path.join(self.d, person + '.history.jsonl'), 'a', encoding='utf-8') as f:
                f.write(json.dumps({'t': t, 'clock': H['clock'](t), 'kind': kind, 'symbol': symbol if kind == '看法' else None, 'note': text, 'about': about}, ensure_ascii=False) + '\n')

    def digest(self, person, symbols, day):
        """放进“此刻”的那一小段：计划全部（最多 3 条）、和手里股票有关的看法（最多 6 条）、最近 2 条流水。"""
        nb = self.load(person); out = {}; tm = lambda x: x['时刻'][-8:-3] if x['t'] // DAY == day else x['时刻'][:3]
        if nb['计划']:
            out['计划'] = [x['话'] for x in nb['计划']]
        views = ['%s：%s' % (s, nb['看法'][s]['话']) for s in symbols if s in nb['看法']][:6]
        if views:
            out['看法'] = views
        if nb['流水']:
            out['流水'] = ['%s %s' % (tm(x), x['话']) for x in nb['流水'][-2:]]
        rest = len(nb['看法']) - len(views) + len(nb['教训'])
        if rest > 0:
            out['其余'] = '另有 %d 条看法和教训，查 notes 可看' % rest
        return out

    def full(self, person):
        nb = self.load(person)
        return {'看法（每只股票只留最新一条）': ['%s：%s（%s）' % (s, x['话'], x['时刻'][:-3]) for s, x in nb['看法'].items()] or '空', '计划（最多 3 条）': [x['话'] for x in nb['计划']] or '空',
                '教训（最多 5 条）': [x['话'] for x in nb['教训']] or '空', '流水（最近 6 条）': ['%s %s' % (x['时刻'][:-3], x['话']) for x in nb['流水']] or '空'}

    def search(self, person, kw):
        p = os.path.join(self.d, person + '.history.jsonl')
        hist = [json.loads(l) for l in open(p, encoding='utf-8')] if os.path.exists(p) else []
        return ['%s｜%s%s｜%s' % (n['clock'][:-3], n['kind'], ' ' + n['symbol'] if n.get('symbol') else '', n['note']) for n in hist if kw in n['note'] or kw in str(n.get('symbol') or '')][-5:]


# ---------------------------------------------------------------- 规则说明
RULES = {
    '交易': '限价单 personal.order.limit，args {"accountId":…,"symbol":…,"side":"BUY 或 SELL","limitPrice":"9.85","quantity":100}：价格两位小数、要在今天的涨跌停范围内；买入是 100 股的整数倍、要有足够的可用现金；卖出要有可卖持仓。'
          '对手价合适立即成交，否则挂在簿上直到成交、你撤单或收盘（收盘时没成交的挂单自动撤销）。市价单 personal.order.market 不填 limitPrice，按对手价成交，没成交的部分立即撤销；对面没有挂单时会被退回。'
          '撤单 personal.order.cancel，args {"accountId":…,"orderRef":…}，orderRef 取自“我的挂单”。同一时刻可以有多张挂单；改价就是先撤再挂。不能和自己的挂单成交。买卖没有手续费。',
    '集合竞价': '工作日 09:15–09:30 收单：只能挂限价单，单子进簿但不成交，可以撤。09:30 按能成交数量最多的同一个价格一次撮合，所有成交都是这一个价：买单的限价是你最多肯出的价，卖单的限价是你最少肯收的价，'
            '不会因为报得高就多付、报得低就少收。没成交的留在簿上进入连续交易。收单阶段查 depth 能看到“如果现在撮合”的价格和数量。',
    '资金': '卖股票的钱可以马上再买股票，但要到下一个工作日才能拿去付账单或转出。挂着的买单按限价冻结现金，挂着的卖单冻结对应的股票。每周发一次工资、扣一次生活账单；账单到期时现金不够会欠费。'
          '涨跌停是上一个有成交的交易日收盘价的上下 10%，从没成交过就用开局参考价。',
    '提醒': 'decision.reviewAfterMillis（必填）是多少毫秒以后再来叫你。等待（role.wait）时还可以在 decision 里加：marketWatch 到价提醒 {"symbol":…,"untilMillis":绝对毫秒数,"bidAtLeast":"9.90","askAtMost":"9.60"}（两个门槛可只填一个）；'
          'publicPostWake "IMMEDIATE" 表示广场一有陌生人的新帖就叫你；marketSessionWake "IMMEDIATE" 表示开盘、午休、复盘、收盘都叫你。私信、订阅的刊物来稿、自己的单子成交、发工资和扣账单，随时会叫你，不用设置。'
          '挂单、撤单、发帖这些事做完以后不会马上再叫你，所以一次想清楚。',
    '资料': '没读过的资料要用动作 role.reading.start 去读，args {"docId":…,"version":…}，读要花世界里的时间（catalog 里有每份的分钟数），读完才算知道内容。想连着读几份，在顶层加 "alsoRead":[{"docId":…,"version":…}]（最多 4 份）。'
          'role.library.search 翻资料目录，args {"query":"关键词，可留空"}。读过的资料随时可以用 {"look":"doc"} 重看全文，不花时间。',
    '社交': 'platform.post 在广场发帖，args {"title":…,"body":…}，写一帖要一分钟，全镇都看得到。social.send 给联系人发私信，args {"toPartyId":…,"channel":…,"title":…,"body":…}。media.subscription.join 订阅刊物，args {"target":"刊物的 organization"}。'
          'interview.respond 答复记者的采访邀请。household.pay 办一项家庭服务，args {"offerId":…}。personal.account.open 开证券账户，args {}。',
}
LOOKS = '''- depth：一只股票的五档盘口，{"look":"depth","symbol":"BNK1"}
- tape：一只股票最近的逐笔成交，{"look":"tape","symbol":"BNK1"}
- kline：K 线，{"look":"kline","symbol":"BNK1","period":"1m"}，period 可以是 1m、5m、day
- position：我的持仓明细（成本、现价、盈亏、占比）、挂单、今天的成交
- mytrades：我全部的委托和成交记录
- notes：翻我的笔记本；带关键词就在写过的全部笔记里找，{"look":"notes","q":"关键词，可省"}
- doc：重看一份读过的资料全文，{"look":"doc","docId":"…"}
- catalog：还有哪些资料可以读
- news：私信、通知、广场帖子、刊物来稿、采访邀请
- rules：规则细节，{"look":"rules","topic":"交易"}，topic 可以是 交易、集合竞价、资金、提醒、资料、社交'''


def system_prompt(investor, auction, facts, max_looks, town=False):
    who = (('你是一座虚构小镇里的一位全职个人投资者：不另有工作，家里也没有工资，全家每周的生活费和到期的大额开销，都要靠买卖镇上十家公司的股票挣出来。开市时段你都坐在行情终端前。用的是自己家的钱，赚了亏了都是自己的。'
            if town else '你是一座虚构小镇里的一位全职个人投资者：不另有工作，靠买卖镇上十家公司的股票过日子，开市时段都坐在行情终端前。用的是自己家的钱，赚了亏了都是自己的。')
           if investor else '你是一座虚构小镇里的一位居民，不是专业交易员：有工作、有家，手里有些积蓄，可以在交易所买卖镇上公司的股票。')
    hours = ('工作日 09:15–09:30 集合竞价收单（只能挂限价单，%s09:30 按同一个价格一次撮合），' % ('09:25 以后不能撤单，' if town else '') if auction else '工作日 ') + '09:30–11:30、13:00–15:00 连续交易。'
    if town:
        hours += '每笔成交收成交金额 0.02% 的佣金（买卖都收），卖出另收 0.03% 的印花税。'
    pace = ('你是全职看盘的人：开市时段通常 2 到 10 分钟（120000–600000）后再看，手里有挂单或在等价位时取短的；休市以后可以直接等到下一次开市。等待时不写 marketSessionWake 就按 IMMEDIATE。'
            if investor else '按你的生活节奏定：没有要紧事，就等到午休、收工或明天（几小时到一天）；手里有挂单或在等一件具体的事，可以短一些（十几分钟到一小时）。不要习惯性地写一分钟。')
    trade = ('\n\n【你的交易】“你”里写了你的投资风格、平时的做法和开局时对几只股票的初步印象（那只是你个人的看法，别人的和你不一样）。每一笔都由你此刻自己判断：做哪只、什么价、多少股，或者不做。'
             '卖一价低于你心里的价位，按卖一买进就是按你认为便宜的价钱买到；买一价高于你心里的价位、而你手里有这只股票，按买一卖出就是按你认为偏贵的价钱卖掉。挂一个更好的价等别人来成交可以多赚几分钱，但可能一直等不到。' if investor else '')
    return (who + '请完全站在这个人的处境、性格和利益上做决定。\n\n'
            '【小镇】十家上市公司：' + '；'.join('%s %s（%s）' % c for c in H['companies']) + '。' + TOWN_ORGS + (facts or '') + '\n\n'
            '【时间】time 是开局起的毫秒数，一天 86,400,000 毫秒，开局那天是周一。交易所' + hours + '\n\n'
            '【你面前有什么】一个行情终端和一本只有你自己看得到的笔记本。每次叫你，先给你一页“此刻”：时间、为什么叫你、账户、持仓盈亏、挂单、十只股票的报价、笔记本最近几条。想看得更细，先查，再决定。查东西不花时间。\n\n'
            '【可以查的】回复一个 JSON 对象 {"look":"名称",…}，一次查一样；这一次叫醒最多查 ' + str(max_looks) + ' 次，然后必须给出决定。\n' + LOOKS + '\n\n'
            '【决定】只做一件事，回复：{"tool":"动作名","args":{…},"decision":{"objective":"目标 id","basis":"一两句话的理由","reviewAfterMillis":毫秒数},"note":可省}\n'
            '动作：role.wait 等待（不带 args）；personal.order.limit 挂限价单 {"accountId","symbol","side":"BUY 或 SELL","limitPrice":"9.85","quantity":100}（价格两位小数、在涨跌停范围内，数量是 100 的整数倍）；'
            'personal.order.market 市价单（同上，不填 limitPrice）；personal.order.cancel 撤单 {"accountId","orderRef"}；role.reading.start 读一份没读过的资料 {"docId","version"}（要花时间）；'
            'personal.account.open、household.pay、platform.post、social.send、media.subscription.join、interview.respond（这几个的参数用 {"look":"rules","topic":"社交"} 查）。只能用“此刻”里列出的可用动作。\n'
            '查东西用 look，做事用 tool，是两回事：look 的名称不能写在 tool 里；想知道规则、想翻资料目录，都是 look（rules、catalog），不要为此动用动作。\n'
            'objective 原样取“目标”里的一个 id；basis 用你自己的口吻，不超过 200 字；reviewAfterMillis 是多久以后再来叫你：' + pace + '\n'
            'note 是写给以后的自己看的，值得记才记，不必每次都写。笔记本只有四栏，每栏有上限，写满了新的挤掉旧的，每条不超过 120 字：'
            '{"栏":"看法","股票":"BNK1","话":"…"} 我对一只股票的看法，每只只留最新一条；{"栏":"计划","话":"…"} 我在等什么、打算怎么做，最多留 3 条；'
            '{"栏":"教训","话":"…"} 值得长期记住的经验，最多留 5 条；只写一句字符串就记进“流水”，流水只留最近 6 条。一次最多记两条（写成数组）。下次叫你时会先给你计划、手里股票的看法和最近两条流水。' + trade + '\n\n每次只输出一个 JSON 对象，不要别的文字。')


# ---------------------------------------------------------------- “此刻”
def _px(x):
    return None if x in (None, '') else float(x)


LOT = 100                 # 一手多少股；合股开局（--shares 5000）是 1
SQUARE_NUDGE = False      # 转接台 --media-loop 时打开：爱说话的居民遇到事，页面上提一句可以去广场说两句
TALKED = {}               # person → 已经提过的事（每件事只提一次）


def talkative(person, investor):
    """约一成半的居民爱在广场说话，全职投资者约三成（按人固定）。"""
    import hashlib
    r = int(hashlib.sha1(('talk:' + person).encode()).hexdigest()[:8], 16) / 0xFFFFFFFF
    return r < (0.30 if investor else 0.15)


def talk_hint(person, inp):
    """爱说话的人遇到值得一说的事：持股涨跌接近停板、拿到分红、账单付不出、订的刊物来了新稿。只提醒，发不发由他定。"""
    E = inp.get('engineering') or {}; P = inp.get('profile') or {}; life = E.get('householdLife') or {}; now = int(inp['time']); day = now // DAY
    if not SQUARE_NUDGE or not talkative(person, bool(life.get('investorProfile'))):
        return None
    if 'platform.post' not in {t['name'] for t in inp.get('tools') or []}:
        return None
    seen = TALKED.setdefault(person, set()); ev = []
    mk = {m['symbol']: m for m in P.get('market') or []}
    for h in P.get('holdings') or []:
        m = mk.get(h.get('symbol')) or {}; last = _px(m.get('lastPrice')); ref = _px(m.get('referencePrice')) or _px((m.get('priceBand') or {}).get('basis'))
        if last and ref and abs(last / ref - 1) >= 0.07:
            ev.append(('px:%s:%d' % (h['symbol'], day), '你持有的 %s 今天%s了 %.1f%%' % (h['symbol'], '涨' if last > ref else '跌', abs(last / ref - 1) * 100)))
    for e in (life.get('recentEvents') or [])[-4:]:
        w = str(e.get('what') or '')
        if '分红' in w or '股息' in w:
            ev.append(('div:%s' % w[:40], '家里刚收到一笔分红（%s）' % w[:40]))
    if float(life.get('essentialCashShortfall') or 0) > 0:
        ev.append(('short:%d' % (day // 7), '这周的账单家里付不出来了'))
    dl = (E.get('mediaSubscriptions') or {}).get('deliveries') or []
    if dl:
        x = dl[-1]; ev.append(('news:%s' % (x.get('docId') or x.get('title')), '你订的刊物刚发了新稿《%s》' % (x.get('title') or '')))
    new = [(k, t) for k, t in ev if k not in seen]
    if not new:
        return None
    for k, _ in new:
        seen.add(k)
    return '；'.join(t for _, t in new[:2]) + '。你平时爱在镇上的广场说说自己的看法，要是有话想说，可以用 platform.post 发一帖（写一帖要一分钟，全镇都看得到）；不想说就不用管。'


def brief(person, name, inp, last_seen):
    E = inp.get('engineering') or {}; P = inp.get('profile') or {}; now = int(inp['time']); life = E.get('householdLife') or {}; inv = life.get('investorProfile') or {}
    plan = life.get('savingsPlan') or {}; duty = E.get('personalDuty') or {}; mdf = E.get('marketDecisionFacts') or {}; M = H['market']
    hmm = lambda m: '%02d:%02d' % (m // 60, m % 60)
    me = {'id': person, '姓名': name, '职业': life.get('occupation'), '家庭': life.get('household'), '心愿': life.get('goal'), '周薪': life.get('weeklyPay'), '每周生活账单': life.get('weeklyEssentialBill') if not life.get('weeklyBill') else None,
          '每周账单怎么算': ((life.get('weeklyBill') or {}).get('basis') or '') + ((life.get('weeklyBill') or {}).get('treatment') or '') or None,
          '储蓄打算': '想留 %s 周生活费（%s 元），闲钱可放 %s 个月；%s' % (plan.get('basicReserveWeeks'), plan.get('targetCashReserve'), plan.get('investmentHorizonMonths'), plan.get('riskPreference')) if plan else None,
          '可以处理私事的时段': '、'.join('%s–%s' % (hmm(a), hmm(b)) for a, b in [duty.get('morningMinutes') or [], duty.get('afternoonMinutes') or []] if a is not None) if duty.get('morningMinutes') else None,
          '关于这份工作': life.get('householdLabor') if is_town(inp) else None,
          '投资风格': inv.get('style'), '平时的做法': inv.get('habit'),
          '开局时对几只股票的初步印象': ['%s %s（心里的价位%s）' % (v.get('symbol'), v.get('impression'), v.get('roughWorth')) for v in inv.get('views') or []] or None, '关于这些印象': inv.get('viewsNote')}
    static = {'你': {k: v for k, v in me.items() if v}, '目标': [{'id': o.get('id'), '内容': o.get('purpose')} for o in (E.get('deliberation') or {}).get('objectives') or []]}
    so = H['session_open'](inp); day = now // DAY
    cur = {'time': now, '时刻': H['clock'](now), '交易所': '集合竞价收单中' if so == 'call' else '开市中' if so else '休市'}
    for k, lab in (('nextPayrollAt', '下次发薪'), ('nextEssentialBillAt', '下次账单')):
        if life.get(k) is not None and int(life[k]) >= 0:
            cur[lab] = '%.1f 天后' % (max(0, int(life[k]) - now) / DAY)
    up = life.get('upcomingExpense')
    if up:                                                   # 小镇开局：下一笔带期限的大额开销
        cur['下一笔大额开销'] = '%s，%s 元，%s 天后到期自动扣（钱不够就记欠款）%s' % (up.get('purpose'), up.get('amount'), up.get('daysLeft'),
                                                               '；按现在能动用的钱还差 %s 元' % up['cashShortfall'] if float(up.get('cashShortfall') or 0) > 0 else '')
    wb = life.get('weeklyBill')
    if wb:                                                   # 镇内循环开局：账单按家里实际的开销算，每周不一样
        items = lambda b: '%s 元（%s）' % (b.get('total'), '、'.join('%s %s' % (i.get('category'), i.get('amount')) for i in b.get('items') or []))
        if wb.get('lastBill'):
            cur['上一张周账单'] = items(wb['lastBill'])
        if wb.get('thisWeekSoFar'):
            cur['这一周到昨天为止家里的开销'] = items(wb['thisWeekSoFar'])
        se = wb.get('stockEffect')
        if se:                                               # 财富效应：有成交、价格离开参考价以后才有这一项
            try:
                shift = float(se.get('stockShift') or 0); mood = float(se.get('townMood') or 1)
                cur['股票对家里开销的影响'] = '家里的股票折下来相当于%s %.0f 元现金；镇上股票整体%s。合起来，可买可不买的开销比只看账上现金时%s %s' % (
                    '多了' if shift >= 0 else '少了', abs(shift), '比开局高，大家舍得花一点' if mood > 1.004 else '比开局低，大家都紧一紧' if mood < 0.996 else '和开局差不多',
                    '少' if str(se.get('optionalSpendingChange', '')).startswith('-') else '多', str(se.get('optionalSpendingChange', '')).lstrip('-'))
            except (TypeError, ValueError):
                pass
    if life.get('recentEvents'):
        cur['家里最近的事'] = ['%s %s' % (e.get('date'), e.get('what')) for e in life['recentEvents'][-8:]]
    tb = life.get('townBulletin')
    if tb:
        cur['镇上公开的消息'] = '；'.join(str(tb[k]) for k in ('date', 'temperature', 'fluNotice', 'weather', 'festival') if tb.get(k))
    if float(life.get('essentialCashShortfall') or 0) > 0:
        cur['账单缺口'] = life['essentialCashShortfall']
    d = {'现在': cur}
    acc = (P.get('accounts') or [None])[0]; port = (P.get('portfolios') or [{}])[0]
    mk = {m['symbol']: m for m in P.get('market') or []}; cost = {c['symbol']: _px(c.get('averageCost')) for c in mdf.get('holdingCosts') or []}
    # 这次为什么叫你：和上次看到的比一比
    why = []
    L = last_seen or {}
    if not L:
        why.append('这一轮第一次叫你')
    else:
        if acc and L.get('cash') is not None and acc.get('cash') != L['cash']:
            why.append('现金从 %s 变成 %s' % (L['cash'], acc.get('cash')))
        hold = {h['symbol']: h['quantity'] for h in P.get('holdings') or []}
        for s in sorted(set(hold) | set(L.get('hold') or {})):
            a, b = (L.get('hold') or {}).get(s, 0), hold.get(s, 0)
            if a != b:
                why.append('%s 持股从 %s 变成 %s（%s %s 股）' % (s, a, b, '买进' if b > a else '卖出', abs(b - a)))
        for s, m in mk.items():
            p0 = (L.get('last') or {}).get(s); p1 = _px(m.get('lastPrice'))
            if p0 and p1 and abs(p1 - p0) / p0 >= 0.005 and (s in hold or s in (L.get('hold') or {})):
                why.append('%s 最新价从 %.2f 到 %.2f' % (s, p0, p1))
        if so != L.get('so'):
            why.append({'call': '集合竞价开始收单', True: '开市了', False: '休市了', None: '休市了'}.get(so, '交易时段变了'))
        S0 = inp.get('social') or {}
        if len(S0.get('inbox') or []) > (L.get('inbox') or 0):
            why.append('来了新私信')
        if len(P.get('readExperiences') or []) > (L.get('read') or 0):
            why.append('资料读完了')
        if not why:
            why.append('到了你约定再看的时间' if now >= (L.get('reviewAt') or 0) - 2000 else '有与你相关的新情况')
    cur['为什么叫你'] = '；'.join(why[:6])
    th = talk_hint(person, inp)
    if th:
        cur['想说两句？'] = th
    if acc:
        d['账户'] = {'accountId': acc['accountId'], '现金': acc.get('cash'), '被挂着的买单占用': acc.get('frozenCash'), '可用现金（下新买单只能用这部分）': acc.get('availableCash'), '净资产约': port.get('netWorth')}
        nw = _px(port.get('netWorth'))
        if nw and is_town(inp):                              # 先让他看到自己是赚是亏
            base = baseline(person, nw)
            d['账户']['开局以来'] = '%+.0f 元（%+.2f%%）' % (nw - base, (nw - base) / base * 100) if base else None
    else:
        d['账户'] = '你还没有证券账户（现金 %s 元在生活账户里），先开户才能买卖' % life.get('ownWithdrawable')
    rows = []
    for h in P.get('holdings') or []:
        m = mk.get(h['symbol']) or {}; last = _px(m.get('lastPrice')) or _px((m.get('priceBand') or {}).get('basis')); c = cost.get(h['symbol'])
        rows.append('%s %s 股（可卖 %s）｜成本 %s｜现价 %s｜%s' % (h['symbol'], h['quantity'], h['available'], '%.2f' % c if c else '—', '%.2f' % last if last else '—',
                                                         '浮盈亏 %+.1f%%（%+.0f 元）' % ((last - c) / c * 100, (last - c) * h['quantity']) if c and last else '—'))
    d['持仓'] = rows
    oo = (E.get('personalMarket') or {}).get('openOrders') or []
    if oo:
        d['我的挂单'] = ['%s｜%s %s %s 股 @%s｜已成 %s' % (o.get('orderRef'), o.get('symbol'), '买' if o.get('side') == 'BUY' else '卖', o.get('quantity'), o.get('limitPrice'), o.get('filled')) for o in oo]
    M.refresh(now); quotes = []
    vol = collections.Counter()
    for t in M.trades:
        if int(t['成交毫秒']) // DAY == day:
            vol[t['标的']] += int(t['股数'])
    for s, m in mk.items():
        if os.environ.get('TOWN_LOOP') == '1' and s in ('MS1', 'PH1'):        # 镇内循环开局里停用、不上市的两只，不列出来
            continue
        b = m.get('priceBand') or {}; ref = _px(b.get('basis') or m.get('referencePrice')); last = _px(m.get('lastPrice'))
        line = '%s %s｜%s｜买一 %s｜卖一 %s｜今日 %s 股｜参考 %s，涨跌停 %s–%s' % (
            s, H['cname'].get(s, ''), ('%.2f（%+.1f%%）' % (last, (last - ref) / ref * 100) if last and ref else '无成交'),
            ('%s×%s' % (m['bestBid'], m.get('bestBidQuantity'))) if m.get('bestBid') else '无', ('%s×%s' % (m['bestAsk'], m.get('bestAskQuantity'))) if m.get('bestAsk') else '无',
            vol.get(s, 0), b.get('basis') or m.get('referencePrice'), b.get('lower'), b.get('upper'))
        if so == 'call' and ref:
            ip, iv = M.indicative(s, ref)
            line += '｜若现在撮合：%s' % ('%.2f，%s 股' % (ip, iv) if ip else '买卖价还没有交叉')
        quotes.append(line)
    d['行情'] = quotes
    dg = H['notes'].digest(person, [h['symbol'] for h in P.get('holdings') or []] + [o.get('symbol') for o in oo], day)
    if dg:
        d['我的笔记本'] = dg
    rd = (E.get('deliberation') or {}).get('recentDecisions') or []
    if rd:
        outs = []
        for x in rd[-3:]:
            if isinstance(x, dict):
                r = '%s %s' % (hm(x.get('observedAt') or 0), x.get('tool'))
                if str(x.get('tool', '')).startswith('personal.order'):
                    r += '｜%s %s' % (x.get('symbol') or '', ('被退回：' + H['reject'].get(str(x.get('reason')), str(x.get('reason')))) if x.get('accepted') is False else '%s，已成 %s' % (x.get('orderStatus') or x.get('reason'), x.get('filled')))
                outs.append(r)
        d['最近三次动作的结果'] = outs
    S = inp.get('social') or {}; G = inp.get('groups') or {}; MS = E.get('mediaSubscriptions') or {}
    pend = []
    if S.get('inbox'):
        pend.append('私信 %d 封' % len(S['inbox']))
    if (inp.get('interview') or {}).get('invites'):
        pend.append('采访邀请 %d 个' % len(inp['interview']['invites']))
    if inp.get('notices'):
        pend.append('通知 %d 条' % len(inp['notices']))
    if MS.get('deliveries'):
        pend.append('刊物来稿 %d 篇' % len(MS['deliveries']))
    if G.get('feed'):
        pend.append('广场帖子 %d 个' % len(G['feed']))
    if pend:
        d['消息（查 news 看内容）'] = '、'.join(pend)
    read = [x for x in P.get('readExperiences') or [] if isinstance(x, dict)]; seen = {(x.get('docId'), x.get('version')) for x in read}
    unread = [c for c in P.get('catalog') or [] if (c.get('docId'), c.get('version')) not in seen]
    d['资料'] = '读过 %d 份（查 doc 重看），还有 %d 份没读（查 catalog）' % (len(read), len(unread))
    if P.get('activeReadings'):
        d['正在读'] = P['activeReadings']
    if life.get('serviceOffer'):
        o = life['serviceOffer']; d['可选服务'] = {'offerId': o.get('id'), '内容': o.get('purpose'), '金额': o.get('amount')}
    names = [t['name'] for t in inp.get('tools') or []]
    d['此刻可用动作'] = [n for n in H['resident_tools'] if n in names]
    seen_now = {'cash': acc.get('cash') if acc else None, 'hold': {h['symbol']: h['quantity'] for h in P.get('holdings') or []}, 'last': {s: _px(m.get('lastPrice')) for s, m in mk.items()}, 'so': so,
                'inbox': len(S.get('inbox') or []), 'read': len(read)}
    return dumps(static) + '\n' + dumps(d), seen_now


# ---------------------------------------------------------------- 查询
def answer(person, inp, q):
    E = inp.get('engineering') or {}; P = inp.get('profile') or {}; now = int(inp['time']); day = now // DAY; M = H['market']; M.refresh(now)
    kind = str(q.get('look') or '').strip().lower(); sym = str(q.get('symbol') or '').strip().split()[0].upper() if q.get('symbol') else None
    mk = {m['symbol']: m for m in P.get('market') or []}
    acc = (P.get('accounts') or [None])[0]; mine = acc['accountId'] if acc else None
    if kind in ('depth', 'tape', 'kline') and sym not in mk:
        return '没有这只股票。代码只能是：' + '、'.join(mk)
    if kind == 'depth':
        bids, asks = M.book(sym); m = mk[sym]; ref = _px((m.get('priceBand') or {}).get('basis') or m.get('referencePrice'))
        out = {'股票': '%s %s' % (sym, H['cname'].get(sym, '')), '卖盘（从低到高）': ['卖%d %.2f × %d' % (i + 1, p, v) for i, (p, v) in enumerate(asks[:5])] or '无',
               '买盘（从高到低）': ['买%d %.2f × %d' % (i + 1, p, v) for i, (p, v) in enumerate(bids[:5])] or '无', '最新价': m.get('lastPrice') or '无成交', '参考价': ref}
        if H['session_open'](inp) == 'call' and ref:
            ip, iv = M.indicative(sym, ref); out['若现在撮合'] = '%.2f，成交 %d 股' % (ip, iv) if ip else '买卖价还没有交叉，撮合不出成交'
        return dumps(out)
    if kind == 'tape':
        ts = M.sym_trades(sym)[-20:]
        if not ts:
            return '%s 还没有成交过。' % sym
        rows = []
        for t in ts:
            ms = int(t['成交毫秒']); side = '主动买' if int(t['买方订单']) > int(t['卖方订单']) else '主动卖'
            who = '（我买）' if t['买方账户'] == mine else '（我卖）' if t['卖方账户'] == mine else ''
            rows.append('%s%s %s × %s %s%s' % ('' if ms // DAY == day else '第%d天 ' % (ms // DAY + 1), hm(ms), t['成交价'], t['股数'], '集合竞价' if ms % DAY == 34_200_000 and H.get('auction') else side, who))
        return dumps({'股票': sym, '最近成交（从早到晚）': rows})
    if kind == 'kline':
        period = str(q.get('period') or '1m').lower(); period = period if period in ('1m', '5m', 'day') else '1m'
        bars = M.bars(sym, period, day)
        if not bars:
            return '%s %s还没有成交，画不出 K 线。' % (sym, '' if period == 'day' else '今天')
        rows = []
        for k, b in list(bars.items())[-(30 if period != 'day' else 60):]:
            label = '第%d天' % (k + 1) if period == 'day' else hm(k * (60000 if period == '1m' else 300000))
            rows.append('%s 开%.2f 高%.2f 低%.2f 收%.2f 量%d' % (label, b[0], b[1], b[2], b[3], b[4]))
        return dumps({'股票': sym, '周期': {'1m': '一分钟', '5m': '五分钟', 'day': '日线'}[period], 'K线（只列有成交的）': rows})
    if kind == 'position':
        cost = {c['symbol']: _px(c.get('averageCost')) for c in (E.get('marketDecisionFacts') or {}).get('holdingCosts') or []}; rows = []; total = 0.0; vals = {}
        for h in P.get('holdings') or []:
            m = mk.get(h['symbol']) or {}; last = _px(m.get('lastPrice')) or _px((m.get('priceBand') or {}).get('basis')) or 0; vals[h['symbol']] = last * h['quantity']; total += vals[h['symbol']]
        cash = float(acc.get('cash') or 0) if acc else 0.0
        for h in P.get('holdings') or []:
            s = h['symbol']; c = cost.get(s); last = vals[s] / h['quantity'] if h['quantity'] else 0
            rows.append('%s %s｜%s 股（可卖 %s）｜成本 %s｜现价 %.2f｜市值 %.0f，占总资产 %.0f%%｜%s' % (s, H['cname'].get(s, ''), h['quantity'], h['available'], '%.2f' % c if c else '—', last, vals[s], vals[s] / (total + cash) * 100 if total + cash else 0,
                        '浮盈亏 %+.1f%%（%+.0f 元）' % ((last - c) / c * 100, (last - c) * h['quantity']) if c and last else '—'))
        today = [t for t in M.trades if int(t['成交毫秒']) // DAY == day and mine and mine in (t['买方账户'], t['卖方账户'])]
        return dumps({'账户': {'现金': acc.get('cash'), '被买单冻结': acc.get('frozenCash'), '可用现金': acc.get('availableCash')} if acc else '还没有证券账户', '股票市值合计': round(total, 2), '持仓': rows, '我的挂单': (E.get('personalMarket') or {}).get('openOrders') or [],
                      '我今天的成交': ['%s %s %s %s × %s' % (hm(t['成交毫秒']), t['标的'], '买' if t['买方账户'] == mine else '卖', t['成交价'], t['股数']) for t in today] or '无',
                      '卖款何时能转出': (E.get('marketDecisionFacts') or {}).get('personalSaleSettlement')})
    if kind == 'mytrades':
        if not mine:
            return '你还没有证券账户。'
        od = [o for o in M.orders if o['账户'] == mine][-30:]; tr = [t for t in M.trades if mine in (t['买方账户'], t['卖方账户'])][-30:]
        if is_town(inp):
            allt = [t for t in M.trades if mine in (t['买方账户'], t['卖方账户'])]
            fee = sum(round(float(t['成交价']) * int(t['股数']) * COMMISSION, 2) + (round(float(t['成交价']) * int(t['股数']) * STAMP, 2) if t['卖方账户'] == mine else 0) for t in allt)
            return dumps({'我的委托（从早到晚）': ['第%d天 %s %s %s %s 股 @%s｜已成 %s｜%s' % (int(o['受理毫秒']) // DAY + 1, hm(o['受理毫秒']), o['标的'], '买' if o['方向'] == 'BUY' else '卖', o['数量'], o['限价'] or '市价', o['已成交'], o['状态']) for o in od] or '无',
                          '我的成交': ['第%d天 %s %s %s %s × %s' % (int(t['成交毫秒']) // DAY + 1, hm(t['成交毫秒']), t['标的'], '买' if t['买方账户'] == mine else '卖', t['成交价'], t['股数']) for t in tr] or '无',
                          '我累计付的佣金和印花税': '%.2f 元（%d 笔成交）' % (fee, len(allt))})
        return dumps({'我的委托（从早到晚）': ['第%d天 %s %s %s %s 股 @%s｜已成 %s｜%s' % (int(o['受理毫秒']) // DAY + 1, hm(o['受理毫秒']), o['标的'], '买' if o['方向'] == 'BUY' else '卖', o['数量'], o['限价'] or '市价', o['已成交'], o['状态']) for o in od] or '无',
                      '我的成交': ['第%d天 %s %s %s %s × %s' % (int(t['成交毫秒']) // DAY + 1, hm(t['成交毫秒']), t['标的'], '买' if t['买方账户'] == mine else '卖', t['成交价'], t['股数']) for t in tr] or '无'})
    if kind == 'notes':
        kw = str(q.get('q') or '').strip()
        if kw:
            hit = H['notes'].search(person, kw); return dumps({'写过的笔记里带“%s”的（最多 5 条，含已经被挤掉的）' % kw: hit or '没有'})
        return dumps(H['notes'].full(person))
    read = [x for x in P.get('readExperiences') or [] if isinstance(x, dict)]
    if kind == 'doc':
        did = str(q.get('docId') or '')
        x = next((r for r in read if r.get('docId') == did), None) or next((r for r in read if did and did in str(r.get('title'))), None)
        if not x:
            return '你没读过这份资料（读过的有：%s）。没读过的要用动作 role.reading.start 去读。' % ('、'.join(str(r.get('docId')) for r in read[-12:]) or '无')
        return dumps({'docId': x.get('docId'), 'version': x.get('version'), '标题': nice_title(x.get('title')), '正文': (x.get('body') or '')[:3000]})
    if kind == 'catalog':
        seen = {(x.get('docId'), x.get('version')) for x in read}; kw = str(q.get('q') or '').strip()
        return dumps({'还没读的': [{'docId': c['docId'], 'version': c['version'], '标题': nice_title(c.get('title')), '约几分钟': round((c.get('readDurationMillis') or 0) / 60000, 1)} for c in (P.get('catalog') or []) if (c.get('docId'), c.get('version')) not in seen and (not kw or kw in str(c.get('title')) or kw in str(c.get('docId')))][:20],
                      '读过的': [{'docId': x.get('docId'), '标题': nice_title(x.get('title'))} for x in read[-15:]]})
    if kind == 'news':
        S = inp.get('social') or {}; G = inp.get('groups') or {}; MS = E.get('mediaSubscriptions') or {}
        return dumps({'私信': (S.get('inbox') or [])[-5:], '联系人': (S.get('contacts') or [])[:8], '通知': (inp.get('notices') or [])[-5:], '采访邀请': (inp.get('interview') or {}).get('invites') or [],
                      '广场': [{'docId': x.get('docId'), 'version': x.get('version'), '标题': nice_title(x.get('title')), '发帖人': x.get('publisher') or x.get('publisherName')} for x in (G.get('feed') or [])[:10]],
                      '刊物来稿': (MS.get('deliveries') or [])[-5:], '已订阅': [o['organization'] for o in MS.get('offers') or [] if o.get('subscribed')], '可订阅': [o['organization'] for o in MS.get('offers') or [] if not o.get('subscribed')],
                      '说明': '广场帖子和来稿要读正文，用动作 role.reading.start（docId、version 见上）。'})
    if kind == 'rules':
        t = str(q.get('topic') or '').strip()
        return rules(t) or ('可以查的规则：' + '、'.join(RULES) + '。')
    return '没有“%s”这一项。可以查：depth、tape、kline、position、mytrades、notes、doc、catalog、news、rules。' % kind


# ---------------------------------------------------------------- 循环
def parse(text):
    t = text or ''
    if '</think>' in t:
        t = t.split('</think>')[-1]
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


_CO = {'aged-company': '岚醴酒业', 'digital-company': '云岫数智', 'eng-a': '栖构工程', 'hydro': '清峦水电', 'mfg-struct': '衡储能源', 'mfg-tech': '澄曜光联',
       'mfg-versa': '砺晶新材', 'north': '澜衡银行', 'pharma': '循证医药', 'resources': '朔川资源'}


def nice_title(t):
    """期末报告在项目里的标题带的是内部代号（“周期披露 mfg-versa 第1期”），居民认不出是哪家：换成公司名。"""
    import re
    m = re.match(r'^周期(?:披露|财报) (\S+) 第(\d+)期', str(t or ''))
    if not m:
        return t
    co = dict(_CO, **({'mfg-versa': '循证医药'} if os.environ.get('TOWN_LOOP') == '1' else {}))
    return '%s 第 %s 期经营报告（公司对外发布的期末报告）' % (co.get(m.group(1), m.group(1)), m.group(2))


def precheck(inp, obj):
    """委托交出去之前先核一遍，返回提示语；没问题返回 None。只核对这个人自己看得到的数字。"""
    town = is_town(inp)
    if obj.get('tool') == 'personal.order.cancel' and town and H['session_open'](inp) == 'call' and int(inp['time']) % DAY >= 565 * 60000:
        return '集合竞价 09:25 到 09:30 之间不能撤单，这张撤单会被退回。等 09:30 撮合以后再撤。'
    if obj.get('tool') not in ('personal.order.limit', 'personal.order.market'):
        return None
    if isinstance(obj.get('args'), list):
        return '一次只能交一张委托：args 要写成一个对象 {…}，不能是好几张委托的列表。想买卖两边都挂，先交一张，下次叫你时再交另一张。'
    a = obj.get('args') if isinstance(obj.get('args'), dict) else {}; P = inp.get('profile') or {}
    sym = str(a.get('symbol') or '').strip().split()[0].upper() if a.get('symbol') else ''; side = str(a.get('side') or '').upper()
    mk = {m['symbol']: m for m in P.get('market') or []}; acc = (P.get('accounts') or [None])[0]
    if not acc:
        return '你还没有证券账户，先用 personal.account.open 开户。'
    if sym not in mk:
        return '没有“%s”这只股票，代码只能是：%s。' % (a.get('symbol'), '、'.join(mk))
    if side not in ('BUY', 'SELL'):
        return 'side 只能是 BUY 或 SELL。'
    try:
        qty = int(float(a.get('quantity')))
    except (TypeError, ValueError):
        return 'quantity 要填股数（整数）。'
    if qty <= 0 or (side == 'BUY' and qty % LOT):
        return '买入的数量要是 %d 股的整数倍。' % LOT if LOT > 1 else '数量要是正整数。'
    band = mk[sym].get('priceBand') or {}; lo, hi = _px(band.get('lower')), _px(band.get('upper')); px = None
    if obj['tool'] == 'personal.order.limit':
        try:
            px = float(a.get('limitPrice'))
        except (TypeError, ValueError):
            return '限价单要填 limitPrice（两位小数的字符串）。'
        if lo and hi and not (lo - 1e-9 <= px <= hi + 1e-9):
            return '%s 今天的涨跌停范围是 %.2f–%.2f，%.2f 出界了。' % (sym, lo, hi, px)
    elif H['session_open'](inp) == 'call':
        return '集合竞价阶段只能挂限价单，不能用市价单。'
    if side == 'BUY':
        ref = px or _px(mk[sym].get('bestAsk')) or hi
        if obj['tool'] == 'personal.order.market' and not mk[sym].get('bestAsk'):
            return '%s 此刻一张卖单都没有，市价买单没有对手，会被退回。想买只能挂限价单。' % sym
        avail = float(acc.get('availableCash') or 0); need = ref * qty * (1 + COMMISSION) if ref and town else (ref or 0) * qty
        if ref and need > avail + 1e-6:
            return '可用现金不够：这张买单%s要 %.2f 元，你的可用现金是 %.2f 元（现金 %s，其中 %s 被挂着的买单占着）。最多还能买 %d 股；也可以先撤掉别的买单。' % ('连佣金' if town else '', need, avail, acc.get('cash'), acc.get('frozenCash'), int(avail / (ref * (1 + COMMISSION if town else 1)) // 100 * 100))
    else:
        h = next((x for x in P.get('holdings') or [] if x['symbol'] == sym), None); can = h['available'] if h else 0
        if qty > can:
            return '可卖的 %s 只有 %d 股（%s），卖不了 %d 股。' % (sym, can, '持有 %d 股，其余被挂着的卖单占着或今天还不能卖' % h['quantity'] if h else '你没有这只股票', qty)
    return None


LOOK_NAMES = {'depth', 'tape', 'kline', 'position', 'mytrades', 'notes', 'doc', 'catalog', 'news', 'rules'}


def as_look(obj):
    """把写错位置的查询认出来：{"tool":"catalog"}、{"tool":"role.library.search"}（翻目录不必动用世界里的动作）。"""
    if isinstance(obj.get('look'), str):
        return obj
    t = obj.get('tool'); a = obj.get('args') if isinstance(obj.get('args'), dict) else {}
    if t in LOOK_NAMES:
        return dict(a, look=t)
    if t == 'role.library.search':
        return {'look': 'rules', 'topic': a.get('topic')} if a.get('topic') else {'look': 'catalog', 'q': a.get('query') or a.get('q') or ''}
    return None


def run(person, name, inp, model, call, investor, facts, max_looks=3, budget=38.0, last_seen=None):
    """返回 (最终回答原文, 用量, 花费, 记录)。call(system, messages) → (text, usage, cost)。"""
    t0 = time.time(); auction = 'callAuction' in ((inp.get('engineering') or {}).get('exchangeSessions') or {}); H['auction'] = auction
    H['town'] = is_town(inp)
    system = system_prompt(investor, auction, facts, max_looks, H['town']); first, seen_now = brief(person, name, inp, last_seen)
    allowed = [n for n in H['resident_tools'] if n in {t['name'] for t in inp.get('tools') or []} and n != 'role.library.search']
    msgs = [{'role': 'user', 'content': first + '\n\n以上是你此刻看到的。先查还是直接决定，由你定；只输出一个 JSON 对象。'}]
    usage = {'in': 0, 'hit': 0, 'out': 0}; cost = 0.0; looks = []; text = ''; final = None; done = 0; checks = 0
    for step in range(max_looks + 5):
        text, u, c = call(system, msgs)
        for k in usage:
            usage[k] += u.get(k, 0)
        cost += c; obj = parse(text)
        if obj is None:
            msgs += [{'role': 'assistant', 'content': (text or '')[:400]}, {'role': 'user', 'content': '看不懂这个回答。只输出一个 JSON 对象：要么 {"look":…}，要么 {"tool":…,"decision":{…}}。'}]; continue
        lk = as_look(obj)
        if lk is None:
            if obj.get('tool') in allowed:
                warn = precheck(inp, obj) if checks < 2 else None
                if warn:                                    # 交易软件当场提示，让他自己改；最多提示两次
                    checks += 1; looks.append({'q': {'look': '下单前检查', 'symbol': (obj.get('args') if isinstance(obj.get('args'), dict) else {}).get('symbol')}, 'a': warn})
                    msgs += [{'role': 'assistant', 'content': dumps(obj)}, {'role': 'user', 'content': '这张单还没有交出去——' + warn + ' 请重新给出你的决定。'}]; continue
                final = obj; break
            msgs += [{'role': 'assistant', 'content': dumps(obj)}, {'role': 'user', 'content': '此刻没有“%s”这个动作。可用动作只有：%s。查东西请用 {"look":…}。' % (obj.get('tool'), '、'.join(allowed))}]; continue
        if done >= max_looks or time.time() - t0 > budget:
            msgs += [{'role': 'assistant', 'content': dumps(obj)}, {'role': 'user', 'content': '这次不能再查了。现在给出你的决定：{"tool":…,"decision":{…}}。'}]; continue
        a = answer(person, inp, lk); looks.append({'q': lk, 'a': a}); done += 1
        msgs += [{'role': 'assistant', 'content': dumps(obj)}, {'role': 'user', 'content': a + '\n\n' + ('还可以再查 %d 次，或者直接给出决定。' % (max_looks - done) if done < max_looks else '查询次数用完了，现在给出你的决定：{"tool":…,"decision":{…}}。')}]
    fallback = final is None
    if fallback:                      # 始终没有给出可用的决定：按等待处理，并在记录里标明这不是他自己的决定
        final = {'tool': 'role.wait', 'decision': {'basis': '【没有给出可用的决定，按等待处理】', 'reviewAfterMillis': 180000 if investor else 1800000}}; text = dumps(final)
    note = final.get('note') if final.get('note') not in (None, '', [], {}) else None
    return (text if fallback else dumps(final)), usage, cost, {'system': system, 'brief': first, 'looks': looks, 'note': note, 'seen': seen_now, 'seconds': round(time.time() - t0, 2), 'fallback': fallback, 'raw': text}


def remember(person, now, note, tool, args):
    about = tool if not args else '%s %s' % (tool, dumps({k: v for k, v in args.items() if k in ('symbol', 'side', 'limitPrice', 'quantity', 'docId')}))
    for x in (note if isinstance(note, list) else [note])[:2]:
        if isinstance(x, str):
            H['notes'].add(person, now, '流水', x, about=about)
        elif isinstance(x, dict):
            sym = x.get('股票') or x.get('symbol'); sym = str(sym).strip().split()[0].upper() if sym else None
            H['notes'].add(person, now, x.get('栏') or x.get('kind') or ('看法' if sym else '流水'), x.get('话') or x.get('text') or x.get('note') or '', sym, about)
