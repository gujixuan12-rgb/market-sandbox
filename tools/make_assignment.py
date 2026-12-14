#!/usr/bin/env python3
"""生成“风格 × 模型”的分配表：17 位全职投资者按风格错开用 6 个模型，董事全部用 deepseek-flash，其余人沿用 v5 分配表。
用法：python3 tools/make_assignment.py 输出名 [轮换=0]
轮换：每加 1，所有投资者换到列表里的下一个模型。连跑几轮、每轮轮换一次，同一个人就会被不同模型各带一遍，
这样比较模型时能把“这个人本身（风格、持仓）”的影响分出去。一轮之内每个人的模型不变。"""
import collections, json, os, sys

ROOT = os.environ.get('SANDBOX_ROOT') or os.path.dirname(os.path.dirname(os.path.abspath(__file__)))   # 仓库根目录
C = os.path.join(ROOT, 'config') + '/'
name = sys.argv[1]; rot = int(sys.argv[2]) if len(sys.argv) > 2 else 0
MODELS = ['kimi-k2.6', 'deepseek-flash', 'gpt-5.4-nano', 'mimo-v2.6-flash', 'gpt-5-mini', 'gpt-5-nano']
# 每种风格里的人各用不同的模型（数字是 MODELS 里的序号）
GRID = {'做市价差': {'031': 0, '061': 1, '091': 2}, '趋势跟随': {'036': 3, '066': 4, '096': 5}, '价值掂量': {'041': 1, '071': 2},
        '逆向接盘': {'016': 4, '046': 0, '076': 3}, '消息驱动': {'021': 5, '051': 2, '081': 1}, '分散调仓': {'026': 3, '056': 4, '086': 0}}
A = json.load(open(C + 'model-assignment-v5.json')); roster = json.load(open(C + 'roster-v3.json'))
for r in roster:
    if r['kind'] in ('公司董事', '其它任职'):
        A['assign'][r['id']] = 'deepseek-flash'
for style, people in GRID.items():
    for num, k in people.items():
        A['assign']['household-' + num] = MODELS[(k + rot) % len(MODELS)]
A['note'] = '风格 × 模型分配（轮换 %d）：17 位全职投资者按风格错开用 %s；董事和客户代表全部 deepseek-flash；其余同 v5。' % (rot, '、'.join(MODELS))
A['grid'] = {s: {'household-' + n: MODELS[(k + rot) % len(MODELS)] for n, k in p.items()} for s, p in GRID.items()}
json.dump(A, open(C + name + '.json', 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
inv = [m for p in A['grid'].values() for m in p.values()]
print('投资者：', dict(collections.Counter(inv))); print('全体：', dict(collections.Counter(A['assign'].values())))
for s, p in A['grid'].items():
    print('  ', s, ' '.join('%s→%s' % (k[-3:], v) for k, v in p.items()))
