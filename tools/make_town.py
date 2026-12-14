#!/usr/bin/env python3
"""小镇开局（第六版）的配套配置：人物名册、模型分配、起跑时要暂停的名单。

用法：python3 tools/make_town.py [轮换 0|1|2]
产出：
  config/roster-v6.json                 转接台用的人物名册（一人一职：新增 22 位专职人物，经理人选不再算媒体）
  config/model-assignment-town-K.json   模型分配：在 grid-K 上把 Kimi 换成智谱，新人物都用 DeepSeek
  config/town-insiders.json             57 位另开了个人证券账户的董事和经理人选（只测市场时先暂停他们）
"""
import json, os, sys

ROOT = os.environ.get('SANDBOX_ROOT') or os.path.dirname(os.path.dirname(os.path.abspath(__file__)))   # 仓库根目录
SHOW = ROOT
K = int(sys.argv[1]) if len(sys.argv) > 1 else 0
NEW = [  # 与内核 TownRoster.PEOPLE 一致
    ('bank-director-1', '岳崇明', '澜衡银行 · 董事（主席）', '公司董事'), ('bank-director-2', '柏之恒', '澜衡银行 · 董事', '公司董事'),
    ('bank-director-3', '邓思齐', '澜衡银行 · 董事', '公司董事'), ('bank-director-4', '莫怀瑾', '澜衡银行 · 董事', '公司董事'),
    ('bank-director-5', '谭书昀', '澜衡银行 · 董事', '公司董事'), ('bank-manager', '裴照临', '澜衡银行 · 经理人选', '经理人选'),
    ('eng-director-1', '石筑安', '栖构工程 · 董事（主席）', '公司董事'), ('eng-director-2', '鲁承栋', '栖构工程 · 董事', '公司董事'),
    ('eng-director-3', '葛青岚', '栖构工程 · 董事', '公司董事'), ('eng-director-4', '向以桥', '栖构工程 · 董事', '公司董事'),
    ('eng-director-5', '阮知行', '栖构工程 · 董事', '公司董事'), ('eng-manager', '庞立衡', '栖构工程 · 经理人选', '经理人选'),
    ('markets-editor', '闵言初', '证券编辑部 · 编辑', '媒体'), ('vertical-reporter', '霍明澈', '行业价格资讯 · 记者', '媒体'),
    ('vertical-editor', '邹叙白', '行业价格资讯 · 编辑', '媒体'), ('local-reporter', '田青禾', '区域商业报 · 记者', '媒体'),
    ('local-editor', '龚述之', '区域商业报 · 编辑', '媒体'), ('crossborder-reporter', '白渡川', '跨市场编辑部 · 记者', '媒体'),
    ('crossborder-editor', '司南乔', '跨市场编辑部 · 编辑', '媒体'), ('independent-reporter', '戚小满', '独立作者工作室 · 记者', '媒体'),
    ('rescue-chief', '关止戈', '实验应急融资出资机构 · 总经理', '其它任职'), ('resolution-chief', '尹守正', '实验银行处置办公室 · 总经理', '其它任职')]
MANAGERS = {'aged-manager': '岚醴酒业', 'digital-manager': '云岫数智', 'hydro-manager': '清峦水电', 'resource-manager': '朔川资源', 'mfgtech-mgr': '澄曜光联',
            'mfgstruct-mgr': '衡储能源', 'mfgversa-mgr': '砺晶新材', 'kate': '循证医药'}
BOARDS = {'AGED': ['aged-company-director-%d' % i for i in range(1, 6)] + ['aged-manager'], 'BNK1': ['bank-director-%d' % i for i in range(1, 6)] + ['bank-manager'],
          'CUFE-A': ['eng-director-%d' % i for i in range(1, 6)] + ['eng-manager'], 'DIGITAL': ['digital-company-director-%d' % i for i in range(1, 6)] + ['digital-manager'],
          'HY1': ['hydro-director-%d' % i for i in range(1, 6)] + ['hydro-manager'], 'MS1': ['mfgstruct-d%d' % i for i in range(1, 6)] + ['mfgstruct-mgr'],
          'MT1': ['mfgtech-d%d' % i for i in range(1, 6)] + ['mfgtech-mgr'], 'MV1': ['mfgversa-d%d' % i for i in range(1, 6)] + ['mfgversa-mgr'],
          'PH1': ['frank', 'grace', 'heidi', 'ivan', 'judy', 'kate'], 'RESOURCE': ['resource-director-%d' % i for i in range(1, 6)] + ['resource-manager']}
HOUSEHOLD_DIRECTORS = {'resource-director-5', 'hydro-director-2', 'mfgtech-d2'}       # 这三位董事同时是居民（第 10、11、12 户），用家庭账户持股

roster = json.load(open(SHOW + '/config/roster-v3.json', encoding='utf-8')); out = []
for r in roster:
    r = dict(r)
    if r['id'] in ('alice', 'bob', 'carol', 'dave'):
        r['roles'] = [x for x in r['roles'] if '董事' not in x]
    elif r['id'] == 'erin':
        r['roles'] = [x for x in r['roles'] if '董事' not in x]
    elif r['id'] in MANAGERS:
        r['roles'] = [MANAGERS[r['id']] + ' · 经理人选']; r['kind'] = '经理人选'
    out.append(r)
out += [{'id': i, 'name': n, 'roles': [role], 'kind': kind, 'resident': False, 'netWorth': None} for i, n, role, kind in NEW]
json.dump(out, open(SHOW + '/config/roster-v6.json', 'w', encoding='utf-8'), ensure_ascii=False, indent=0)

insiders = sorted({p for six in BOARDS.values() for p in six} - HOUSEHOLD_DIRECTORS)
json.dump(insiders, open(SHOW + '/config/town-insiders.json', 'w', encoding='utf-8'), ensure_ascii=False)

base = json.load(open(SHOW + '/config/model-assignment-grid-%d.json' % K, encoding='utf-8'))
assign = {p: ('glm-5.3-flash' if m == 'kimi-k2.6' else m) for p, m in base['assign'].items()}       # Kimi 接近花费上限、月底下线：换成智谱
for i, _, _, _ in NEW:
    assign[i] = 'deepseek-flash'
base['assign'] = assign; base['note'] = (base.get('note') or '') + '｜小镇开局：Kimi 换成 glm-5.3-flash；新增 22 位专职人物用 deepseek-flash'
json.dump(base, open(SHOW + '/config/model-assignment-town-%d.json' % K, 'w', encoding='utf-8'), ensure_ascii=False)
# ---- 镇内循环开局（第七版）：上市公司留八家。砺晶新材的壳改叫循证医药；衡储能源和原来只做研发的医药公司停用，它们的董事和经理人选不叫醒。
dormant = set(BOARDS['MS1']) | set(BOARDS['PH1'])
v7 = []
for r in out:
    r = dict(r)
    if r['id'] in dormant:
        r['roles'] = ['停用公司的原董事或经理人选（本开局不参与）']; r['kind'] = '停用'
    else:
        r['roles'] = [x.replace('砺晶新材', '循证医药') for x in r['roles']]
    v7.append(r)
json.dump(v7, open(SHOW + '/config/roster-v7.json', 'w', encoding='utf-8'), ensure_ascii=False, indent=0)
gov = [p for p in json.load(open(SHOW + '/config/town-governance.json', encoding='utf-8')) if p not in dormant]
json.dump(gov, open(SHOW + '/config/town-governance-v7.json', 'w', encoding='utf-8'), ensure_ascii=False)
json.dump([p for p in insiders if p not in dormant], open(SHOW + '/config/town-insiders-v7.json', 'w', encoding='utf-8'), ensure_ascii=False)
print('第七版：名册 %d 人（停用 %d），治理名单 %d 人' % (len(v7), len(dormant), len(gov)))
from collections import Counter
print('名册 %d 人：%s' % (len(out), dict(Counter(r['kind'] for r in out))))
print('要暂停的董事和经理人选 %d 人；模型分配 %s' % (len(insiders), dict(Counter(assign.values()))))
