#!/usr/bin/env python3
"""模型转接台（第二版）。

项目的原生决策管线照常冻结输入、记账、审计；它以为自己在调用 DeepSeek，实际请求先到这里。转接台做四件事：

1. 注意力规则（不调用模型）：一个人上次选择了“等到某个时刻再看”，现在还没到那个时刻，而且这段时间
   没有任何与他本人相关的新事（来信、通知、成交、现金或持仓变化、读完资料、订阅的刊物发稿、他自己设的到价提醒……），
   就直接替他回一句“继续等”，剩余时间不变。这只是把他自己上次的决定延续下去，日志里标记 auto=true。
2. 压缩提示词：居民用一份精简的规则说明和整理过的现状（约几千字）；专业岗位（基金、媒体、董事）信息不删，
   只把首次看到的完整输入作为固定“基准”放在前面（可以吃到各家的缓存折扣），后面只给变化的部分。
3. 按人路由：每个人整次运行固定用分配表里的那个模型；云端并行，宿主机本地模型一次一个。
4. 把回答整理成项目要求的原生格式（只修格式，不改决定），并记下每次调用：谁、哪个模型、看到了什么、原话、用量、花费。

各家花费到上限就不再转发（返回 429），由运行脚本停下来报告；不会中途给人换模型。

用法：python3 gateway.py --port 18200 --assign config/model-assignment.json --roster config/roster-v3.json --dir 运行目录
      [--force 模型代号] [--max-calls N]
项目启动时加：-Dworld.model.endpoint=http://127.0.0.1:18200/chat/completions
"""
import argparse
import copy
import hashlib
import json
import os
import re
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

CFG = (os.environ.get('SANDBOX_KEY_DIR') or os.path.expanduser('~/.market-sandbox/keys')) + '/'
DAY = 86_400_000
WEEK = ['周一', '周二', '周三', '周四', '周五', '周六', '周日']
# 价格：元 / 百万词元（输入未命中缓存、命中缓存、输出）
PROVIDERS = {
    'deepseek-flash': dict(provider='DeepSeek', url='https://api.deepseek.com/chat/completions', key='deepseek_api_key', extra={'thinking': {'type': 'disabled'}}, price=(2, 0.04, 8)),
    'deepseek-v4-pro': dict(provider='DeepSeek', url='https://api.deepseek.com/chat/completions', key='deepseek_api_key', extra={'thinking': {'type': 'disabled'}}, price=(9, 0.30, 27)),
    'mimo-v2.6-flash': dict(provider='MiMo', url='https://api.xiaomimimo.com/v1/chat/completions', key='mimo_api_key', extra={'thinking': {'type': 'disabled'}}, price=(1, 0.02, 2)),
    'mimo-v2.6-pro': dict(provider='MiMo', url='https://api.xiaomimimo.com/v1/chat/completions', key='mimo_api_key', extra={'thinking': {'type': 'disabled'}}, price=(3, 0.025, 6)),
    'glm-4.5-air': dict(provider='智谱', url='https://open.bigmodel.cn/api/paas/v4/chat/completions', key='glm_api_key', extra={'thinking': {'type': 'disabled'}}, price=(0.8, 0.16, 6)),
    'glm-5.3-flash': dict(provider='智谱', url='https://open.bigmodel.cn/api/paas/v4/chat/completions', key='glm_api_key', extra={'reasoning_effort': 'low'}, price=(0.8, 0.23, 2.8)),
    'kimi-k2.6': dict(provider='Kimi', url='https://api.moonshot.cn/v1/chat/completions', key='kimi_api_key', extra={'thinking': {'type': 'disabled'}, 'temperature': 0.6}, price=(6.9, 1.2, 29)),
}
# OpenAI 的小模型：走系统快线代理，密钥在 ~/.config/openai/api_key；价格按官网美元价 ×7.2 折成元，是估算。
_OPENAI = dict(provider='OpenAI', url='https://api.openai.com/v1/chat/completions', key=(os.environ.get('SANDBOX_KEY_DIR') or os.path.expanduser('~/.market-sandbox/keys')) + '/openai_api_key', openai=True)
PROVIDERS.update({
    'gpt-5-nano': dict(_OPENAI, extra={'reasoning_effort': 'minimal'}, price=(0.36, 0.036, 2.88)),
    'gpt-5.4-nano': dict(_OPENAI, extra={'reasoning_effort': 'none'}, price=(1.44, 0.144, 9.0)),
    'gpt-5-mini': dict(_OPENAI, extra={'reasoning_effort': 'minimal'}, price=(1.8, 0.18, 14.4)),
})
# Mac Studio 上的本地千问 4（Qwen4-35B-A3B）：OpenAI 兼容接口，不用密钥、不走代理、不花钱。关掉思考（不关的话思考会把字数额度用光）。
# 它一次只算一个请求，所以用信号量排队，等待时间放宽到 50 秒。
PROVIDERS['qwen4-35b-a3b'] = dict(provider='千问4', url=os.environ.get('Q4_URL') or 'http://127.0.0.1:18684/v1/chat/completions', key='', nokey=True,
                                  extra={'chat_template_kwargs': {'enable_thinking': False}}, price=(0, 0, 0))
_Q4_GATE = threading.Semaphore(int(os.environ.get('Q4_PAR') or 2)); _Q4_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))
LOCAL = {'qwen25-3b', 'qwen25-7b', 'qwen35-9b', 'phi4-mini', 'ministral-8b'}
CAPS = {'DeepSeek': 80.0, 'Kimi': 50.0, 'MiMo': 40.0, '智谱': 40.0, 'OpenAI': 150.0}     # 各家累计花费上限（元），约为余额的八成
CAPS.update(json.loads(os.environ.get('GW_CAPS') or '{}'))                               # 运行时可改上限，例如 GW_CAPS='{"DeepSeek":108.8}'
ROOT = os.environ.get('SANDBOX_ROOT') or os.path.dirname(os.path.dirname(os.path.abspath(__file__)))   # 仓库根目录
SPEND_FILE = os.path.join(ROOT, 'config', 'spend.json')

COMPANIES = [('AGED', '岚醴酒业', '需要熟成的酒类产品'), ('BNK1', '澜衡银行', '存款、结算与有限授信'), ('CUFE-A', '栖构工程', '建筑装饰与工程交付'),
             ('DIGITAL', '云岫数智', '营销与产业数字化服务'), ('HY1', '清峦水电', '水库调度与水力发电'), ('MS1', '衡储能源', '动力与储能电池模组'),
             ('MT1', '澄曜光联', '数据通信光互联组件'), ('MV1', '砺晶新材', '超硬材料与新用途产品'), ('PH1', '循证医药', '创新药物研发'), ('RESOURCE', '朔川资源', '资源开采与一体化发电')]
import townloop_names as _TL
if _TL.LOOP:                                              # 镇内循环开局：行情里只有八只股票，两家公司换了名字和生意
    COMPANIES = _TL.COMPANIES
CNAME = {s: n for s, n, _ in COMPANIES}

RESIDENT_TOOLS = ['role.wait', 'role.reading.start', 'role.library.search', 'personal.order.limit', 'personal.order.market', 'personal.order.cancel',
                  'personal.account.open', 'household.pay', 'platform.post', 'social.send', 'media.subscription.join', 'interview.respond']

RESIDENT_SYSTEM = """你是一座虚构小镇里的一位居民，不是专业交易员。下面的 JSON 是你此刻能看到的全部情况。请完全站在这个人的处境、性格和利益上，决定现在做哪一件事。

【小镇】镇上有十家上市公司，居民可以在交易所买卖它们的股票：""" + '；'.join('%s %s（%s）' % c for c in COMPANIES) + """。镇上还有银行、一家基金公司、八个编辑部（会发稿）和一个公开的广场（谁都能发帖）。

【时间】time 是开局起的毫秒数，一天 86,400,000 毫秒，开局那天是周一。交易所工作日 09:30–11:30、13:00–15:00 开市，收盘时没成交的挂单自动撤销。每周发一次工资、扣一次生活账单；账单到期时现金不够会欠费。

【每次只做一件事】从“此刻可用动作”里选一个。做完、或到了你约定的时间、或出了和你有关的新事，会再来问你。
- role.wait：等待。大多数时候这是合理的：你有工作和生活，不会整天盯盘。
- role.reading.start：读一份资料，args {"docId":…,"version":…}，取自“可读资料”。读要花时间（见每份的分钟数），读完才算知道内容。想连着读几份，可以在 JSON 顶层再加 "alsoRead":[{"docId":…,"version":…}]（最多 4 份），会按顺序替你一份份读完，全部读完再来问你。
- role.library.search：翻资料目录，args {"query":"关键词，可留空"}。
- personal.order.limit：挂限价单，args {"accountId":…,"symbol":…,"side":"BUY 或 SELL","limitPrice":"9.85","quantity":100}。价格两位小数、须在涨跌停范围内；买入须是 100 股的整数倍且有足够可用现金，卖出要有可卖持仓。对手价合适立即成交，否则挂在簿上直到成交、你撤单或收盘。卖股票的钱可以马上再买股票，但要到下一个工作日才能拿去付账单。买卖没有手续费。
- personal.order.market：市价单，args 同上但不填 limitPrice；按对手价成交，没成交的部分立即撤销。
- personal.order.cancel：撤掉自己的一张挂单，args {"accountId":…,"orderRef":…}，取自“我的挂单”。
- personal.account.open：开证券账户（没有账户的人先开户才能买卖），args {}。
- household.pay：办一项家庭服务，args {"offerId":…}，见“你”里的可选服务。
- platform.post：在广场发帖，args {"title":…,"body":…}，写一帖要一分钟。
- social.send：给某人发私信，args {"toPartyId":…,"channel":…,"title":…,"body":…}，只能发给“联系人”里的人。
- media.subscription.join：订阅一份刊物，args {"target":"刊物的 organization"}。订阅以后它发稿会通知你。
- interview.respond：答复记者的采访邀请（有邀请时才可用，参数见“其它动作说明”）。

【做完以后】挂单、撤单、开户、付款、发帖、发私信这些事做完以后，不会马上再来问你：要到你约定的时间，或者出了和你有关的新事（单子成交、来了私信、订阅的刊物发稿、到了你设的价位、发工资或扣账单）才会再问。所以一次把事情想清楚，不要指望几秒钟后改主意。资料读完会马上来问你下一步。

【约定下次什么时候再看】写在 decision 里：
- reviewAfterMillis（必填，毫秒）：多久以后再来问你。按你的生活节奏定：没有要紧事，就等到午休、收工或明天（几小时到一天）；手里有挂单，或在等一件具体的事，可以短一些（十几分钟到一小时）。不要习惯性地写一分钟。
- marketWatch（只在等待时可选）：到价提醒，{"symbol":"代码","untilMillis":截止时刻,"bidAtLeast":"9.90","askAtMost":"9.60"}。untilMillis 是绝对毫秒数，要晚于现在、不晚于你的复查时刻；两个门槛可以只填一个。想买、等便宜，就设 askAtMost（卖一价不高于它就叫你）；想卖、等高价，就设 bidAtLeast（买一价不低于它就叫你）。
- publicPostWake（只在等待时可选）："IMMEDIATE" 表示广场一有陌生人的新帖就叫你，"ON_REVIEW" 表示留到复查时一起看。不填按 ON_REVIEW。
- marketSessionWake（只在等待时可选）："IMMEDIATE" 表示开盘、午休、复盘、收盘时都叫你，"ON_REVIEW" 表示不用。不填按 ON_REVIEW。
私信、你订阅的刊物发稿、你的单子成交、工资和账单，这些随时会叫你，不用设置。

【只输出一个 JSON 对象，不要别的文字】
等待：{"tool":"role.wait","decision":{"objective":"目标 id","basis":"一两句话的理由","reviewAfterMillis":10800000}}
其它：{"tool":"动作名","args":{…},"decision":{"objective":"目标 id","basis":"一两句话的理由","reviewAfterMillis":3600000}}
objective 必须原样取“目标”里的一个 id。basis 用你自己的口吻，不超过 200 字。"""

def _swap(text, pairs):
    for a, b in pairs:
        assert text.count(a) == 1, a[:30]
        text = text.replace(a, b)
    return text


INVESTOR_SYSTEM = _swap(RESIDENT_SYSTEM, [
    ('你是一座虚构小镇里的一位居民，不是专业交易员。',
     '你是一座虚构小镇里的一位全职个人投资者：不另有工作，靠买卖镇上十家公司的股票过日子，开市时段都坐在屏幕前。用的是自己家的钱，赚了亏了都是自己的。'),
    ('- role.wait：等待。大多数时候这是合理的：你有工作和生活，不会整天盯盘。',
     '- role.wait：等待。你等的是一个价位、一笔成交或一条消息；眼下没有值得做的交易时，过几分钟再看是正常的。'),
    ('\n\n【做完以后】',
     '\n\n【你的交易】“你”里写了你的投资风格和平时的做法，还写了你开局时对几只股票的初步印象（那只是你个人的看法，别人的看法和你不一样）。每一笔都由你此刻自己判断：做哪只、什么价、多少股，或者不做。同一时刻可以有多张挂单，也可以先撤再挂来改价。行情里某一边写“无”，表示那一边此刻没有挂单；这时参考价（今天涨跌停的基准价）是全镇人都看得到的公共价格参照。限价单挂出去没有成交就不花钱，随时可以撤。心里的价位怎么用由你定，它和盘口的关系是这样的：某只股票的卖一价低于你心里的价位，按卖一买进就是按你认为便宜的价钱买到；买一价高于你心里的价位、而你手里有这只股票，按买一卖出就是按你认为偏贵的价钱卖掉。挂一个更好的价等别人来成交可以多赚几分钱，但可能一直等不到。\n\n【做完以后】'),
    ('按你的生活节奏定：没有要紧事，就等到午休、收工或明天（几小时到一天）；手里有挂单，或在等一件具体的事，可以短一些（十几分钟到一小时）。不要习惯性地写一分钟。',
     '你是全职看盘的人：开市时段通常 2 到 10 分钟（120000–600000）后再看，手里有挂单或在等价位时取短的；休市以后可以直接等到下一次开市。'),
    ('不填按 ON_REVIEW。\n私信、', '你是全职投资者，不填按 IMMEDIATE。\n私信、'),
])

_CALL_RULE = '交易所工作日 09:15–09:30 是集合竞价：这段时间可以挂限价单（不能用市价单），单子进簿但不成交，可以撤；09:30 按能成交数量最多的同一个价格一次撮合，所有成交都是这一个价，没成交的留在簿上。之后 09:30–11:30、13:00–15:00 连续交易，收盘时没成交的挂单自动撤销。'
RESIDENT_SYSTEM_A = _swap(RESIDENT_SYSTEM, [('交易所工作日 09:30–11:30、13:00–15:00 开市，收盘时没成交的挂单自动撤销。', _CALL_RULE)])
INVESTOR_SYSTEM_A = _swap(INVESTOR_SYSTEM, [
    ('交易所工作日 09:30–11:30、13:00–15:00 开市，收盘时没成交的挂单自动撤销。', _CALL_RULE),
    ('\n\n【做完以后】', '集合竞价是定开盘价的时候：买单的限价是你最多肯出的价，卖单的限价是你最少肯收的价，成交时大家都按同一个开盘价，不会因为报得高就多付、报得低就少收。这个阶段盘口上看到的是别人已经报出的买卖价，还没有成交价。\n\n【做完以后】'),
    ('休市以后可以直接等到下一次开市。', '休市以后可以直接等到下一个交易日 09:15 集合竞价开始。'),
])

_TOWN = '镇上还有银行、一家基金公司、八个编辑部（会发稿）和一个公开的广场（谁都能发帖）。'
WORLD_FACTS = ('\n\n【这个镇是怎么运转的】十家公司各有一个董事会，董事也是镇上的人：董事会开会任命经理、批预算，经理上任以后公司才开工、才有收入，经营情况会出公告和报告。'
               '八个编辑部的记者和编辑会采访、发稿。基金公司有研究员、投资经理、风控、交易员四个人，手里有一笔钱和每家公司的股票。银行管存款和结算。'
               '这些人都和你一样，是各自拿主意的镇上人，没有谁在背后安排。'
               '\n\n【这个市场有多大】全镇一共一百户人家，在交易所买卖股票的基本就是这一百户里的人，外加那家基金；每家公司发行十万股。其中十几位是全职炒股的，其余的人各有工作，只在空闲时看一眼行情。'
               '镇上没有专门替大家报价的机构，也没有镇外的资金进来：一只股票的买卖盘，就是这些人此刻亲手挂出来的单子。没人挂单就没有报价，没人肯按对手的价成交就没有成交价；'
               '你看到的每一张挂单、每一笔成交，背后都是镇上某一位邻居。')
USE_FACTS = False
MEDIA_LOOP = False


def with_facts(system):
    return system.replace(_TOWN, _TOWN + WORLD_FACTS) if USE_FACTS else system


PRO_GUIDE = """
【补充说明】你的岗位输入分两段：先是“基准观察”（你第一次看到的完整情况），然后是“最新变化”（其中各项是对应部分的最新完整内容，替换基准里的同名部分；time 以最新变化为准）。
engineering.planning.actions 里各动作的 earliestCompletionMillis 不再逐次重复：它等于最新的 nowMillis 加 1000 毫秒思考时间再加该动作的 actionMillis。
关于等待：reviewAfterMillis 请按岗位的实际节奏来定，没有待办时可以是几十分钟到几小时，不要习惯性地写 60000（一分钟）。等待时不填 publicPostWake 就按 ON_REVIEW 处理（广场上陌生人的新帖留到复查时再看）；需要即时提醒请明确写 IMMEDIATE。"""

REJECT_TEXT = {
    'NO_LIQUIDITY': '市价买单被退回：这只股票此刻一张卖单都没有，市价单没有对手可以成交。想买只能挂限价单等别人来卖。',
    'INSUFFICIENT_CASH': '委托被退回：可用现金不够（其它挂着的买单也占着现金）。',
    'INSUFFICIENT_SHARES': '委托被退回：可卖的股数不够（已经挂着卖单的部分不能再卖）。',
    'SESSION_CLOSED': '委托被退回：交易所当时没有开市。',
    'SECURITY_HALTED': '委托被退回：这只股票当时停牌。',
    'CALL_AUCTION_LIMIT_ONLY': '委托被退回：集合竞价阶段只能挂限价单，不能用市价单。',
    'PRICE_OUT_OF_LIMIT': '委托被退回：报价超出了今天的涨跌停范围。',
    'SELF_TRADE_PREVENTED': '委托被撤销：对手盘最前面是你自己的挂单，不能和自己成交。',
    'CALL_AUCTION_CANCEL_CLOSED': '撤单被退回：集合竞价 09:25 到 09:30 之间不能撤单。',
    'MARKET_NOT_OPENED': '委托被退回：交易所还没有第一次开市。',
    'FUND_STAFF_PERSONAL_TRADING_BANNED': '委托被退回：你是基金从业人员，个人账户只能卖出原有持股，不能买入；要买只能通过基金账户（研究 → 投资经理定目标 → 风控审核 → 确认 → 交易员下单）。',
    'MAIN_BOARD_LOT_SIZE': '委托被退回：买入要是 100 股的整数倍；卖出可以是整手，或者把零头一次卖完。',
}
TOWN_FACTS = ('镇上每个人只做一份工作：董事、经理、记者编辑、基金的人都是专职的，另有三十位居民在这十家公司里当普通员工，其余的人做和这些公司无关的工作。'
              '每家公司的五位董事和经理人选各持有本公司 1% 的股票，基金在每家公司持有 4%，创始股东持有 40%，余下的一半在居民手里。')

lock = threading.Lock()
local_lock = threading.Lock()
DEADLINE = float(os.environ.get('GW_DEADLINE') or 50)        # 秒：世界最多等 60 秒，留出余量
Q4_TIMEOUT = float(os.environ.get('Q4_TIMEOUT') or 300)
LATE_SIM_MILLIS = 20 * 60_000                              # 迟到的回答在 20 个世界分钟内、相关的事没变时才用
LATE = {}; PENDING = set()
MEDIA_FALLBACK = 'gpt-5-nano'                               # 媒体的模型花到上限时退回这个
MEDIA_IDLE_WAIT = 3 * 3600_000
MEDIA_SOFT_MILLIS = 30 * 60_000                            # 媒体：新公开材料最多每半个世界小时真想一次


def busy_wait(inp, basis):
    """模型还没想完时替本人回的短等待：一个世界分钟后再叫他。"""
    objs = ((inp.get('engineering') or {}).get('deliberation') or {}).get('objectives') or [{}]
    oid = next((o.get('id') for o in objs if str(o.get('id', '')).startswith(('appointment:', 'manager:', 'household:'))), objs[0].get('id'))
    return {'tool': 'role.wait', 'decision': {'objective': oid, 'basis': basis[:590], 'reviewAfterMillis': 60_000, 'publicPostWake': 'ON_REVIEW', 'marketSessionWake': 'ON_REVIEW'}}
PEOPLE = {}                 # person → {'last': {...}, 'base': str, 'baseObj': dict}
STATE = {'calls': 0, 'auto': 0, 'model': 0, 'cost': {}, 'run_cost': {}}
DUMPED = {}


def clock(t):
    d, r = divmod(int(t), DAY)
    return '第%d天 %s %02d:%02d:%02d' % (d + 1, WEEK[d % 7], r // 3600000, r % 3600000 // 60000, r % 60000 // 1000)


def dumps(o):
    return json.dumps(o, ensure_ascii=False, separators=(',', ':'))


VOLATILE_KEYS = {'nowMillis', 'asOfMillis', 'referenceAgeMillis', 'earliestCompletionMillis', 'windowFromMillis', 'anchorMillis'}


def scrub(o):
    if isinstance(o, dict):
        return {k: scrub(v) for k, v in o.items() if k not in VOLATILE_KEYS and not k.endswith('AgeMillis')}
    if isinstance(o, list):
        return [scrub(v) for v in o]
    return o


METER_KEYS = {'turbineCubicMetres', 'mandatoryReleaseCubicMetres', 'inflowCubicMetres', 'storageCubicMetres', 'deliveredKilowattHours', 'generatedKilowattHours',
              'opexAccrued', 'opexPaid', 'depreciation', 'throughMillis', 'receivable', 'revenue'}


def fingerprint(inp):
    """只留下“与本人相关”的事实：行情、资料目录、广场、估值、时钟都不算。"""
    return hashlib.sha1(dumps(scrub(fp_view(inp))).encode()).hexdigest()


def fp_view(inp):
    j = {k: v for k, v in inp.items() if k not in ('time', 'observedAt', 'wakeReason', 'tools', 'toolContractVersion')}
    E = dict(j.get('engineering') or {})
    for k in ('planning', 'marketDecisionFacts', 'exchangeSessions', 'librarySearch', 'deliberation', 'householdValuation'):
        E.pop(k, None)
    for k in list(E):                                       # 经营台账里系统自动结算的流水（SETTLE）和完整回报历史每分钟都在变，不算“新事”（页面上也不给看）
        if k.endswith('Operations') and isinstance(E[k], dict):
            E[k] = drop_settle(E[k])
    HO = E.get('hydroOperations')                           # 水电的水表、电表、累计收入、现金每分钟都在走，不算“新事”；动作回报、检修、预算才算
    if isinstance(HO, dict):
        HO = {k: v for k, v in HO.items() if k not in ('cash', 'physicalAsOf')}
        for part in ('plant', 'settlement'):
            if isinstance(HO.get(part), dict):
                HO[part] = {k: v for k, v in HO[part].items() if k not in METER_KEYS and not is_number(v)}   # 设备和结算里的数都是计量，事件（检修等）是整块记录
        E['hydroOperations'] = HO
    IC = E.get('issuerCredit')
    if isinstance(IC, dict) and isinstance(IC.get('managedBorrowers'), list):
        IC = dict(IC); IC['managedBorrowers'] = [{k: v for k, v in b.items() if k != 'availableCash'} if isinstance(b, dict) else b for b in IC['managedBorrowers']]
        E['issuerCredit'] = IC
    j['engineering'] = E
    P = dict(j.get('profile') or {})
    for k in ('market', 'catalog', 'portfolios'):
        P.pop(k, None)
    P['readExperiences'] = [(x.get('docId'), x.get('version')) for x in P.get('readExperiences') or [] if isinstance(x, dict)]
    if isinstance(P.get('holdings'), list):                 # 持股只看哪只、多少股；按最新价算的市值随每笔成交在变，不算“新事”
        P['holdings'] = sorted([str(h.get('symbol')), str(h.get('quantity'))] for h in P['holdings'] if isinstance(h, dict))
    j['profile'] = P
    G = dict(j.get('groups') or {}); G.pop('feed', None); j['groups'] = G
    return j


def is_number(v):
    if isinstance(v, bool):
        return False
    if isinstance(v, (int, float)):
        return True
    if isinstance(v, str):
        try:
            float(v); return True
        except ValueError:
            return False
    return False


def drop_settle(node):
    if isinstance(node, list):
        return [drop_settle(x) for x in node]
    if not isinstance(node, dict):
        return node
    out = {}
    for k, v in node.items():
        if k == 'reportsHistory':
            continue
        if k == 'reports' and isinstance(v, list):
            out[k] = [r for r in v if not (isinstance(r, dict) and r.get('action') == 'SETTLE')]
            continue
        out[k] = drop_settle(v)
    return out


def fp_parts(inp):
    """诊断用：和 fingerprint 同样整理后，按块（顶层键、engineering 下一层）各算一个短摘要。"""
    j = fp_view(inp)
    out = {}
    for k, v in j.items():
        if k == 'engineering' and isinstance(v, dict):
            for k2, v2 in v.items():
                if k2 in ('planning', 'marketDecisionFacts', 'exchangeSessions', 'librarySearch', 'deliberation', 'householdValuation'):
                    continue
                if k2 == 'hydroOperations' and isinstance(v2, dict):
                    for k3, v3 in v2.items():
                        out['E.hydro.' + k3] = hashlib.sha1(dumps(scrub(v3)).encode()).hexdigest()[:8]
                    continue
                out['E.' + k2] = hashlib.sha1(dumps(scrub(v2)).encode()).hexdigest()[:8]
        elif k == 'profile' and isinstance(v, dict):
            for k2, v2 in v.items():
                out['P.' + k2] = hashlib.sha1(dumps(scrub(v2)).encode()).hexdigest()[:8]
        else:
            out[k] = hashlib.sha1(dumps(scrub(v)).encode()).hexdigest()[:8]
    return out


def wake_fp(inp):
    """值得把一位居民叫起来的事：钱和股票的数量变了、来信、采访、待办、订阅的刊物来稿、读完了资料、账单出现缺口、开了户。
    自己挂单被受理、行情波动、广场新帖、资料目录变化都不算。"""
    P = inp.get('profile') or {}; E = inp.get('engineering') or {}; S = inp.get('social') or {}; life = E.get('householdLife') or {}; acc = P.get('accounts') or []
    return {'cash': [a.get('cash') for a in acc] or [life.get('ownWithdrawable')], 'hold': sorted([h.get('symbol'), h.get('quantity')] for h in P.get('holdings') or []), 'accts': [a.get('accountId') for a in acc],
            'inbox': dumps(S.get('inbox') or [])[:600], 'unread': (S.get('mailbox') or {}).get('unread'), 'interview': dumps([(inp.get('interview') or {}).get('invites'), (inp.get('interview') or {}).get('sessions')])[:400],
            'pending': dumps(inp.get('pendingActions') or [])[:400], 'deliv': len((E.get('mediaSubscriptions') or {}).get('deliveries') or []),
            'read': sorted([x.get('docId'), x.get('version')] for x in P.get('readExperiences') or [] if isinstance(x, dict)), 'short': float(life.get('essentialCashShortfall') or 0) > 0,
            'ginv': dumps((inp.get('groups') or {}).get('invitations') or [])[:200]}


HABIT_SUBS = {}           # person → 已办过的开局订阅


def habit_subscribe(person, inp, invp):
    """开局就订着的刊物（按人固定的习惯）：全职投资者订证券编辑部，看消息炒股的再订通讯社；其余居民约六成五订一份。
    世界里订阅要本人办一次（1 秒），这里替他按习惯办掉，算“开局就订着的”。只在编辑部开工时做。"""
    import hashlib
    offers = {o.get('organization'): o.get('subscribed') for o in ((inp.get('engineering') or {}).get('mediaSubscriptions') or {}).get('offers') or [] if isinstance(o, dict)}
    if not offers or 'media.subscription.join' not in {t['name'] for t in inp.get('tools') or []}:
        return None
    r = int(hashlib.sha1(('subs:' + person).encode()).hexdigest()[:8], 16) / 0xFFFFFFFF
    if invp:
        want = ['markets-desk'] + (['wire'] if '消息' in str(invp.get('style') or '') else [])
    else:
        want = ['local-desk'] if r < 0.35 else ['wire'] if r < 0.55 else ['markets-desk'] if r < 0.65 else []
    done = HABIT_SUBS.setdefault(person, set())
    for org in want:
        if org in offers and not offers[org] and org not in done:
            done.add(org)
            objs = ((inp.get('engineering') or {}).get('deliberation') or {}).get('objectives') or [{}]
            oid = next((o.get('id') for o in objs if str(o.get('id', '')).startswith('household:')), objs[0].get('id'))
            return {'tool': 'media.subscription.join', 'args': {'target': org},
                    'decision': {'objective': oid, 'basis': '〔习惯〕开局就订着这份刊物（%s）。' % org, 'reviewAfterMillis': 60000}}
    return None


def resident_auto(person, inp, now, w):
    """居民的注意力规则。返回 (回答, 方式) 或 (None, None)。"""
    st = PEOPLE.get(person) or {}; L = st.get('last')
    if not L or 'wfp' not in L:
        return None, None
    changed = {k for k in w if w[k] != L['wfp'].get(k)}; q = st.get('readq') or []
    names = {t['name'] for t in inp.get('tools') or []}
    if q and changed == {'read'} and 'role.reading.start' in names and not (inp.get('profile') or {}).get('activeReadings'):
        nxt = q.pop(0); L['wfp'] = w                    # 按本人列的阅读清单接着读下一份
        return {'tool': 'role.reading.start', 'args': {'docId': nxt['docId'], 'version': nxt['version']},
                'decision': {'objective': L['objective'], 'basis': '【按本人的阅读清单】上一份读完了，接着读下一份。', 'reviewAfterMillis': max(60000, L['reviewAt'] - now)}}, 'plan'
    if changed:
        st['readq'] = []
        return None, None                                # 出了与本人相关的新事（包括清单读完了）：让他自己想
    if now >= L['reviewAt'] - 2000:
        return None, None
    wopt = L.get('wait') or {}
    if wopt.get('marketSessionWake') == 'IMMEDIATE' and session_open(inp) != L['sessionOpen']:
        return None, None
    mw = wopt.get('marketWatch')
    if mw and now <= mw['untilMillis'] and quote(inp, mw['symbol']) != L['watchQuote']:
        return None, None
    if wopt.get('publicPostWake') == 'IMMEDIATE' and feed_ids(inp) != L['feed']:
        return None, None
    dec = {'objective': L['objective'], 'basis': '【沿用上次决定】还没到本人约定的复查时间，这段时间没有与本人相关的新事。', 'reviewAfterMillis': L['reviewAt'] - now,
           'publicPostWake': wopt.get('publicPostWake', 'ON_REVIEW'), 'marketSessionWake': wopt.get('marketSessionWake', 'ON_REVIEW')}
    if mw and mw['untilMillis'] > now + 1000:
        dec['marketWatch'] = mw
    return {'tool': 'role.wait', 'decision': dec}, 'auto'


def quote(inp, symbol):
    for m in (inp.get('profile') or {}).get('market') or []:
        if m.get('symbol') == symbol:
            return [m.get('bestBid'), m.get('bestAsk')]
    return None


def feed_ids(inp):
    return [x.get('docId') for x in (inp.get('groups') or {}).get('feed') or [] if isinstance(x, dict)]


def session_open(inp):
    """开市返回 True，集合竞价收单阶段返回 'call'，其余返回 False/None。"""
    s = (inp.get('engineering') or {}).get('exchangeSessions') or {}
    if (s.get('callAuction') or {}).get('active'):
        return 'call'
    return s.get('sessionOpen')


def has_auction(inp):
    return 'callAuction' in ((inp.get('engineering') or {}).get('exchangeSessions') or {})


def auto_wait(person, inp, now, fp):
    """还没到本人约定的时间，也没有与本人相关的新事：延续上次的等待。"""
    L = PEOPLE.get(person, {}).get('last')
    if not L or L['tool'] != 'role.wait' or now >= L['reviewAt'] - 2000 or fp != L['fp']:
        return None
    w = L['wait']
    if w.get('marketSessionWake') == 'IMMEDIATE' and session_open(inp) != L['sessionOpen']:
        return None
    mw = w.get('marketWatch')
    if mw and now <= mw['untilMillis'] and quote(inp, mw['symbol']) != L['watchQuote']:
        return None
    if w.get('publicPostWake') == 'IMMEDIATE' and feed_ids(inp) != L['feed']:
        return None
    dec = {'objective': L['objective'], 'basis': '【沿用上次决定】还没到本人约定的复查时间，这段时间没有与本人相关的新事。', 'reviewAfterMillis': L['reviewAt'] - now,
           'publicPostWake': w.get('publicPostWake', 'ON_REVIEW'), 'marketSessionWake': w.get('marketSessionWake', 'ON_REVIEW')}
    if mw and mw['untilMillis'] > now + 1000:
        dec['marketWatch'] = mw
    return {'tool': 'role.wait', 'decision': dec}


# ---------------------------------------------------------------- 居民：精简现状
def rel_days(at, now):
    return None if at is None else round(max(0, int(at) - now) / DAY, 1)


def resident_prompt(person, name, inp):
    E = inp.get('engineering') or {}; P = inp.get('profile') or {}; now = int(inp['time']); life = E.get('householdLife') or {}
    plan = life.get('savingsPlan') or {}; offer = life.get('serviceOffer') or {}; duty = E.get('personalDuty') or {}; inv = life.get('investorProfile') or {}
    hm = lambda m: '%02d:%02d' % (m // 60, m % 60)
    me = {'id': person, '姓名': name, '职业': life.get('occupation'), '家庭': life.get('household'), '心愿': life.get('goal'), '周薪': life.get('weeklyPay'), '每周生活账单': life.get('weeklyEssentialBill'),
          '储蓄打算': {'想留的生活费周数': plan.get('basicReserveWeeks'), '对应金额': plan.get('targetCashReserve'), '闲钱可放月数': plan.get('investmentHorizonMonths'), '态度': plan.get('riskPreference')} if plan else None,
          '住房': life.get('dwelling'), '可以处理私事的时段': '、'.join('%s–%s' % (hm(a), hm(b)) for a, b in [duty.get('morningMinutes') or [], duty.get('afternoonMinutes') or []] if a is not None) if duty.get('morningMinutes') else None,
          '看盘习惯参考': E.get('marketAttentionRoutine'), '投资风格': inv.get('style'), '平时的做法': inv.get('habit'), '作息': inv.get('schedule'),
          '开局时对几只股票的初步印象': ['%s %s（心里的价位%s）' % (v.get('symbol'), v.get('impression'), v.get('roughWorth')) for v in inv.get('views') or []] or None,
          '关于这些印象': inv.get('viewsNote')}
    static = {'你': {k: v for k, v in me.items() if v}, '目标': [{'id': o.get('id'), '内容': o.get('purpose')} for o in (E.get('deliberation') or {}).get('objectives') or []]}
    acc = (P.get('accounts') or [None])[0]; port = (P.get('portfolios') or [{}])[0]
    so = session_open(inp)
    cur = {'time': now, '时刻': clock(now), '交易所': '集合竞价收单中（只能挂限价单，09:30 按同一个价格一次撮合）' if so == 'call' else '开市中' if so else '休市'}
    if life.get('nextPayrollAt') is not None:
        cur['下次发薪'] = '%s 天后' % rel_days(life.get('nextPayrollAt'), now)
    if life.get('nextEssentialBillAt') is not None:
        cur['下次账单'] = '%s 天后' % rel_days(life.get('nextEssentialBillAt'), now)
    if float(life.get('essentialCashShortfall') or 0) > 0:
        cur['账单缺口'] = life['essentialCashShortfall']
    d = {'现在': cur}
    d['账户'] = {'accountId': acc['accountId'], '现金': acc.get('cash'), '可用现金': acc.get('availableCash'), '净资产约': port.get('netWorth')} if acc else '你还没有证券账户（现金 %s 元在生活账户里），先开户才能买卖' % life.get('ownWithdrawable')
    d['持仓'] = [{'symbol': h['symbol'], '股数': h['quantity'], '可卖': h['available']} for h in P.get('holdings') or []]
    oo = (E.get('personalMarket') or {}).get('openOrders') or []
    if oo:
        d['我的挂单'] = oo
    if offer:
        d['可选服务'] = {'offerId': offer.get('id'), '内容': offer.get('purpose'), '金额': offer.get('amount'), '到期': '%s 天后' % rel_days(offer.get('expiresAt'), now)}
    if life.get('recentReceipts'):
        d['最近收支'] = life['recentReceipts'][-4:]
    rows = []
    for m in P.get('market') or []:
        b = m.get('priceBand') or {}
        rows.append('%s %s｜最新 %s｜买一 %s｜卖一 %s｜参考 %s｜涨跌停 %s–%s' % (
            m['symbol'], CNAME.get(m['symbol'], ''), m.get('lastPrice') or '无成交',
            ('%s×%s' % (m['bestBid'], m.get('bestBidQuantity'))) if m.get('bestBid') else '无', ('%s×%s' % (m['bestAsk'], m.get('bestAskQuantity'))) if m.get('bestAsk') else '无',
            b.get('basis') or m.get('referencePrice'), b.get('lower'), b.get('upper')))
    d['行情'] = rows
    traded = []
    for m in (E.get('marketDecisionFacts') or {}).get('market') or []:
        if m.get('tradeCount'):
            mins = ['%s %s×%s' % (hm(int(x.get('startMillis', 0)) % DAY // 60000), x.get('close'), x.get('volume')) for x in (m.get('minutes') or [])[-4:]]
            traded.append('%s 今日 %s 笔 %s 股；最近：%s' % (m['symbol'], m['tradeCount'], m.get('volume'), '，'.join(mins)))
    if traded:
        d['今日成交'] = traded
    read = P.get('readExperiences') or []
    seen = {(x.get('docId'), x.get('version')) for x in read if isinstance(x, dict)}
    d['可读资料'] = [{'docId': c['docId'], 'version': c['version'], '标题': c.get('title'), '约几分钟': round((c.get('readDurationMillis') or 0) / 60000, 1)} for c in (P.get('catalog') or []) if (c.get('docId'), c.get('version')) not in seen][:14]
    if read:
        d['读过的资料'] = [{'docId': x.get('docId'), 'version': x.get('version'), '标题': x.get('title'), '正文': (x.get('body') or '')[:420]} for x in read[-6:] if isinstance(x, dict)]
    if P.get('activeReadings'):
        d['正在读'] = P['activeReadings']
    S = inp.get('social') or {}
    if S.get('inbox'):
        d['私信'] = S['inbox'][-4:]
    if S.get('contacts'):
        d['联系人'] = S['contacts'][:8]
    for key, label in (('notices', '通知'), ('pendingActions', '待办')):
        if inp.get(key):
            d[label] = inp[key][-5:]
    if (inp.get('interview') or {}).get('invites'):
        d['采访邀请'] = inp['interview']['invites']
    G = inp.get('groups') or {}
    if G.get('feed'):
        d['广场'] = [{'docId': x.get('docId'), 'version': x.get('version'), '标题': x.get('title'), '发帖人': x.get('publisher') or x.get('publisherName')} for x in G['feed'][:8]]
    if G.get('myPlatformPosts'):
        d['我的帖子'] = G['myPlatformPosts'][-3:]
    M = E.get('mediaSubscriptions') or {}
    d['刊物'] = {'已订阅': [o['organization'] for o in M.get('offers') or [] if o.get('subscribed')], '可订阅': [o['organization'] for o in M.get('offers') or [] if not o.get('subscribed')]}
    if M.get('deliveries'):
        d['刊物来稿'] = M['deliveries'][-5:]
    rd = (E.get('deliberation') or {}).get('recentDecisions') or []
    if rd:
        d['最近的决定'] = rd[-3:]
        for x in reversed(rd[-4:]):                       # 最近一次委托的结果用白话再说一遍（原始回报里只有代码）
            if isinstance(x, dict) and str(x.get('tool', '')).startswith('personal.order') and x.get('accepted') is False:
                d['上一次委托没有成功'] = REJECT_TEXT.get(str(x.get('reason')), '交易所没有受理，原因代码 %s' % x.get('reason'))
                break
            if isinstance(x, dict) and str(x.get('tool', '')).startswith('personal.order'):
                break
    names = [t['name'] for t in inp.get('tools') or []]
    d['此刻可用动作'] = [n for n in RESIDENT_TOOLS if n in names]
    extra = [t for t in inp.get('tools') or [] if t['name'] in ('interview.respond', 'personal.order.cancel', 'personal.account.open')]
    if extra:
        d['其它动作说明'] = [{'name': t['name'], 'parameters': t.get('parameters')} for t in extra]
    if has_auction(inp):
        return with_facts(INVESTOR_SYSTEM_A if inv else RESIDENT_SYSTEM_A), dumps(static) + '\n' + dumps(d) + '\n\n以上就是你此刻看到的全部情况。不要复述上面的内容，现在只输出你的决定：一个以 {"tool" 开头的 JSON 对象。'
    return with_facts(INVESTOR_SYSTEM if inv else RESIDENT_SYSTEM), dumps(static) + '\n' + dumps(d) + '\n\n以上就是你此刻看到的全部情况。不要复述上面的内容，现在只输出你的决定：一个以 {"tool" 开头的 JSON 对象。'


# ---------------------------------------------------------------- 专业岗位：基准 + 变化
def split_paths(inp):
    out = {}
    for k, v in inp.items():
        if k in ('engineering', 'profile', 'groups') and isinstance(v, dict):
            for k2, v2 in v.items():
                if k == 'engineering' and k2 in ('deliberation', 'planning') and isinstance(v2, dict):
                    for k3, v3 in v2.items():
                        if k3 == 'actions' and isinstance(v3, dict):       # 各动作的最早完成时刻每次都变，可由 nowMillis 推出，不重复发送
                            v3 = {a: ({x: y for x, y in spec.items() if x != 'earliestCompletionMillis'} if isinstance(spec, dict) else spec) for a, spec in v3.items()}
                        out['%s.%s.%s' % (k, k2, k3)] = v3
                else:
                    out[k + '.' + k2] = v2
        else:
            out[k] = v
    return out


MARKET_KEY = 'profile.market（紧凑写法：代码｜最新价×量｜买一×量（本人/他人）｜卖一×量（本人/他人）｜涨跌停｜参考价）'


def market_rows(market):
    rows = []
    for m in market or []:
        b = m.get('priceBand') or {}
        rows.append('%s｜%s×%s｜%s×%s（%s/%s）｜%s×%s（%s/%s）｜%s–%s｜%s' % (
            m.get('symbol'), m.get('lastPrice'), m.get('lastTradeQuantity'), m.get('bestBid'), m.get('bestBidQuantity'), m.get('ownBestBidQuantity'), m.get('otherBestBidQuantity'),
            m.get('bestAsk'), m.get('bestAskQuantity'), m.get('ownBestAskQuantity'), m.get('otherBestAskQuantity'), b.get('lower'), b.get('upper'), m.get('referencePrice')))
    return rows


def pro_prompt(person, inp, native_system):
    st = PEOPLE.setdefault(person, {}); cur = split_paths(inp)
    system = native_system.replace('"reviewAfterMillis":60000', '"reviewAfterMillis":3600000') + PRO_GUIDE
    delta = None
    if st.get('baseObj') is not None:
        base = st['baseObj']; delta = {k: v for k, v in cur.items() if dumps(v) != base.get(k, '\0')}
        gone = [k for k in base if k not in cur]
        if gone:
            delta['（基准里已不存在的部分）'] = gone
        if 'profile.market' in delta:
            delta[MARKET_KEY] = market_rows(delta.pop('profile.market'))
        if len(dumps(delta)) > 0.7 * len(st['base']):
            delta = None                               # 变化太多：换一份新基准
    if delta is None:
        st['base'] = json.dumps(inp, ensure_ascii=False); st['baseObj'] = {k: dumps(v) for k, v in cur.items()}
        delta = {'time': inp.get('time'), 'observedAt': inp.get('observedAt')}
    return system, '【基准观察】\n' + st['base'] + '\n\n【最新变化】\n' + dumps(delta)


# ---------------------------------------------------------------- 回答整理成原生格式（只修格式）
def normalize(text, inp, resident, investor=False):
    fixes = []
    t = text or ''
    if '</think>' in t:                                   # 带思考的模型有时把答案写在思考标记前后各一遍：取最后一段
        t = t.split('</think>')[-1]
    ans = None; dec = json.JSONDecoder()
    for m in re.finditer(r'\{', t):                       # 从每个 { 试着读出一个完整对象，取第一个带 tool 的
        try:
            obj, _ = dec.raw_decode(t[m.start():])
        except ValueError:
            continue
        if isinstance(obj, dict) and isinstance(obj.get('tool'), str):
            ans = obj; break
    if not isinstance(ans, dict) or not isinstance(ans.get('tool'), str):
        return text, None, ['读不出 JSON']
    now = int(inp['time']); dec = ans.get('decision') if isinstance(ans.get('decision'), dict) else {}  # noqa: F841
    if not isinstance(ans.get('decision'), dict):
        fixes.append('补 decision')
    ids = [o.get('id') for o in ((inp.get('engineering') or {}).get('deliberation') or {}).get('objectives') or []]
    if ids and dec.get('objective') not in ids:
        dec['objective'] = next((i for i in ids if str(i).startswith('household:')), ids[0]); fixes.append('objective')
    basis = str(dec.get('basis') or '').strip()[:600]
    if not basis:
        basis = '（未说明理由）'; fixes.append('basis')
    dec['basis'] = basis
    try:
        rv = int(float(dec.get('reviewAfterMillis')))
    except (TypeError, ValueError):
        rv = 300000 if investor else 3600000; fixes.append('reviewAfterMillis 缺失，按%s' % ('五分钟' if investor else '一小时'))
    if investor and session_open(inp) and rv > 1200000:          # 全职投资者在开市时段最长二十分钟看一次盘（作息规则，不替他做买卖决定）
        rv = 1200000; fixes.append('开市时段复查间隔收到二十分钟')
    dec['reviewAfterMillis'] = max(1, min(2592000000, rv))
    out = {'tool': ans['tool']}
    if ans['tool'] == 'role.wait':
        for k in ('publicPostWake', 'marketSessionWake'):
            if dec.get(k) not in ('IMMEDIATE', 'ON_REVIEW'):
                if k == 'marketSessionWake' and investor:
                    dec[k] = 'IMMEDIATE'
                elif k == 'publicPostWake' or resident:
                    dec[k] = 'ON_REVIEW'
                else:
                    dec.pop(k, None)
        mw = dec.get('marketWatch')
        if mw is not None:
            ok = isinstance(mw, dict) and any(x.get('symbol') == mw.get('symbol') for x in (inp.get('profile') or {}).get('market') or [])
            if ok:
                try:
                    until = int(float(mw.get('untilMillis')))
                    new = {'symbol': mw['symbol'], 'untilMillis': min(max(until, now + 1000), now + dec['reviewAfterMillis'])}
                    for k in ('bidAtLeast', 'askAtMost'):
                        if mw.get(k) not in (None, ''):
                            new[k] = '%.2f' % float(mw[k])
                    dec['marketWatch'] = new
                except (TypeError, ValueError):
                    ok = False
            if not ok:
                dec.pop('marketWatch', None); fixes.append('marketWatch 无效，已去掉')
    else:
        for k in ('publicPostWake', 'marketSessionWake', 'marketWatch'):
            dec.pop(k, None)
        args = ans.get('args') if isinstance(ans.get('args'), dict) else {}
        if ans['tool'] == 'role.reading.start' and isinstance(args.get('alsoRead'), list) and not isinstance(ans.get('alsoRead'), list):
            ans['alsoRead'] = args.pop('alsoRead')            # 阅读清单应当写在顶层；写进 args 的也照样采用
        spec = next((t for t in inp.get('tools') or [] if t.get('name') == ans['tool']), None)
        if spec is not None:
            allowed = {p.get('name') for p in spec.get('parameters') or []}
            extra_args = [k for k in args if k not in allowed]
            if extra_args:
                for k in extra_args:
                    args.pop(k)
                fixes.append('去掉未声明的参数 ' + '、'.join(extra_args))
        if ans['tool'] in ('personal.order.limit', 'personal.order.market'):
            if isinstance(args.get('symbol'), str) and args['symbol'].strip():
                args['symbol'] = args['symbol'].strip().split()[0]          # “RESOURCE 朔川资源” → “RESOURCE”
            try:
                if 'limitPrice' in args:
                    args['limitPrice'] = '%.2f' % float(args['limitPrice'])
                if 'quantity' in args:
                    args['quantity'] = int(float(args['quantity']))
            except (TypeError, ValueError):
                pass
        out['args'] = args
    out['decision'] = dec
    for k in ('privateNote', 'contactAssessment', 'basedOnContactAssessment'):
        if k in ans and not resident:
            out[k] = ans[k]
    if ans['tool'] == 'role.reading.start' and isinstance(ans.get('alsoRead'), list):
        cat = {(c.get('docId'), c.get('version')) for c in (inp.get('profile') or {}).get('catalog') or []}
        out_plan = [{'docId': x.get('docId'), 'version': x.get('version')} for x in ans['alsoRead'] if isinstance(x, dict) and (x.get('docId'), x.get('version')) in cat][:4]
        return dumps(out), dict(out, _alsoRead=out_plan), fixes
    return dumps(out), out, fixes


# ---------------------------------------------------------------- 调模型
def spend(provider):
    return STATE['cost'].get(provider, 0.0)


def save_spend():
    """把这次运行新花的钱并进累计文件。几个转接台同时在跑时，各自只加自己新增的部分，不互相覆盖。"""
    saved = STATE.setdefault('saved_run_cost', {})
    try:
        cur = json.load(open(SPEND_FILE, encoding='utf-8')) if os.path.exists(SPEND_FILE) else {}
    except Exception:
        cur = dict(STATE['cost'])
    for prov, v in STATE['run_cost'].items():
        cur[prov] = float(cur.get(prov, 0.0)) + v - saved.get(prov, 0.0); saved[prov] = v
    for prov, v in cur.items():                              # 别的转接台花的也算进上限
        STATE['cost'][prov] = max(float(v), STATE['cost'].get(prov, 0.0))
    tmp = SPEND_FILE + '.%d.tmp' % os.getpid()
    json.dump(cur, open(tmp, 'w', encoding='utf-8'), ensure_ascii=False); os.replace(tmp, SPEND_FILE)


_PROXY = {}


def proxy_opener(refresh=False):
    if refresh or 'op' not in _PROXY:
        p = subprocess.run([os.path.expanduser('~/.local/bin/fastproxy')], capture_output=True, text=True).stdout.strip()
        _PROXY['op'] = urllib.request.build_opener(urllib.request.ProxyHandler({'https': p, 'http': p}))
    return _PROXY['op']


def call_cloud(model, system, user, max_tokens):
    c = PROVIDERS[model]
    body = {'model': model, 'messages': [{'role': 'system', 'content': system}] + (user if isinstance(user, list) else [{'role': 'user', 'content': user}]),   # user 可以是一串往来消息（小循环用）
            'response_format': {'type': 'json_object'}, 'stream': False}
    body['max_completion_tokens' if c.get('openai') else 'max_tokens'] = min(max_tokens, 1500)
    body.update(c['extra'])
    req = urllib.request.Request(c['url'], data=json.dumps(body).encode('utf-8'), method='POST')
    req.add_header('Content-Type', 'application/json')
    if not c.get('nokey'):
        keyfile = c['key'] if c['key'].startswith('/') else CFG + c['key']
        req.add_header('Authorization', 'Bearer ' + open(keyfile).read().strip())
    if c.get('nokey'):
        with _Q4_GATE:
            with _Q4_OPENER.open(req, timeout=Q4_TIMEOUT) as r:      # 不再受世界 60 秒的限制（到点先回“还在想”），给足时间想完
                d = json.loads(r.read().decode('utf-8'))
    elif c.get('openai'):
        try:
            r = proxy_opener().open(req, timeout=28)
        except urllib.error.HTTPError:
            raise
        except Exception:
            r = proxy_opener(refresh=True).open(req, timeout=28)      # 代理端口会变：连不上就重新取一次再试
        with r:
            d = json.loads(r.read().decode('utf-8'))
    else:
        try:
            with urllib.request.urlopen(req, timeout=22) as r:
                d = json.loads(r.read().decode('utf-8'))
        except urllib.error.HTTPError:
            raise
        except Exception:                                   # 握手或读取超时、连接中断：重试一次（世界那边 60 秒才算超时）
            with urllib.request.urlopen(req, timeout=22) as r:
                d = json.loads(r.read().decode('utf-8'))
    u = d.get('usage') or {}; hit = u.get('prompt_cache_hit_tokens') or (u.get('prompt_tokens_details') or {}).get('cached_tokens') or u.get('cached_tokens') or 0
    pi, pc, po = c['price']; cost = ((u.get('prompt_tokens', 0) - hit) * pi + hit * pc + u.get('completion_tokens', 0) * po) / 1e6
    return d['choices'][0]['message'].get('content') or '', {'in': u.get('prompt_tokens', 0), 'hit': hit, 'out': u.get('completion_tokens', 0)}, cost


def call_mock(person, inp, investor):
    """压力测试用的假回答（--force mock）：不调任何模型，只用来测世界内核的速度和集合竞价的流程，数据不得进入展示。"""
    import random
    rnd = random.Random(hash((person, inp.get('time'))) & 0xffffffff)
    P = inp.get('profile') or {}; names = {t['name'] for t in inp.get('tools') or []}
    acc = (P.get('accounts') or [None])[0]
    if investor and acc and session_open(inp) and 'personal.order.limit' in names and rnd.random() < 0.5:
        mk = [m for m in P.get('market') or [] if (m.get('priceBand') or {}).get('lower')]
        hold = {h['symbol']: h for h in P.get('holdings') or []}
        if mk:
            m = rnd.choice(mk); ref = float((m.get('priceBand') or {}).get('basis') or m.get('referencePrice') or 10)
            sell = m['symbol'] in hold and (hold[m['symbol']].get('available') or 0) >= 500 and rnd.random() < 0.5
            px = ref * (1 + float(os.environ.get('MOCK_DRIFT') or 0) + rnd.uniform(-0.03, 0.03))      # MOCK_DRIFT=-0.06：大家都比昨天的价报低 6%，用来造一段连跌（受控实验）
            return dumps({'tool': 'personal.order.limit', 'args': {'accountId': acc['accountId'], 'symbol': m['symbol'], 'side': 'SELL' if sell else 'BUY', 'limitPrice': '%.2f' % px, 'quantity': rnd.choice([100, 200, 300, 500])},
                          'decision': {'basis': '（压力测试：随机报单，不进入展示数据）', 'reviewAfterMillis': rnd.choice([120000, 180000, 300000])}})
    return dumps({'tool': 'role.wait', 'decision': {'basis': '（压力测试：不进入展示数据）', 'reviewAfterMillis': rnd.choice([120000, 300000, 600000, 1800000])}})


def call_local(model, system, user):
    t0 = time.time()
    with local_lock:
        left = 52 - (time.time() - t0)
        if left < 8:
            raise TimeoutError('本地模型排队超过 %d 秒' % (time.time() - t0))
        r = subprocess.run([os.path.expanduser('~/.local/bin/m5-llm'), 'run', model, system + '\n\n' + user], capture_output=True, text=True, timeout=left)
    if r.returncode:
        raise RuntimeError(r.stderr.strip()[:200])
    return r.stdout.strip(), {'in': 0, 'hit': 0, 'out': 0}, 0.0


class _LogProxy:
    """记录时标出“世界那边先拿到的是‘还在想’”（detached）：这次的决定没有当场交给世界，下次叫醒时才用上（mode='late' 那条）。"""
    def __init__(self, server, handler):
        self._s = server; self._h = handler

    def __getattr__(self, k):
        return getattr(self._s, k)

    def log(self, rec, prompt=None):
        if getattr(self._h, '_busy', False) and rec.get('mode') not in ('busy', 'late'):
            rec['detached'] = True
        return self._s.log(rec, prompt)


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def reply(self, status, obj):
        lk = getattr(self, '_rlock', None)
        if lk is not None:
            with lk:
                if self._sent:                              # 已经先回了“还在想”：这份迟到的回答留给本人下一次叫醒时用
                    if status == 200 and self._person:
                        with lock:
                            LATE[self._person] = {'obj': obj, 'fp': self._fp, 'sim': self._now, 'wall': time.time()}
                            PENDING.discard(self._person)
                    return
                self._sent = True
        raw = json.dumps(obj, ensure_ascii=False).encode('utf-8')
        self.send_response(status); self.send_header('Content-Type', 'application/json'); self.send_header('Content-Length', str(len(raw))); self.end_headers(); self.wfile.write(raw)

    def answer(self, n, model, text, usage):
        self.reply(200, {'id': 'gw-%d' % n, 'object': 'chat.completion', 'created': int(time.time()), 'model': model,
                         'choices': [{'index': 0, 'message': {'role': 'assistant', 'content': text}, 'finish_reason': 'stop'}],
                         'usage': {'prompt_tokens': usage['in'], 'completion_tokens': usage['out'], 'total_tokens': usage['in'] + usage['out']}})

    def do_POST(self):
        """世界最多等 60 秒（内核写死）。到 DEADLINE 秒模型还没给出回答，就先替本人回一个短等待（“还在想”），
        模型在后台照常想完；本人下一次被叫醒时，只要与他相关的事没变，就直接用这份迟到的回答。这样不会因为模型慢而记失败。"""
        self._raw = self.rfile.read(int(self.headers['Content-Length']))
        self._rlock = threading.Lock(); self._sent = False; self._busy = False; self._person = None; self._fp = None; self._now = 0; self._inp = None
        t = threading.Thread(target=self._handle_safe, daemon=True); t.start(); t.join(DEADLINE)
        if not t.is_alive():
            return
        with self._rlock:
            if self._sent:
                return
            self._sent = True; self._busy = True
        inp = self._inp or {}; person = self._person
        if person:
            with lock:
                PENDING.add(person)
        busy = busy_wait(inp, '【模型还在想，过一会儿再回来】这次思考超过了 %d 秒，先等一会儿；想好的回答会在下一次叫醒时用上。' % DEADLINE)
        raw = json.dumps({'id': 'gw-busy', 'object': 'chat.completion', 'created': int(time.time()), 'model': 'gateway',
                          'choices': [{'index': 0, 'message': {'role': 'assistant', 'content': dumps(busy)}, 'finish_reason': 'stop'}],
                          'usage': {'prompt_tokens': 0, 'completion_tokens': 0, 'total_tokens': 0}}, ensure_ascii=False).encode('utf-8')
        self.send_response(200); self.send_header('Content-Type', 'application/json'); self.send_header('Content-Length', str(len(raw))); self.end_headers(); self.wfile.write(raw)
        with lock:
            STATE['calls'] += 1; STATE['auto'] += 1; n = STATE['calls']
        self.server.log({'n': n, 'wall': round(time.time(), 3), 'person': person, 'kind': (self.server.roster.get(person) or {}).get('kind'), 'simTime': self._now, 'clock': clock(self._now),
                         'mode': 'busy', 'tool': 'role.wait', 'args': None, 'decision': busy['decision'], 'seconds': DEADLINE})

    def _handle_safe(self):
        try:
            self._handle()
        except Exception as e:                                # 后台线程里的意外：能回就回 502，已经回过“还在想”就算了
            import traceback
            try:
                self.reply(502, {'error': {'message': '%s: %s' % (type(e).__name__, e)}})
            except Exception:
                pass
            if self._person:
                with lock:
                    PENDING.discard(self._person)
            sys.stderr.write(traceback.format_exc())

    def _handle(self):
        S = _LogProxy(self.server, self); A = S.args; t0 = time.time()
        req = json.loads(self._raw)
        native_system = req['messages'][0]['content']; user = req['messages'][1]['content']
        try:
            inp = json.loads(user)
        except ValueError:
            self.reply(400, {'error': {'message': '输入不是 JSON'}}); return
        person = inp.get('person'); now = int(inp.get('time') or 0); info = S.roster.get(person) or {}; resident = info.get('kind') == '居民'
        model = A.force or S.assign.get(person)
        invp = ((inp.get('engineering') or {}).get('householdLife') or {}).get('investorProfile') if resident else None
        if os.environ.get('GW_DUMP_NATIVE'):                # 调试用：每类人、每个交易阶段各留两份项目原生的完整输入，方便对照我们精简掉了什么
            key = ('investor' if invp else str(info.get('kind'))) + '-' + str(session_open(inp))
            if info.get('kind') == '经理人选' and inp.get('appointments'):
                key = '在任经理'                              # 上任以后的经理：每人留两份，文件名里带人名
                key = key + '-' + person
            late = int(os.environ.get('GW_DUMP_AFTER') or 0)                 # 调试用：某个时刻以后另留一批样本（比如期末关账以后）
            if late and now >= late:
                key = '后期-' + (person if info.get('kind') in ('公司董事', '经理人选') and (person.endswith(('-1', 'd1')) or info.get('kind') == '经理人选' or person == 'frank') else key)
            with lock:
                k = DUMPED.get(key, 0); DUMPED[key] = k + 1
            if k < 2:
                os.makedirs(os.path.join(A.dir, 'native-samples'), exist_ok=True)
                json.dump({'system': native_system, 'user': inp}, open(os.path.join(A.dir, 'native-samples', '%s-%s.json' % (key, person)), 'w', encoding='utf-8'), ensure_ascii=False)
        tb = ((inp.get('engineering') or {}).get('householdLife') or {}).get('townBulletin')
        if tb and A.gov:                                    # 镇上公开的消息（气温、流感、节庆）：记下最新一份，经营终端给经理看
            import opsloop
            opsloop.TOWN['tb'] = tb
        fp = fingerprint(inp); wfp = wake_fp(inp) if resident else None
        self._inp = inp; self._person = person; self._now = now
        if MEDIA_LOOP and info.get('kind') == '媒体':           # 媒体人：只有新的公开材料、新闻流、本部稿子、采访、私信、读完资料、待办才算新事
            import medialoop                                # （他们也是居民：钱包、工时额度、作息每分钟在变，不算）
            P_ = inp.get('profile') or {}                  # 硬的新事（稿子、采访、私信、待办、任职、读完资料）马上叫醒；软的（新公开材料、新闻流）每半个世界小时最多叫醒一次
            fp = hashlib.sha1(dumps([[(s_.get('storyId'), s_.get('status'), s_.get('revisionNo'), s_.get('draftVersion')) for s_ in inp.get('media') or [] if isinstance(s_, dict)],
                                     (inp.get('interview') or {}).get('invites'), (inp.get('interview') or {}).get('sessions'),
                                     (inp.get('social') or {}).get('inbox'), inp.get('pendingActions'), inp.get('appointments')]).encode()).hexdigest()
            soft = hashlib.sha1((medialoop.wake_view(inp) + dumps([sorted((x.get('docId'), x.get('version')) for x in P_.get('readExperiences') or [] if isinstance(x, dict)),
                                                                 bool(P_.get('activeReadings'))])).encode()).hexdigest()   # 读完资料也算软的（每半小时最多叫醒一次）
            Lm = (PEOPLE.get(person) or {}).get('last') or {}
            if Lm.get('soft') and Lm['soft'] != soft and now - int(Lm.get('time') or 0) >= MEDIA_SOFT_MILLIS:
                fp += '|soft-due'                          # 有新材料，且离上次真想已过半小时：算新事
        if A.gov and info.get('kind') == '经理人选' and inp.get('appointments'):   # 资源公司：入冬且矿上有煤，算一件“新事”，提前叫醒经理一次
            import opsloop
            ap = opsloop.company_of(inp)
            if ap and ap.get('organizationPartyId') == 'resources' and opsloop.coal_cold(inp):
                fp += '|cold'
        self._fp = fp
        with lock:
            late = LATE.pop(person, None); still = person in PENDING
        if late and late['fp'] == fp and 0 <= now - late['sim'] <= LATE_SIM_MILLIS:      # 上一次没来得及的回答：与本人相关的事没变，直接用
            with lock:
                STATE['calls'] += 1; STATE['model'] += 1; n = STATE['calls']
            try:
                lo = json.loads(late['obj']['choices'][0]['message']['content'])
            except (KeyError, IndexError, TypeError, ValueError):
                lo = {}
            S.log({'n': n, 'wall': round(t0, 3), 'person': person, 'kind': info.get('kind'), 'simTime': now, 'clock': clock(now), 'model': model, 'mode': 'late',
                   'lateFrom': late['sim'], 'tool': lo.get('tool'), 'args': lo.get('args'), 'decision': lo.get('decision'), 'seconds': round(time.time() - t0, 3)})
            self.reply(200, late['obj']); return
        if still:                                           # 后台还在想：再等一会儿，不另起一次调用
            with lock:
                STATE['calls'] += 1; STATE['auto'] += 1; n = STATE['calls']
            busy = busy_wait(inp, '【模型还在想上一次的事，过一会儿再回来】')
            S.log({'n': n, 'wall': round(t0, 3), 'person': person, 'kind': info.get('kind'), 'simTime': now, 'clock': clock(now), 'model': model, 'mode': 'busy', 'tool': 'role.wait', 'decision': busy['decision'], 'seconds': 0})
            self.answer(n, req.get('model'), dumps(busy), {'in': 0, 'out': 0}); return
        with lock:
            STATE['calls'] += 1; n = STATE['calls']
            hab = habit_subscribe(person, inp, invp) if (MEDIA_LOOP and resident) else None
            auto, how = (hab, 'habit') if hab else resident_auto(person, inp, now, wfp) if resident else (auto_wait(person, inp, now, fp), 'auto')
        rec = {'n': n, 'wall': round(t0, 3), 'person': person, 'kind': info.get('kind'), 'simTime': now, 'clock': clock(now), 'model': model, 'nativeChars': len(user)}
        if invp:
            rec['investor'] = invp.get('style')
        if A.gov and info.get('kind') in ('公司董事', '经理人选'):       # 治理终端和经营终端
            import govloop, opsloop
            provider = PROVIDERS[model]['provider'] if model in PROVIDERS else '本地'
            try:
                # 董事会：程序性的事由董事会秘书代办，要拿主意的事才问模型
                g = govloop.handle(person, info.get('name'), inp, lambda s_, m_: call_cloud(model, s_, m_, 700), mock=(A.gov == 'mock' or model == 'mock'))
                # 在任经理：只给他本行业的经营台账、预算和动作参数表，每个经营决定由他自己做
                o = None if g or (auto and info.get('kind') == '经理人选') or A.gov != 'llm' or model not in PROVIDERS or (provider in CAPS and spend(provider) >= CAPS[provider]) else \
                    opsloop.handle(person, info.get('name'), inp, lambda s_, m_: call_cloud(model, s_, m_, 900))
            except urllib.error.HTTPError as e:
                rec['error'] = 'HTTP %s %s' % (e.code, e.read().decode('utf-8', 'replace')[:200]); self.reply(502, {'error': {'message': rec['error']}}); S.log(rec); return
            except Exception as e:
                import traceback
                rec['error'] = '%s: %s' % (type(e).__name__, e); rec['trace'] = traceback.format_exc()[-900:]; self.reply(502, {'error': {'message': rec['error']}}); S.log(rec); return
            if g:
                out, usage, cost, grec, by_secretary = g
                with lock:
                    STATE['auto' if by_secretary else 'model'] += 1
                    if cost:
                        STATE['cost'][provider] = spend(provider) + cost; STATE['run_cost'][provider] = STATE['run_cost'].get(provider, 0.0) + cost
                rec.update(mode='secretary' if by_secretary else 'gov', gov=grec.get('kind'), meeting=grec.get('meeting'), tool=out['tool'], args=out.get('args'), decision=out['decision'],
                           usage=usage, cost=round(cost, 6), seconds=round(time.time() - t0, 2), promptChars=len(grec.get('page') or '') + len(grec.get('ask') or ''))
                self.answer(n, req.get('model'), dumps(out), dict(usage, out=min(usage['out'], int(req.get('max_tokens', 800)))))
                S.log(rec, prompt=None if by_secretary else {'n': n, 'person': person, 'simTime': now, 'model': model, 'user': (grec.get('page') or '') + '\n\n' + (grec.get('ask') or ''), 'raw': grec.get('raw')})
                return
            if o:
                text, usage, cost, orec = o
                out_text, out, fixes = normalize(text, inp, False)
                if orec.get('fallback'):
                    fixes.append('经营终端里没有给出可用的决定，按等待处理')
                with lock:
                    STATE['model'] += 1; STATE['cost'][provider] = spend(provider) + cost; STATE['run_cost'][provider] = STATE['run_cost'].get(provider, 0.0) + cost
                    if out and out.get('decision'):                 # 经理也适用注意力规则：记下他约定的复查时间和当时的“相关事实”
                        prevL = (PEOPLE.get(person) or {}).get('last')
                        if prevL and prevL.get('parts') and prevL.get('tool') == 'role.wait' and now < prevL['reviewAt'] - 2000:   # 诊断：没到约定时间却没能续等，是哪几块变了
                            cur = fp_parts(inp); rec['fpChanged'] = sorted(k for k in set(cur) | set(prevL['parts']) if cur.get(k) != prevL['parts'].get(k))[:12]
                        dec = out['decision']; st = PEOPLE.setdefault(person, {})
                        st['last'] = {'tool': out['tool'], 'time': now, 'reviewAt': now + int(dec.get('reviewAfterMillis') or 0), 'objective': dec.get('objective'), 'fp': fp, 'wfp': None,
                                      'wait': {k: dec[k] for k in ('publicPostWake', 'marketSessionWake', 'marketWatch') if k in dec},
                                      'sessionOpen': session_open(inp), 'feed': feed_ids(inp), 'watchQuote': quote(inp, dec['marketWatch']['symbol']) if dec.get('marketWatch') else None,
                                      'parts': fp_parts(inp)}
                rec.update(mode='ops', company=orec['company'], promptChars=len(orec['system']) + len(orec['page']), looks=[dict(x['q']) for x in orec['looks']], usage=usage, cost=round(cost, 6),
                           seconds=round(time.time() - t0, 2), fixes=fixes, tool=out and out['tool'], args=out and out.get('args'), decision=out and out['decision'])
                self.answer(n, req.get('model'), out_text, dict(usage, out=min(usage['out'], int(req.get('max_tokens', 800)))))
                S.log(rec, prompt={'n': n, 'person': person, 'simTime': now, 'model': model, 'user': orec['page'], 'raw': orec['raw'], 'looks': orec['looks']})
                return
        if MEDIA_LOOP and info.get('kind') == '媒体' and not auto and model in PROVIDERS and not A.force:   # 编辑部终端
            import medialoop
            provider = PROVIDERS[model]['provider']
            if provider in CAPS and spend(provider) >= CAPS[provider] and MEDIA_FALLBACK in PROVIDERS:   # 这家花到上限：媒体退回便宜模型接着干，不停摆
                model = MEDIA_FALLBACK; provider = PROVIDERS[model]['provider']; rec['model'] = model; rec['fallback'] = True
            if not (provider in CAPS and spend(provider) >= CAPS[provider]):
                try:
                    m = medialoop.handle(person, info.get('name'), inp, lambda s_, m_: call_cloud(model, s_, m_, 1400))
                except Exception as e:
                    import traceback
                    rec['error'] = '%s: %s' % (type(e).__name__, e); rec['trace'] = traceback.format_exc()[-900:]; self.reply(502, {'error': {'message': rec['error']}}); S.log(rec); return
                if m:
                    text, usage, cost, mrec = m
                    out_text, out, fixes = normalize(text, inp, False)
                    if mrec.get('fallback'):
                        fixes.append('编辑部终端里没有给出可用的决定，按等待处理')
                    if out and out.get('tool') == 'role.wait' and medialoop.idle(inp) and int((out.get('decision') or {}).get('reviewAfterMillis') or 0) < MEDIA_IDLE_WAIT:
                        out['decision']['reviewAfterMillis'] = MEDIA_IDLE_WAIT; out_text = dumps(out)      # 注意力规则：手上没稿可写、没稿可审、没采访时，至少隔 3 个世界小时再看（有新事照样叫醒）
                        fixes.append('空闲时复查间隔至少 3 小时')
                    with lock:
                        STATE['model'] += 1; STATE['cost'][provider] = spend(provider) + cost; STATE['run_cost'][provider] = STATE['run_cost'].get(provider, 0.0) + cost
                        if out and out.get('decision'):
                            dec = out['decision']; st = PEOPLE.setdefault(person, {})
                            st['last'] = {'tool': out['tool'], 'time': now, 'reviewAt': now + int(dec.get('reviewAfterMillis') or 0), 'objective': dec.get('objective'), 'fp': fp.split('|')[0], 'wfp': None,
                                          'wait': {k: dec[k] for k in ('publicPostWake', 'marketSessionWake', 'marketWatch') if k in dec},
                                          'sessionOpen': session_open(inp), 'feed': feed_ids(inp), 'watchQuote': quote(inp, dec['marketWatch']['symbol']) if dec.get('marketWatch') else None,
                                          'soft': soft}
                    rec.update(mode='media', company=mrec['company'], promptChars=len(mrec['system']) + len(mrec['page']), looks=[dict(x['q']) for x in mrec['looks']], usage=usage, cost=round(cost, 6),
                               seconds=round(time.time() - t0, 2), fixes=fixes, tool=out and out['tool'], args=out and out.get('args'), decision=out and out['decision'])
                    self.answer(n, req.get('model'), out_text, dict(usage, out=min(usage['out'], int(req.get('max_tokens', 800)))))
                    S.log(rec, prompt={'n': n, 'person': person, 'simTime': now, 'model': model, 'user': mrec['page'], 'raw': mrec['raw'], 'looks': mrec['looks']})
                    return
        if auto:
            with lock:
                STATE['auto'] += 1
            rec.update(mode=how, tool=auto['tool'], args=auto.get('args'), decision=auto['decision'], seconds=round(time.time() - t0, 3))
            self.answer(n, req.get('model'), dumps(auto), {'in': 0, 'out': 0})
            S.log(rec); return
        provider = PROVIDERS[model]['provider'] if model in PROVIDERS else '本地'
        over = (A.max_calls and STATE['model'] >= A.max_calls) or (provider in CAPS and spend(provider) >= CAPS[provider])
        if not model or over:
            rec['error'] = '分配表里没有这个人' if not model else ('%s 已到花费上限或调用上限' % provider)
            self.reply(429, {'error': {'message': rec['error']}}); S.log(rec); return
        try:
            lrec = None
            if A.loop and resident and model in PROVIDERS:          # 小循环：先给一页“此刻”，让他自己查，再交一个决定（本地模型太慢，仍用一问一答）
                import agentloop
                with lock:
                    STATE['model'] += 1
                text, usage, cost, lrec = agentloop.run(person, info.get('name'), inp, model, lambda s_, m_: call_cloud(model, s_, m_, req.get('max_tokens', 800)), bool(invp),
                                                        (WORLD_FACTS + (TOWN_FACTS if agentloop.is_town(inp) else '')) if USE_FACTS else '', A.loop, last_seen=(PEOPLE.get(person) or {}).get('seen'))
                system, prompt = lrec['system'], lrec['brief']
                rec.update(mode='loop', promptChars=len(system) + len(prompt), looks=[dict(x['q']) for x in lrec['looks']], note=lrec['note'])
            else:
                system, prompt = resident_prompt(person, info.get('name'), inp) if resident else pro_prompt(person, inp, native_system)
                rec.update(mode='compact' if resident else 'delta', promptChars=len(system) + len(prompt))
                with lock:
                    STATE['model'] += 1
            if lrec:
                pass
            elif model == 'mock':
                text, usage, cost = call_mock(person, inp, bool(invp)), {'in': 0, 'hit': 0, 'out': 0}, 0.0
            else:
                text, usage, cost = call_local(model, system, prompt) if model in LOCAL else call_cloud(model, system, prompt, req.get('max_tokens', 800))
            out_text, out, fixes = normalize(text, inp, resident, bool(invp))
            if lrec and lrec.get('fallback'):
                fixes.append('小循环里没有给出可用的决定，按等待处理')
            rec.update(usage=usage, cost=round(cost, 6), seconds=round(time.time() - t0, 2), fixes=fixes, tool=out and out['tool'], args=out and out.get('args'), decision=out and out['decision'])
            with lock:
                STATE['cost'][provider] = spend(provider) + cost; STATE['run_cost'][provider] = STATE['run_cost'].get(provider, 0.0) + cost
                if out:
                    dec = out['decision']; st = PEOPLE.setdefault(person, {}); st['readq'] = out.pop('_alsoRead', []) if resident else []
                    if st['readq']:
                        rec['alsoRead'] = [x['docId'] for x in st['readq']]
                    if lrec:
                        st['seen'] = dict(lrec['seen'], reviewAt=now + dec['reviewAfterMillis'])
                    st['last'] = {'tool': out['tool'], 'time': now, 'reviewAt': now + dec['reviewAfterMillis'], 'objective': dec['objective'], 'fp': fp, 'wfp': wfp,
                                  'wait': {k: dec[k] for k in ('publicPostWake', 'marketSessionWake', 'marketWatch') if k in dec},
                                  'sessionOpen': session_open(inp), 'feed': feed_ids(inp), 'watchQuote': quote(inp, dec['marketWatch']['symbol']) if dec.get('marketWatch') else None}
            if lrec and out and lrec['note']:
                agentloop.remember(person, now, lrec['note'], out['tool'], out.get('args'))
            # 世界对每次调用预留了输出量（路由里的上限）；只要有一次申报超过预留，整个运行就会被它判成“预算用尽”而停下。
            # 小循环一次叫醒里有好几次模型调用，合计的输出量可能超过这个预留：报给世界时封顶，真实用量照旧记在转接台的记录里。
            self.answer(n, req.get('model'), out_text, dict(usage, out=min(usage['out'], int(req.get('max_tokens', 800)))) if lrec else usage)
            S.log(rec, prompt=dict({'n': n, 'person': person, 'simTime': now, 'model': model, 'user': prompt, 'raw': lrec['raw'] if lrec else text}, **({'looks': lrec['looks'], 'note': lrec['note']} if lrec else {})))
        except urllib.error.HTTPError as e:
            rec['error'] = 'HTTP %s %s' % (e.code, e.read().decode('utf-8', 'replace')[:200]); self.reply(502, {'error': {'message': rec['error']}}); S.log(rec)
        except Exception as e:
            import traceback
            rec['error'] = '%s: %s' % (type(e).__name__, e); rec['trace'] = traceback.format_exc()[-900:]      # 留下出错的位置，方便事后查
            self.reply(502, {'error': {'message': rec['error']}}); S.log(rec)

    def do_GET(self):                                   # 运行脚本用它看转接台的累计数字
        with lock:
            self.reply(200, dict(STATE, caps=CAPS))


class Server(ThreadingHTTPServer):
    daemon_threads = True
    request_queue_size = 128

    def log(self, rec, prompt=None):
        with lock:
            with open(os.path.join(self.args.dir, 'gateway.jsonl'), 'a', encoding='utf-8') as f:
                f.write(json.dumps(rec, ensure_ascii=False) + '\n')
            if prompt:
                with open(os.path.join(self.args.dir, 'prompts.jsonl'), 'a', encoding='utf-8') as f:
                    f.write(json.dumps(prompt, ensure_ascii=False) + '\n')
            if rec['n'] % 20 == 0:
                save_spend()


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('--port', type=int, default=18200); ap.add_argument('--assign', required=True); ap.add_argument('--roster', required=True); ap.add_argument('--dir', required=True)
    ap.add_argument('--force'); ap.add_argument('--max-calls', type=int, default=0); ap.add_argument('--gov', default='', help='治理终端：llm（要拿主意的事问模型）或 mock（按固定规则，只测流程）；不填是关')
    ap.add_argument('--loop', type=int, default=0, help='小循环：每次叫醒最多让居民和投资者查几次再决定；0 是关'); ap.add_argument('--world', default='http://127.0.0.1:18097', help='世界服务地址（小循环取公开行情用）')
    ap.add_argument('--facts', action='store_true', help='在规则说明里告诉每个人这个市场有多大（只用于有全职投资者的开局）')
    ap.add_argument('--media-loop', action='store_true', help='媒体人走编辑部终端（medialoop）；不开时规则说明里写明编辑部这次没开工')
    ap.add_argument('--shares', type=int, default=100000, help='每家公司的股数（合股开局是 5000），写进规则说明')
    args = ap.parse_args(); os.makedirs(args.dir, exist_ok=True); USE_FACTS = args.facts
    import agentloop as _al
    if not args.media_loop:                                 # 编辑部没开工时不能告诉大家“会发稿”
        _off = ('八个编辑部（会发稿）', '八个编辑部（这次没有开工，不会有新闻稿）')
        RESIDENT_SYSTEM = RESIDENT_SYSTEM.replace(*_off); _TOWN = _TOWN.replace(*_off); _al.TOWN_ORGS = _al.TOWN_ORGS.replace(*_off)
        WORLD_FACTS = WORLD_FACTS.replace('八个编辑部的记者和编辑会采访、发稿。', '八个编辑部这次没有开工，不会有新闻稿。')
    if args.shares != 100000:                               # 合股开局：每家 5000 股、1 股起买，上市参考价按第一期每股净资产
        WORLD_FACTS = WORLD_FACTS.replace('每家公司发行十万股', '每家公司发行 %d 股' % args.shares)
        _lot = [('"quantity":100', '"quantity":20'),
                ('买入须是 100 股的整数倍且有足够可用现金', '数量是任意整数股（每家公司共 %d 股），买入要有足够可用现金' % args.shares),
                ('买入是 100 股的整数倍、要有足够的可用现金', '数量是任意整数股（每家公司共 %d 股），买入要有足够的可用现金' % args.shares),
                ('数量是 100 的整数倍', '数量是任意整数股'),
                ('从没成交过就用开局参考价', '从没成交过就用上市参考价（第一期报告的每股净资产）')]
        def _fixlot(t):
            for a_, b_ in _lot:
                t = t.replace(a_, b_)
            return t
        RESIDENT_SYSTEM = _fixlot(RESIDENT_SYSTEM); _al.LOT = 1
        _al.RULES = {k: _fixlot(v) if isinstance(v, str) else v for k, v in _al.RULES.items()}
        _sp = _al.system_prompt; _al.system_prompt = lambda *a_, **k_: _fixlot(_sp(*a_, **k_))
    MEDIA_LOOP = args.media_loop
    _al.SQUARE_NUDGE = args.media_loop
    if USE_FACTS:
        open(os.path.join(args.dir, 'world-facts.txt'), 'w', encoding='utf-8').write(WORLD_FACTS.strip())
    if os.path.exists(SPEND_FILE):
        STATE['cost'] = json.load(open(SPEND_FILE))
    old = os.path.join(args.dir, 'gateway.jsonl')
    if os.path.exists(old):                                 # 同一次运行里重启转接台：编号接着往下，累计数字从已有记录恢复
        for line in open(old, encoding='utf-8'):
            r = json.loads(line); STATE['calls'] = max(STATE['calls'], r.get('n', 0))
            if r.get('mode') in ('auto', 'plan'):
                STATE['auto'] += 1
            elif r.get('mode'):
                STATE['model'] += 1; pv = PROVIDERS[r['model']]['provider'] if r.get('model') in PROVIDERS else '本地'
                STATE['run_cost'][pv] = STATE['run_cost'].get(pv, 0.0) + (r.get('cost') or 0)
        STATE['saved_run_cost'] = dict(STATE['run_cost'])     # 这些已经记进累计文件了，不重复加
    if args.loop:
        import agentloop
        agentloop.setup(dict(clock=clock, cname=CNAME, session_open=session_open, reject=REJECT_TEXT, companies=COMPANIES, resident_tools=RESIDENT_TOOLS), args.dir, args.world)
        open(os.path.join(args.dir, 'loop-system-investor.txt'), 'w', encoding='utf-8').write(agentloop.system_prompt(True, True, WORLD_FACTS if USE_FACTS else '', args.loop))
        open(os.path.join(args.dir, 'loop-system-resident.txt'), 'w', encoding='utf-8').write(agentloop.system_prompt(False, True, WORLD_FACTS if USE_FACTS else '', args.loop))
    if args.gov:
        import govloop
        govloop.setup(dict(run_dir=args.dir, names={r['id']: r.get('name') for r in json.load(open(args.roster, encoding='utf-8'))}))
    srv = Server(('127.0.0.1', args.port), Handler); srv.args = args
    srv.assign = json.load(open(args.assign))['assign']; srv.roster = {r['id']: r for r in json.load(open(args.roster))}
    open(os.path.join(args.dir, 'resident-system.txt'), 'w', encoding='utf-8').write(RESIDENT_SYSTEM)
    isys = os.path.join(args.dir, 'investor-system.txt')            # 规则文字改过就另存一份，旧的不覆盖
    if os.path.exists(isys) and open(isys, encoding='utf-8').read() != INVESTOR_SYSTEM:
        isys = os.path.join(args.dir, 'investor-system-%s起.txt' % time.strftime('%H%M%S'))
    open(isys, 'w', encoding='utf-8').write(INVESTOR_SYSTEM)
    print('转接台已启动 127.0.0.1:%d，%s；各家累计花费 %s' % (args.port, '所有人用 ' + args.force if args.force else '按分配表 %d 人' % len(srv.assign), STATE['cost']), flush=True)
    srv.serve_forever()
