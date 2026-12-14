/* 像素小城 · 界面（DOM）
 * 顶栏、时间轴、镇上动态、检视面板、提示词查看、行情条、公告提示。
 */
(function () {
  'use strict';
  const $ = (s, r) => (r || document).querySelector(s);
  function h(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    if (attrs) for (const k in attrs) { const v = attrs[k]; if (v == null || v === false) continue; if (k === 'class') e.className = v; else if (k === 'style' && typeof v === 'object') Object.assign(e.style, v); else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else e.setAttribute(k, v === true ? '' : v); }
    for (const c of kids.flat(9)) if (c != null && c !== false) e.append(c.nodeType ? c : document.createTextNode(String(c)));
    return e;
  }
  const money = (v) => v == null ? '—' : '¥' + Math.round(v).toLocaleString('zh-CN');
  const pct = (x) => (x >= 0 ? '+' : '') + (x * 100).toFixed(2) + '%';
  const MODEL = { 'qwen4-35b-a3b': '千问4 本地', 'gpt-5-nano': 'GPT-5 nano', 'gpt-5.4-nano': 'GPT-5.4 nano', 'gpt-5-mini': 'GPT-5 mini', 'glm-5.3-flash': '智谱 GLM-5.3', 'glm-4.5-air': '智谱 GLM-4.5', 'mimo-v2.6-flash': '小米 MiMo', 'deepseek-flash': 'DeepSeek', 'kimi': 'Kimi', 'kimi-k2': 'Kimi' };
  const GROUP_COLOR = { director: '#4a5170', manager: '#3b6ea8', investor: '#c98a1c', resident: '#5f8a6a', worker: '#d9772f', media: '#c0392b', fund: '#1f3b5a', official: '#5a6b52', system: '#777' };

  function UI(app) {
    this.app = app;
    const { feed, cfg } = app;
    this.feed = feed;
    this.groupLabel = (g) => (cfg.looks[g] || {}).label || g;
    this.buildTop(); this.buildTimeline(); this.buildFeedList(); this.buildTicker(); this.buildInspector(); this.buildModal();
    this.toastBox = $('#toasts');
  }
  const U = UI.prototype;

  // ---------- 顶栏 ----------
  U.buildTop = function () {
    const app = this.app, f = this.feed;
    const top = $('#top');
    this.clockEl = h('div', { class: 'clock' }, h('b', { class: 'day' }), h('span', { class: 'week' }), h('b', { class: 'hm' }));
    this.phaseEl = h('div', { class: 'phase' });
    this.icons = Art.icons();
    this.wxEl = h('div', { class: 'weather' }, h('img', { class: 'wi' }), h('b', { class: 'wd' }), h('span', { class: 'wt' }), h('span', { class: 'wc' }));
    if (!f.env) this.wxEl.style.display = 'none';
    // AI 计数：到这一刻为止 AI 做了多少次决定、花了多少钱
    this.aiEl = h('div', { class: 'ai', title: '' }, h('span', { class: 'lab' }, '到此刻 AI 决定'), h('b', { class: 'n' }), h('span', { class: 'lab' }, '花费'), h('b', { class: 'c' }));
    const th = f.events.filter(e => e.type === 'think' && !e.auto);
    this.aiT = th.map(e => e.t); this.aiCost = []; this.aiModel = th.map(e => e.model || '未知'); let acc = 0; th.forEach(e => { acc += e.cost || 0; this.aiCost.push(acc); });
    this.aiEl.addEventListener('mouseenter', () => this.aiTip());
    // 播放
    this.playBtn = h('button', { class: 'play', title: '播放 / 暂停（空格）', onclick: () => { app.playing = !app.playing; if (app.tour) app.tour.held = false; this.syncTop(); } }, '❚❚');
    this.SPEEDS = [10, 60, 300, 1800, 7200];
    this.speedBtn = h('button', { class: 'speed', title: '点一下换速度（数字键 1–5）', onclick: () => { const k = this.SPEEDS.indexOf(app.speed); app.setSpeed(this.SPEEDS[(k + 1) % this.SPEEDS.length]); } }, '×60');
    this.effBadge = h('span', { class: 'eff' });
    this.tourBtn = h('button', { class: 'toggle tourbtn', title: '按章节导览（→ / 翻页笔翻章，Esc 退出）', onclick: () => { if (app.tour.active) app.tour.stop(); else app.tour.go(0); this.syncTop(); } }, '导览');
    this.detailBtn = h('button', { class: 'toggle', title: '展开镇上动态和行情', onclick: () => { document.body.classList.toggle('detail'); this.syncTop(); } }, '细看');
    // 设置菜单
    const tog = (key, lab, tip) => { const b = h('button', { class: 'toggle', title: tip, onclick: () => { app.r.opt[key] = !app.r.opt[key]; b.classList.toggle('on', app.r.opt[key]); } }, lab); b.classList.toggle('on', app.r.opt[key]); return b; };
    this.skipBtn = h('button', { class: 'toggle', title: '没事发生的时候自动快进（夜里、空档）', onclick: () => { app.skipIdle = !app.skipIdle; this.syncTop(); } }, '空档快进');
    const menu = h('div', { class: 'setmenu' },
      h('div', { class: 'row' }, tog('bubbles', '想法气泡', '小人头上冒他刚才的想法'), tog('money', '钱流', '工资、账单的金币'), tog('labels', '楼名', '楼上的名牌'), tog('cars', '车流', '装饰车流（没有人开的车）'), this.skipBtn),
      h('div', { class: 'row' }, h('button', { onclick: () => { document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen(); } }, '全屏'), h('button', { onclick: () => app.showTitle() }, '回到开场'), h('button', { onclick: () => this.help(true) }, '说明和图例')),
    );
    const setBox = h('div', { class: 'setbox' }, h('button', { class: 'gear', title: '设置' }, '⚙'), menu);
    setBox.querySelector('.gear').addEventListener('click', (e) => { e.stopPropagation(); setBox.classList.toggle('open'); });
    document.addEventListener('click', (e) => { if (!setBox.contains(e.target)) setBox.classList.remove('open'); });
    top.append(
      this.runPicker(),
      this.clockEl, this.wxEl, this.phaseEl,
      h('div', { class: 'grow' }),
      this.aiEl,
      this.playBtn, this.speedBtn, this.effBadge, this.tourBtn, this.detailBtn, setBox,
    );
  };
  U.aiAt = function (t) {
    let lo = 0, hi = this.aiT.length; while (lo < hi) { const m = (lo + hi) >> 1; if (this.aiT[m] <= t) lo = m + 1; else hi = m; }
    return { n: lo, cost: lo ? this.aiCost[lo - 1] : 0 };
  };
  U.aiTip = function () {
    const t = this.app.t, k = this.aiAt(t).n, by = {};
    const th = this.feed.events.filter(e => e.type === 'think' && !e.auto && e.t <= t);
    th.forEach(e => { const m = e.model || '未知'; by[m] = by[m] || { n: 0, c: 0 }; by[m].n++; by[m].c += e.cost || 0; });
    const lines = Object.keys(by).sort((a, b) => by[b].n - by[a].n).map(m => (MODEL[m] || m) + '：' + by[m].n.toLocaleString() + ' 次' + (by[m].c ? '，¥' + by[m].c.toFixed(2) : '（本地，不花钱）'));
    this.aiEl.title = '到这一刻为止，AI 一共做了 ' + k.toLocaleString() + ' 次决定（每个气泡都是一次）\n' + lines.join('\n') + '\n\n全部读自这次运行的记录；花费按各家模型的实际计费。';
  };
  // 左上角：换一次运行（读 data/runs.js）
  U.runPicker = function () {
    const f = this.feed, runs = window.TOWN_RUNS || [];
    const cur = new URLSearchParams(location.search).get('run') || f.meta.id;
    const box = h('div', { class: 'brand' + (runs.length > 1 ? ' pick' : '') }, h('b', null, '像素小城'), h('span', null, (f.meta.title || f.meta.id) + (runs.length > 1 ? ' ▾' : '')));
    if (runs.length > 1) {
      const menu = h('div', { class: 'runmenu' });
      runs.forEach(r => menu.append(h('a', { class: r.id === cur ? 'on' : '', href: '?run=' + encodeURIComponent(r.id) }, h('b', null, r.title), h('small', null, r.days + ' 天' + (r.weather ? ' · 有天气' : '') + (r.desc ? ' · ' + r.desc : '')))));
      box.append(menu);
      box.addEventListener('click', (e) => { if (e.target.closest('a')) return; box.classList.toggle('open'); });
      document.addEventListener('click', (e) => { if (!box.contains(e.target)) box.classList.remove('open'); });
    }
    return box;
  };
  U.syncTop = function () {
    const app = this.app;
    this.playBtn.textContent = app.playing ? '❚❚' : '▶';
    this.playBtn.classList.toggle('on', !app.playing);
    this.speedBtn.textContent = '×' + app.speed;
    this.skipBtn.classList.toggle('on', app.skipIdle);
    this.tourBtn.classList.toggle('on', !!(app.tour && app.tour.active));
    this.detailBtn.classList.toggle('on', document.body.classList.contains('detail'));
  };
  U.tick = function (t, effSpeed) {
    const c = this.feed.clock(t);
    const [d, w, hm] = this.clockEl.children;
    d.textContent = c.label; w.textContent = c.week; hm.textContent = c.hm;
    let ph = '';
    const f = this.feed;
    if (f.tradingDay(c.day)) ph = c.min < 555 ? '今天开市 · 09:15 集合竞价' : c.min < 900 ? '交易中' : '今天已收市';
    else if (f.meta.tradingFromDay != null && c.day < f.meta.tradingFromDay) ph = '公司经营期 · 第 ' + (f.meta.tradingFromDay + 1) + ' 天开市';
    else ph = c.weekend ? '周末' : '';
    this.phaseEl.textContent = ph;
    this.updateWeather(t);
    this.effBadge.textContent = this.app.playing && effSpeed > this.app.speed * 1.5 ? '快进 ×' + Math.round(effSpeed) : '';
    this.drawTimeline(t);
    const ai = this.aiAt(t);
    if (this._aiN !== ai.n) { this._aiN = ai.n; this.aiEl.querySelector('.n').textContent = ai.n.toLocaleString(); this.aiEl.querySelector('.c').textContent = '¥' + ai.cost.toFixed(2); }
    const c2 = this.feed.clock(t);
    document.body.classList.toggle('market', this.feed.tradingDay(c2.day) && c2.min >= 540 && c2.min <= 960);
    if ((this._tk = (this._tk || 0) + 1) % 15 === 0) { this.updateTicker(t); if (this.cur) this.refreshInspector(false); }
  };

  // ---------- 天气卡 ----------
  U.iconURL = function (k) { this._iu = this._iu || {}; if (!this._iu[k] && this.icons[k]) this._iu[k] = this.icons[k].toDataURL(); return this._iu[k]; };
  U.updateWeather = function (t) {
    const w = this.feed.weather(t); if (!w) return;
    const night = this.app.r.light && this.app.r.light.night > 0.5;
    const key = w.date + ':' + (night ? 'n' : 'd');
    if (this._wxKey === key) return; this._wxKey = key;
    const icon = w.precip ? (w.precip.kind === 'snow' ? 'snow' : 'rain') : w.heat ? 'hot' : w.cold ? 'cold' : night ? 'moon' : 'sun';
    const [img, d, tt, cc] = this.wxEl.children;
    img.src = this.iconURL(icon);
    d.textContent = w.date;
    tt.textContent = Math.round(w.temp) + '°';
    const chips = [];
    if (w.heat) chips.push(['热浪', 'hot']);
    if (w.cold) chips.push(['寒潮', 'cold']);
    if (w.precip) chips.push([w.precip.kind === 'snow' ? '大雪' : '大风大雨', 'rain']);
    if (w.flu) chips.push([['', '流感提示', '流感流行', '流感高发'][w.flu], 'flu']);
    if (w.festival) chips.push([w.festival, 'fest']); else if (w.aheadName) chips.push([w.aheadName + '还有 ' + w.aheadDays + ' 天', 'ahead']);
    cc.textContent = '';
    chips.forEach(([txt, cls]) => cc.append(h('span', { class: 'chip ' + cls }, txt)));
    const word = (v, lo, hi, a, b, c) => v < lo ? a : v > hi ? c : b;
    const ck = this.feed.env.checked;
    this.wxEl.title = [
      w.date + '，气温约 ' + w.temp.toFixed(1) + ' 度（这个季节平常 ' + w.base.toFixed(0) + ' 度）',
      w.flu ? '流感通报：' + ['', '提示', '流行', '高发'][w.flu] : '没有流感通报',
      '消费信心：' + word(w.conf, 0.98, 1.03, '偏弱', '平稳', '偏强') + '（' + w.conf.toFixed(2) + '）',
      '镇外的生意：' + word(w.outside, 0.93, 1.07, '偏淡', '和平常差不多', '偏旺'),
      'AI 风潮：' + word(w.ai, 0.5, 0.9, '平常', '升温', '很热') + '　减肥风潮：' + word(w.diet, 0.2, 0.5, '平常', '有点热', '很热'),
      '',
      '来源：' + (this.feed.env.source || '') + (ck && ck.days ? '；和运行记录里居民看到的公开消息核对 ' + ck.days + ' 天，' + (ck.mismatch ? '有 ' + ck.mismatch + ' 天不一致' : '全部一致') : '；这次运行的记录里没有居民看到的公开消息可核对（同一套公式在第七版完整运行里核对一致）'),
    ].join('\n');
  };

  // ---------- 时间轴 ----------
  U.buildTimeline = function () {
    const f = this.feed, app = this.app;
    const wrap = $('#timeline');
    this.tl = h('canvas', { title: '时间轴：拖动跳到任意时刻。\n蓝柱 = 每小时 AI 做了多少决定　橙线 = 气温\n橙色块 = 热浪　蓝色块 = 寒潮　红底 = 开市的日子　编号竖线 = 导览章节\n（导览时只显示章节）' }); wrap.append(this.tl);
    this.moments = h('div', { class: 'moments' });
    wrap.prepend(this.moments);
    this.caption = h('div', { class: 'caption' });
    document.body.append(this.caption);
    this.hero = h('div', { class: 'hero' });
    document.body.append(this.hero);
    this.hist = f.histogram(3600000);
    let drag = false;
    const seekAt = (e) => { const r = this.tl.getBoundingClientRect(); const k = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)); app.seek(k * f.end, 'user'); };
    this.tl.addEventListener('pointerdown', e => { drag = true; this.tl.setPointerCapture(e.pointerId); seekAt(e); });
    this.tl.addEventListener('pointermove', e => { if (drag) seekAt(e); const r = this.tl.getBoundingClientRect(); this._tlHover = (e.clientX - r.left) / r.width; });
    this.tl.addEventListener('pointerleave', () => this._tlHover = null);
    this.tl.addEventListener('pointerup', () => drag = false);
  };
  // 章节按钮（导览）+ 更多时刻
  U.buildChapters = function () {
    const app = this.app, f = this.feed, chs = app.tour.chapters;
    this.moments.textContent = '';
    this.moments.append(h('span', { class: 'lab' }, '导览'));
    this.chBtns = chs.map((c, i) => { const b = h('button', { class: 'ch', title: f.clock(c.t0).label + ' ' + f.clock(c.t0).hm, onclick: () => app.tour.go(i) }, h('i', null, String(i + 1)), c.title); this.moments.append(b); return b; });
    const more = h('div', { class: 'more' }, h('button', { class: 'm' }, '更多时刻 ▾'));
    const list = h('div', { class: 'morelist' });
    f.moments().forEach(m => list.append(h('button', { class: 'm ' + m.kind, onclick: () => { app.tour.stop(); app.seek(m.t - 2 * 60000, true); more.classList.remove('open'); } }, h('small', null, f.clock(m.t).label + ' ' + f.clock(m.t).hm), m.label)));
    more.append(list);
    more.querySelector('button').addEventListener('click', (e) => { e.stopPropagation(); more.classList.toggle('open'); });
    document.addEventListener('click', (e) => { if (!more.contains(e.target)) more.classList.remove('open'); });
    this.moments.append(more);
  };
  // 字幕条 + 主角卡
  U.showChapter = function (c, i, n) {
    this.chBtns && this.chBtns.forEach((b, k) => b.classList.toggle('on', c && k === i));
    document.body.classList.toggle('touring', !!c);
    this.closeRecap();
    if (!c) { this.caption.classList.remove('show'); this.hero.classList.remove('show'); return; }
    if (c.recap) { this.caption.classList.remove('show'); this.hero.classList.remove('show'); this.showRecap(); return; }
    this.caption.textContent = '';
    this.caption.append(h('div', { class: 'ct' }, h('i', null, (i + 1) + ' / ' + n), c.title), h('div', { class: 'cb' }, c.caption), h('div', { class: 'held' }, '按 → 或翻页笔看下一章'));
    this.caption.classList.add('show'); this.caption.classList.remove('isheld');
    if (c.follow) this.showHero(c.follow); else this.hero.classList.remove('show');
  };
  U.chapterHeld = function (on) { this.caption.classList.toggle('isheld', on); };
  U.showHero = function (pid) {
    const f = this.feed, p = f.person[pid], s = this.app.sim.byId[pid]; if (!p) return;
    const cv = document.createElement('canvas'); cv.width = 48; cv.height = 88; const g = cv.getContext('2d'); g.imageSmoothingEnabled = false;
    g.drawImage(s.sheet.cv, 0, 0, 6, 11, 0, 0, 48, 88);
    const org = p.org ? f.org[p.org] : p.employer ? f.org[p.employer] : null;
    const pf = p.profile || {};
    const line = pf['投资风格'] ? '投资风格：' + pf['投资风格'] : pf['职业'] ? pf['职业'] + (pf['家庭'] ? '，' + pf['家庭'] : '') : (p.title || p.kind) + (org ? ' · ' + org.name : '');
    const n = (f.byPerson[pid] || []).filter(e => e.type === 'think' && !e.auto).length;
    this.hero.textContent = '';
    this.hero.append(cv, h('div', { class: 'hi' },
      h('div', { class: 'hn' }, h('b', null, p.name), h('span', { class: 'chip', style: { background: GROUP_COLOR[p.group] } }, this.groupLabel(p.group))),
      h('div', { class: 'hl' }, line),
      h('div', { class: 'hm' }, '由 AI 模型「' + (MODEL[p.model] || p.model || '') + '」扮演 · 全程做了 ' + n + ' 次决定'),
      h('button', { class: 'small', onclick: () => this.app.select({ type: 'p', id: pid }, false) }, '看他所有的决定')));
    this.hero.classList.add('show');
  };
  // 结局卡
  U.showRecap = function () {
    const R = this.app.tour.recap();
    const box = h('div', { class: 'recap' });
    const big = (n, lab) => h('div', { class: 'big' }, h('b', null, n), h('span', null, lab));
    const models = Object.keys(R.models).sort((a, b) => R.models[b].n - R.models[a].n);
    const mx = Math.max(...models.map(m => R.models[m].n));
    box.append(
      h('h2', null, '这一次运行（全程）'),
      h('div', { class: 'bigs' }, big(R.people, '个 AI 居民'), big(R.days, '天'), big(R.decisions.toLocaleString(), '次 AI 决定'), big('¥' + R.cost.toFixed(2), 'AI 花费'), R.orders ? big(R.orders, '张买卖委托') : null, R.orders ? big(R.trades, '笔成交') : big(R.rejected.toLocaleString(), '次被世界拒绝')),
      h('div', { class: 'cols' },
        h('div', null, h('h3', null, '哪些模型在扮演他们'), ...models.map(m => h('div', { class: 'bar' }, h('span', { class: 'bl' }, MODEL[m] || m), h('span', { class: 'bv', style: { width: Math.max(4, R.models[m].n / mx * 180) + 'px' } }), h('span', { class: 'bn' }, R.models[m].n + ' 次' + (R.models[m].cost ? ' · ¥' + R.models[m].cost.toFixed(2) : ' · 本地'))))),
        h('div', null, h('h3', null, '最忙的三个人'), ...R.top.map(x => h('div', { class: 'who' }, h('b', null, x.name), ' ', this.groupLabel(x.p.group) + (x.p.org && this.feed.org[x.p.org] ? ' · ' + this.feed.org[x.p.org].name : ''), h('span', { class: 'dim' }, ' ' + x.n + ' 次'))),
          R.best ? [h('h3', null, '现金涨得最多的公司'), h('div', { class: 'who' }, h('b', null, R.best.name), ' 账上现金 ¥' + Math.round(R.best.from).toLocaleString() + ' → ¥' + Math.round(R.best.to).toLocaleString(), h('span', { class: R.best.dv >= 0 ? 'up' : 'down' }, '（' + (R.best.dv >= 0 ? '+' : '') + '¥' + Math.round(R.best.dv).toLocaleString() + '）'))] : null,
          R.wall ? h('div', { class: 'dim', style: { marginTop: '10px' } }, '这 ' + R.days + ' 天在电脑上实际跑了 ' + (R.wall / 3600).toFixed(1) + ' 小时') : null)),
      h('div', { class: 'foot' }, '全部读自这次运行的记录；运行过程中没有人替他们做决定。按 Esc 回到自由浏览。'),
    );
    this.recapEl = box; document.body.append(box);
  };
  U.closeRecap = function () { if (this.recapEl) { this.recapEl.remove(); this.recapEl = null; } };
  U.drawTimeline = function (t) {
    const cv = this.tl, f = this.feed, d = window.devicePixelRatio || 1;
    const W = cv.clientWidth, H = cv.clientHeight;
    if (cv.width !== Math.round(W * d)) { cv.width = Math.round(W * d); cv.height = Math.round(H * d); }
    const g = cv.getContext('2d'); g.setTransform(d, 0, 0, d, 0, 0);
    g.clearRect(0, 0, W, H);
    const end = f.end, X = (tt) => tt / end * W, DAY = f.dayMs;
    const days = Math.ceil(end / DAY);
    for (let k = 0; k < days; k++) {
      const c = f.clock(k * DAY);
      g.fillStyle = f.tradingDay(k) ? 'rgba(224,68,60,0.18)' : c.weekend ? 'rgba(255,255,255,0.03)' : 'rgba(255,255,255,0.07)';
      g.fillRect(X(k * DAY) + 0.5, 0, X(DAY) - 1, H);
      // 夜里压暗
      g.fillStyle = 'rgba(0,0,0,0.22)'; g.fillRect(X(k * DAY), 0, X(DAY * 0.27), H); g.fillRect(X(k * DAY + DAY * 0.9), 0, X(DAY * 0.1), H);
    }
    const touring = this.app.tour && this.app.tour.active;
    const mx = Math.max(1, ...this.hist);
    g.fillStyle = '#7fb6d6';
    if (!touring) for (let i = 0; i < this.hist.length; i++) { const v = this.hist[i]; if (!v) continue; const hh = Math.max(1, Math.sqrt(v / mx) * (H - 14)); g.fillRect(X(i * 3600000), H - hh, Math.max(1, X(3600000)), hh); }
    g.font = '12px FusionPixel, sans-serif'; g.fillStyle = 'rgba(255,255,255,0.55)'; g.textBaseline = 'top';
    for (let k = 0; k < days; k++) if (k === 0 || (k + 1) % 5 === 0 || f.tradingDay(k) && !f.tradingDay(k - 1)) g.fillText(String(k + 1), X(k * DAY) + 2, 1);
    // 天气：热浪 / 寒潮 / 流感色带、气温曲线、节庆、大风雨
    if (f.env && !touring) {
      const ds = f.env.days.slice(0, days + 1);
      ds.forEach(x => {
        const x0 = X(x.d * DAY), w = X(DAY);
        if (x.wave === 1) { g.fillStyle = 'rgba(255,140,60,0.28)'; g.fillRect(x0, 0, w, H); }
        if (x.wave === -1) { g.fillStyle = 'rgba(100,170,255,0.28)'; g.fillRect(x0, 0, w, H); }
        if (x.flu > 0.05) { g.fillStyle = 'rgba(150,220,110,' + Math.min(0.6, x.flu) + ')'; g.fillRect(x0, H - 4, w, 4); }
        if (x.storm > 0) { g.fillStyle = '#9fd2ff'; g.fillRect(x0 + w / 2 - 1, 14, 2, 4); g.fillRect(x0 + w / 2 - 2, 16, 4, 2); }
        const prev = x.d > 0 ? f.envDay(x.d - 1) : null;
        if (x.festival && (!prev || prev.festival !== x.festival)) { g.fillStyle = '#ff6b5c'; g.fillRect(x0 + 1, 13, 3, 4); g.fillStyle = '#f6c945'; g.fillRect(x0 + 2, 17, 1, 1); g.fillStyle = 'rgba(255,200,170,0.95)'; g.fillText(x.festival, x0 + 6, 12); }
      });
      const temps = ds.map(x => x.temp), tmin = Math.min(...temps) - 2, tmax = Math.max(...temps) + 2;
      const Y = (v) => 20 + (1 - (v - tmin) / (tmax - tmin || 1)) * (H - 30);
      g.strokeStyle = 'rgba(255,190,120,0.85)'; g.lineWidth = 1.5; g.beginPath();
      ds.forEach((x, i) => { const xx = X(x.d * DAY + DAY / 2), yy = Y(x.temp); if (i) g.lineTo(xx, yy); else g.moveTo(xx, yy); });
      g.stroke();
      g.fillStyle = 'rgba(255,190,120,0.85)'; g.fillText(Math.round(tmax - 2) + '°', W - 28, 19); g.fillText(Math.round(tmin + 2) + '°', W - 28, H - 18);
    }
    if (this.app.tour) this.app.tour.chapters.forEach((c, i) => { const x = Math.round(X(c.t0)); g.fillStyle = this.app.tour.active && this.app.tour.i === i ? '#ffe36b' : '#c9d4ff'; g.fillRect(x - 1, 0, 3, H); g.fillStyle = '#141824'; g.fillRect(x + 2, 1, 12, 12); g.fillStyle = '#c9d4ff'; g.fillText(String(i + 1), x + 4, 1); });
    const x = Math.round(X(t));
    g.fillStyle = '#ffe36b'; g.fillRect(x - 1, 0, 3, H);
    if (this._tlHover != null) { const tt = this._tlHover * end, c = f.clock(tt); const s = c.label + ' ' + c.hm; const tw = g.measureText(s).width; const hx = Math.min(W - tw - 8, Math.max(0, this._tlHover * W - tw / 2)); g.fillStyle = 'rgba(15,18,28,0.9)'; g.fillRect(hx, H - 16, tw + 8, 15); g.fillStyle = '#fff'; g.fillText(s, hx + 4, H - 15); }
  };

  // ---------- 镇上动态 ----------
  U.buildFeedList = function () {
    const box = $('#feed');
    this.feedHead = h('div', { class: 'head' }, h('b', null, '镇上动态'), h('span', { class: 'dim' }, '点一条看是谁'));
    this.feedFilter = 'all';
    const fl = h('div', { class: 'filters' });
    [['all', '全部'], ['think', '想法'], ['mkt', '交易'], ['doc', '公告'], ['gov', '董事会']].forEach(([k, lab]) => fl.append(h('button', { class: k === 'all' ? 'on' : '', onclick: (e) => { this.feedFilter = k; [...fl.children].forEach(c => c.classList.remove('on')); e.target.classList.add('on'); this.rebuildFeed(); } }, lab)));
    this.feedList = h('div', { class: 'list' });
    box.append(this.feedHead, fl, this.feedList);
    this.feedItems = [];
  };
  U.cat = function (e) {
    if (e.type === 'trade' || e.type === 'order' || (e.type === 'think' && /^personal\.order/.test(e.tool || ''))) return 'mkt';
    if (e.type === 'doc') return 'doc';
    if (e.type === 'think' && /^board\.|^periodic\./.test(e.tool || '')) return 'gov';
    return 'think';
  };
  U.feedable = function (e) {
    if (e.type === 'think') return !e.auto && e.tool !== 'role.reading.start';
    return e.type === 'trade' || e.type === 'doc';
  };
  U.pushFeed = function (e) {
    if (!this.feedable(e)) return;
    this.feedItems.push(e);
    if (this.feedItems.length > 400) this.feedItems.splice(0, 100);
    if (this.feedFilter !== 'all' && this.cat(e) !== this.feedFilter) return;
    this.feedList.prepend(this.feedRow(e));
    while (this.feedList.children.length > 120) this.feedList.lastChild.remove();
  };
  U.rebuildFeed = function () {
    this.feedList.textContent = '';
    this.feedItems.filter(e => this.feedFilter === 'all' || this.cat(e) === this.feedFilter).slice(-120).reverse().forEach(e => this.feedList.append(this.feedRow(e)));
  };
  U.resetFeed = function (t) {
    // 拖动时间轴后：把这一刻之前最近的 80 条补上
    const f = this.feed, k = f.indexAt(t + 1);
    this.feedItems = [];
    for (let i = k - 1; i >= 0 && this.feedItems.length < 160; i--) if (this.feedable(f.events[i])) this.feedItems.unshift(f.events[i]);
    this.rebuildFeed();
  };
  U.who = function (pid) { const p = this.feed.person[pid]; return p ? p.name : pid; };
  U.feedRow = function (e) {
    const f = this.feed, c = f.clock(e.t);
    let icon = '·', main = '', sub = '', color = '#9fb3c8', click = null;
    if (e.type === 'think') {
      const p = f.person[e.who] || {};
      color = GROUP_COLOR[p.group] || '#9fb3c8';
      main = h('span', null, h('b', { style: { color } }, p.name || e.who), ' ', h('span', { class: 'tag' }, e.label + (e.symbol ? ' ' + e.symbol : '')), e.ok ? '' : h('span', { class: 'bad' }, ' 被拒'));
      sub = this.app.text.clean(e.text);
      icon = { mkt: '◆', gov: '■', think: '●' }[this.cat(e)];
      click = () => this.app.select({ type: 'p', id: e.who }, true, e);
    } else if (e.type === 'trade') {
      icon = '✦'; color = '#ff6b5c';
      main = h('span', null, h('b', { style: { color } }, '成交 ' + e.symbol), ' ', e.price.toFixed(2) + ' × ' + e.qty);
      sub = '买 ' + this.who(e.buyer) + ' ← 卖 ' + this.who(e.seller);
      click = () => this.app.select({ type: 'b', id: this.app.city.placeB.exchange }, true);
    } else if (e.type === 'doc') {
      icon = '▤'; color = '#f6c945';
      main = h('b', { style: { color } }, e.title.replace(/（EXP）/g, ''));
      sub = (e.body || '').replace(/\s+/g, ' ').slice(0, 80);
      click = () => { if (e.org) this.app.select({ type: 'b', id: this.app.city.orgB[e.org] }, true); this.showDoc(e); };
    }
    return h('div', { class: 'row', onclick: click }, h('span', { class: 'ic', style: { color } }, icon), h('div', { class: 'tx' }, h('div', { class: 'l1' }, h('span', { class: 'tm' }, (c.day + 1) + '日 ' + c.hm), ' ', main), sub ? h('div', { class: 'l2' }, sub) : null));
  };

  // ---------- 行情条 ----------
  U.buildTicker = function () {
    const box = $('#ticker');
    this.tickRows = {};
    const syms = this.feed.orgs.filter(o => o.symbol && o.listed !== false);
    box.append(h('div', { class: 'head', title: '点一下收起 / 展开', onclick: () => box.classList.toggle('min') }, h('b', null, '行情'), h('span', { class: 'dim', id: 'tickstate' }), h('span', { class: 'dim', style: { marginLeft: 'auto' } }, '红涨绿跌')));
    const list = h('div', { class: 'list' });
    syms.forEach(o => {
      const r = h('div', { class: 'tk', onclick: () => this.app.select({ type: 'b', id: this.app.city.orgB[o.id] }, true) }, h('span', { class: 'n' }, o.name), h('span', { class: 's' }, o.symbol), h('span', { class: 'p' }), h('span', { class: 'c' }));
      this.tickRows[o.symbol] = r; list.append(r);
    });
    box.append(list);
  };
  U.updateTicker = function (t) {
    const f = this.feed, c = f.clock(t);
    const st = $('#tickstate');
    st.textContent = f.tradingDay(c.day) ? (c.min < 555 ? '待开盘' : c.min <= 900 ? '交易中' : '已收市') : (f.meta.tradingFromDay != null && c.day < f.meta.tradingFromDay ? '未开市' : '休市');
    for (const sym in this.tickRows) {
      const p = f.priceAt(sym, t), r = this.tickRows[sym];
      const ch = p.ref ? (p.price - p.ref) / p.ref : 0;
      r.children[2].textContent = p.price != null ? p.price.toFixed(2) : '—';
      r.children[3].textContent = p.n ? pct(ch) : '—';
      r.className = 'tk ' + (!p.n ? 'flat' : ch > 0.00001 ? 'up' : ch < -0.00001 ? 'down' : 'flat');
      if (p.n && r._n !== p.n) { r.classList.add('flash'); setTimeout(() => r.classList.remove('flash'), 500); }
      r._n = p.n;
    }
  };

  // ---------- 检视面板 ----------
  U.buildInspector = function () {
    this.ins = $('#inspector');
    this.insBody = h('div', { class: 'body' });
    this.ins.append(h('button', { class: 'close', title: '关掉（Esc）', onclick: () => this.app.select(null) }, '×'), this.insBody);
  };
  U.show = function (sel, focusEvent) {
    this.cur = sel; this.focusEvent = focusEvent || null;
    this.ins.classList.toggle('open', !!sel);
    if (sel) this.refreshInspector(true);
  };
  U.refreshInspector = function (full) {
    const sel = this.cur; if (!sel) return;
    const key = this.insKey(sel);
    if (!full && this._insKey === key) return;
    this._insKey = key;
    const scroll = this.insBody.scrollTop;
    this.insBody.textContent = '';
    if (sel.type === 'p') this.personView(sel.id); else this.buildingView(sel.id);
    if (!full) this.insBody.scrollTop = scroll;
  };
  U.insKey = function (sel) {
    const app = this.app, f = this.feed, t = app.t;
    if (sel.type === 'p') {
      const s = app.sim.byId[sel.id], L = f.byPerson[sel.id] || [];
      let n = 0; for (const e of L) { if (e.t > t) break; n++; }
      const c = f.cashAt('person', sel.id, t);
      return 'p' + sel.id + ':' + n + ':' + (s ? this.where(s) : '') + ':' + (c ? c.k : '') + ':' + (app.r.follow ? app.r.follow.id : '');
    }
    const b = app.city.buildings[sel.id];
    let inside = 0; for (const s of app.sim.people) if (s._st && (s._st.inside === sel.id || s._st.inPark === sel.id)) inside++;
    let n = 0; (b.orgs || []).forEach(o => { for (const e of (f.byOrg[o] || [])) { if (e.t > t) break; n++; } });
    const px = (b.orgs || []).map(o => f.org[o] && f.org[o].symbol ? f.priceAt(f.org[o].symbol, t).n : '').join(',');
    return 'b' + sel.id + ':' + inside + ':' + n + ':' + px + ':' + app.snapIndex(t);
  };
  U.where = function (s) {
    const st = s._st; const B = this.app.city.buildings;
    if (!st) return '';
    if (st.hidden) return '—';
    if (st.vehicle != null) return '开着车在路上（' + ({ taxi: '出租车', bus: '公交', van: '快递车' }[this.app.sim.vehicles[st.vehicle].kind]) + '）';
    if (st.x != null && st.inPark != null) return '在中央公园溜达';
    if (st.x != null) return '在路上，去' + (B[st.to] ? B[st.to].name : '');
    const b = B[st.inside]; if (!b) return '';
    const home = b.id === s.home;
    return (home ? '在家（' + b.name + '）' : '在' + b.name) + (st.why === 'event' ? '（这会儿在这儿办事）' : '');
  };
  U.personView = function (pid) {
    const app = this.app, f = this.feed, p = f.person[pid], s = app.sim.byId[pid], t = app.t;
    if (!p) return;
    const B = app.city.buildings;
    const body = this.insBody;
    const org = p.org ? f.org[p.org] : null, emp = p.employer ? f.org[p.employer] : null;
    body.append(
      h('div', { class: 'title' }, h('span', { class: 'chip', style: { background: GROUP_COLOR[p.group] } }, this.groupLabel(p.group)), h('h2', null, p.name), p.model ? h('span', { class: 'model' }, MODEL[p.model] || p.model) : null),
      h('div', { class: 'actions' },
        h('button', { onclick: () => { app.r.follow = app.r.follow && app.r.follow.id === pid ? null : { type: 'p', id: pid }; this.refreshInspector(true); } }, app.r.follow && app.r.follow.id === pid ? '停止跟随' : '镜头跟着他'),
        h('button', { onclick: () => app.focusSel() }, '看他在哪')),
      kv([
        ['身份', [p.kind, p.title && p.title !== p.kind ? ' · ' + p.title : '', org ? ' · ' + org.name : ''].join('')],
        emp ? ['工作', emp.name + ' ' + (p.job || '')] : p.job ? ['职业', p.job] : null,
        ['家', B[s.home] ? B[s.home].name : '—'],
        ['此刻', this.where(s) + ' ', h('span', { class: 'hint' }, '按作息推算')],
        p.freeTime ? ['能办私事', p.freeTime.map(r => fmtMin(r[0]) + '–' + fmtMin(r[1])).join('、')] : null,
      ]),
    );
    // 现金
    const cash = f.cashAt('person', pid, t);
    if (cash) {
      const ser = f.cashSeries('person', pid);
      body.append(h('div', { class: 'sec' }, h('h3', null, '家里现金 ', h('b', null, money(cash.v)), cash.prev != null ? h('span', { class: cash.v >= cash.prev ? 'up' : 'down' }, ' ' + (cash.v >= cash.prev ? '+' : '') + Math.round(cash.v - cash.prev)) : null, h('span', { class: 'hint' }, ' 每天一张快照')), spark(ser, t)));
    }
    const pf = p.profile || {};
    const prof = [['家庭', pf['家庭']], ['心愿', pf['心愿']], ['周薪', pf['周薪'] && pf['周薪'] + ' 元'], ['投资风格', pf['投资风格'] && (pf['投资风格'] + (pf['平时的做法'] ? '：' + pf['平时的做法'] : ''))], ['初步印象', Array.isArray(pf['开局时对几只股票的初步印象']) ? pf['开局时对几只股票的初步印象'].join('；') : null], ['储蓄打算', typeof pf['储蓄打算'] === 'string' ? pf['储蓄打算'] : null]].filter(x => x[1]);
    if (prof.length) body.append(h('details', { class: 'sec' }, h('summary', null, '人物设定'), kv(prof)));
    const nb = (p.notebook || []).filter(n => n.t <= t);
    if (nb.length) body.append(h('div', { class: 'sec' }, h('h3', null, '笔记本'), ...nb.slice(-4).reverse().map(n => h('div', { class: 'note' }, h('span', { class: 'tm' }, f.clock(n.t).label + ' ' + f.clock(n.t).hm + ' ' + (n.kind || '')), n.note))));
    // 想法
    const recent = f.recentOf(pid, t, 60).filter(e => e.type === 'think' || e.type === 'trade' || e.type === 'order');
    const sec = h('div', { class: 'sec' }, h('h3', null, '他最近的决定 ', h('span', { class: 'hint' }, '共 ' + (f.byPerson[pid] || []).filter(e => e.type === 'think' && e.t <= t).length + ' 次，点开看原话和提示词')));
    if (!recent.length) sec.append(h('div', { class: 'dim' }, '到这一刻还没有做过决定。'));
    recent.slice(0, 30).forEach(e => sec.append(this.decisionRow(e, this.focusEvent === e)));
    body.append(sec);
  };
  U.decisionRow = function (e, open) {
    const f = this.feed, c = f.clock(e.t);
    if (e.type === 'trade') return h('div', { class: 'dec trade' }, h('span', { class: 'tm' }, c.label + ' ' + c.hm), ' 成交 ' + e.symbol + ' ' + e.price.toFixed(2) + ' × ' + e.qty);
    if (e.type === 'order') return h('div', { class: 'dec order' }, h('span', { class: 'tm' }, c.label + ' ' + c.hm), ' 委托 #' + e.id + ' ' + (e.side === 'BUY' ? '买' : '卖') + ' ' + e.symbol + ' ' + (e.price != null ? e.price.toFixed(2) : '市价') + ' × ' + e.qty + ' → ' + ({ FILLED: '全部成交', CANCELLED: '已撤', PARTIAL: '部分成交', OPEN: '挂着' }[e.status] || e.status || ''));
    const d = h('details', { class: 'dec' + (e.ok ? '' : ' bad') + (e.auto ? ' auto' : '') });
    if (open) d.open = true;
    const clean = this.app.text.clean(e.text);
    d.append(h('summary', null, h('span', { class: 'tm' }, c.label + ' ' + c.hm), ' ', h('span', { class: 'tag' }, e.label + (e.act ? ' ' + (this.app.text.words[e.act] || e.act) : '') + (e.symbol ? ' ' + ((this.feed.orgs.find(o => o.symbol === e.symbol) || {}).name || e.symbol) : '')), e.ok ? '' : h('span', { class: 'bad' }, ' 被拒' + (e.reason ? '：' + (this.app.text.words[e.reason] || e.reason) : '')), h('div', { class: 'txt' }, clean)));
    const more = h('div', { class: 'more' }, kv([
      ['动作', (e.tool || '') + (e.act ? ' · ' + e.act : '')],
      e.model ? ['模型', (MODEL[e.model] || e.model) + (e.cost ? '，花费 ' + e.cost.toFixed(4) + ' 元' : '')] : null,
      clean !== e.text.replace(/^〔[^〕]*〕/, '') ? ['原话', h('span', { class: 'raw' }, e.text)] : null,
      e.note ? ['记进笔记本', e.note] : null,
      e.review ? ['下次再看', Math.round(e.review / 60000) + ' 分钟后'] : null,
      e.auto ? ['说明', '这是秘书代办的程序性动作，没有调模型'] : null,
    ]));
    if (e.prompt != null) more.append(h('button', { class: 'small', onclick: () => this.showPrompt(e) }, '看当时他看到了什么（提示词）'));
    d.append(more);
    return d;
  };
  U.buildingView = function (bid) {
    const app = this.app, f = this.feed, t = app.t, b = app.city.buildings[bid];
    if (!b) return;
    const body = this.insBody;
    const orgs = (b.orgs || []).map(id => f.org[id]).filter(Boolean);
    const inside = app.sim.people.filter(s => s._st && (s._st.inside === bid || s._st.inPark === bid));
    const kindName = { org: '机构', place: '公共场所', home: '住宅', park: '公园' }[b.kind] || '';
    body.append(h('div', { class: 'title' }, h('span', { class: 'chip' }, kindName), h('h2', null, b.name || '')));
    body.append(h('div', { class: 'actions' }, h('button', { onclick: () => app.focusSel() }, '镜头移过去')));
    orgs.forEach(o => {
      const st = f.orgState(o.id, t);
      const rows = [['类型', { company: '上市公司', fund: '基金', media: '媒体', agency: '机构', customer: '客户', market: '镇集市（结算中心）', exchange: '证券交易所' }[o.kind] || o.kind]];
      if (o.kind === 'company') rows.push(['状态', { stopped: '停业（本开局不经营、股票不上市）', idle: '还没开工（等董事会任命经理）', running: '经营中' }[st]]);
      if (o.symbol) {
        const p = f.priceAt(o.symbol, t);
        rows.push(['股票', o.symbol + '，' + (o.shares || 0).toLocaleString() + ' 股，参考价 ' + (o.ref || 0).toFixed(2)]);
        if (p.nAll) rows.push(['最新价', p.price.toFixed(2) + (p.n ? '（今天 ' + pct((p.price - p.ref) / p.ref) + '），今天 ' + p.n + ' 笔，' + p.vol.toLocaleString() + ' 股' : '（今天还没有成交；昨收 ' + p.ref.toFixed(2) + '）')]);
        if (p.nAll && p.listRef) rows.push(['上市以来', pct((p.price - p.listRef) / p.listRef) + '（和开局参考价 ' + p.listRef.toFixed(2) + ' 比）']);
      }
      if (o.aliases) rows.push(['人物资料里也叫', o.aliases.join('、')]);
      const sec = h('div', { class: 'sec' }, h('h3', null, o.name), kv(rows));
      const cash = f.cashAt('org', o.id, t);
      if (cash) sec.append(h('div', { class: 'cash' }, '账上现金 ', h('b', null, money(cash.v)), cash.prev != null ? h('span', { class: cash.v >= cash.prev ? 'up' : 'down' }, ' 比前一天 ' + (cash.v >= cash.prev ? '+' : '') + Math.round(cash.v - cash.prev)) : null), spark(f.cashSeries('org', o.id), t));
      if (o.symbol && f.trades[o.symbol]) sec.append(h('div', { class: 'hint' }, '成交价'), spark(f.priceSeries(o.symbol, t).map(x => [x.t, x.price]), t, true));
      // 相关的人
      const ppl = f.people.filter(p => p.org === o.id || p.employer === o.id);
      if (ppl.length) sec.append(h('div', { class: 'people' }, ...ppl.map(p => personChip(this, p))));
      // 最近的事
      const ev = f.recentOrg(o.id, t, 40).filter(e => e.type === 'doc' || (e.type === 'think' && !e.auto)).slice(0, 12);
      if (ev.length) { const box = h('div', { class: 'events' }); ev.forEach(e => box.append(e.type === 'doc' ? h('div', { class: 'dec doc', onclick: () => this.showDoc(e) }, h('span', { class: 'tm' }, f.clock(e.t).label + ' ' + f.clock(e.t).hm), ' ', e.title.replace(/（EXP）/g, '')) : (() => { const r = this.decisionRow(e); r.querySelector('summary').prepend(h('b', null, this.who(e.who) + ' ')); return r; })())); sec.append(h('h4', null, '最近的事'), box); }
      body.append(sec);
    });
    if (b.residents && b.residents.length) body.append(h('div', { class: 'sec' }, h('h3', null, '住在这里 ' + b.residents.length + ' 人'), h('div', { class: 'people' }, ...b.residents.map(id => personChip(this, f.person[id])))));
    body.append(h('div', { class: 'sec' }, h('h3', null, '此刻在里面 ' + inside.length + ' 人 ', h('span', { class: 'hint' }, '按作息推算')), inside.length ? h('div', { class: 'people' }, ...inside.map(s => personChip(this, s.p))) : h('div', { class: 'dim' }, '没人')));
  };
  function personChip(ui, p) { if (!p) return null; return h('button', { class: 'pchip', style: { borderColor: GROUP_COLOR[p.group] }, onclick: () => ui.app.select({ type: 'p', id: p.id }, true) }, p.name, h('small', null, ui.groupLabel(p.group))); }
  function fmtMin(m) { return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); }
  function kv(rows) { const dl = h('dl', { class: 'kv' }); rows.filter(Boolean).forEach(([k, ...v]) => dl.append(h('dt', null, k), h('dd', null, ...v))); return dl; }
  function spark(ser, t, isPrice) {
    if (!ser || ser.length < 2) return null;
    const W = 300, H = 46, ts = ser.map(x => x[0]), vs = ser.map(x => x[1]);
    const t0 = ts[0], t1 = Math.max(ts[ts.length - 1], t0 + 1), lo = Math.min(...vs), hi = Math.max(...vs), rg = hi - lo || 1;
    const X = (x) => (x - t0) / (t1 - t0) * (W - 4) + 2, Y = (v) => H - 4 - (v - lo) / rg * (H - 10);
    const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H); svg.setAttribute('class', 'spark');
    let d = '', dPast = '';
    ser.forEach((x, i) => { const s = (i ? 'L' : 'M') + X(x[0]).toFixed(1) + ' ' + Y(x[1]).toFixed(1); d += s; if (x[0] <= t) dPast += s; });
    const a = document.createElementNS(ns, 'path'); a.setAttribute('d', d); a.setAttribute('class', 'all'); svg.append(a);
    if (dPast) { const b = document.createElementNS(ns, 'path'); b.setAttribute('d', dPast); b.setAttribute('class', isPrice ? 'past price' : 'past'); svg.append(b); }
    if (t >= t0 && t <= t1) { const l = document.createElementNS(ns, 'line'); l.setAttribute('x1', X(t)); l.setAttribute('x2', X(t)); l.setAttribute('y1', 0); l.setAttribute('y2', H); l.setAttribute('class', 'now'); svg.append(l); }
    const lab = (txt, y) => { const e = document.createElementNS(ns, 'text'); e.setAttribute('x', W - 2); e.setAttribute('y', y); e.setAttribute('text-anchor', 'end'); e.textContent = txt; svg.append(e); };
    lab(isPrice ? hi.toFixed(2) : money(hi), 10); lab(isPrice ? lo.toFixed(2) : money(lo), H - 1);
    return svg;
  }

  // ---------- 提示词 / 公告 弹窗 ----------
  U.buildModal = function () {
    this.modal = $('#modal');
    this.modal.addEventListener('click', e => { if (e.target === this.modal) this.closeModal(); });
  };
  U.openModal = function (title, content) {
    this.modal.textContent = '';
    this.modal.append(h('div', { class: 'win' }, h('div', { class: 'bar' }, h('b', null, title), h('button', { onclick: () => this.closeModal() }, '关闭')), h('div', { class: 'content' }, content)));
    this.modal.classList.add('open');
  };
  U.closeModal = function () { this.modal.classList.remove('open'); };
  U.showDoc = function (e) {
    this.openModal(e.title.replace(/（EXP）/g, ''), h('div', null, h('div', { class: 'dim' }, this.feed.clock(e.t).label + ' ' + this.feed.clock(e.t).hm + ' · 发布者 ' + (this.feed.person[e.publisher] ? this.feed.person[e.publisher].name : e.publisher || '')), h('pre', null, e.body)));
  };
  U.showPrompt = function (e) {
    const box = h('div', null, h('div', { class: 'dim' }, '正在读这次决定的记录…'));
    this.openModal(this.who(e.who) + ' · ' + this.feed.clock(e.t).label + ' ' + this.feed.clock(e.t).hm + ' · ' + e.label, box);
    this.feed.loadPrompt(e.prompt).then(pr => {
      box.textContent = '';
      if (!pr) { box.append(h('div', { class: 'dim' }, '这次运行没有存这一次的提示词。')); return; }
      box.append(h('h3', null, '世界当时给他看的'));
      String(pr.user || '').split('\n').forEach(line => {
        let j = null; try { j = JSON.parse(line); } catch (_) { box.append(h('pre', null, line)); return; }
        Object.keys(j).forEach(k => { const v = j[k]; const det = h('details', { class: 'pk' }); if (['你', '现在', '账户', '持仓', '我的挂单', '行情', '目标'].includes(k)) det.open = true; det.append(h('summary', null, k), h('pre', null, typeof v === 'string' ? v : JSON.stringify(v, null, 2))); box.append(det); });
      });
      if (pr.looks && pr.looks.length) { box.append(h('h3', null, '他先查了什么')); pr.looks.forEach((x, i) => box.append(h('details', { class: 'pk' }, h('summary', null, '第 ' + (i + 1) + ' 次：' + JSON.stringify(x.q)), h('pre', null, String(x.a).slice(0, 4000))))); }
      box.append(h('h3', null, '模型的原话'));
      let raw = pr.raw; try { raw = JSON.stringify(JSON.parse(pr.raw), null, 2); } catch (_) { }
      box.append(h('pre', { class: 'raw' }, raw || ''));
    });
  };
  U.toast = function (text, color) {
    const el = h('div', { class: 'toast', style: { borderColor: color || '#f6c945' } }, text);
    this.toastBox.append(el);
    while (this.toastBox.children.length > 3) this.toastBox.firstChild.remove();
    setTimeout(() => el.classList.add('out'), 4200); setTimeout(() => el.remove(), 5000);
  };
  U.help = function (show) {
    const el = $('#help');
    el.classList.toggle('open', show);
  };
  U.hoverTip = function (sx, sy, text) {
    const el = $('#tip');
    if (!text) { el.style.display = 'none'; return; }
    el.style.display = 'block'; el.textContent = text; el.style.left = (sx + 14) + 'px'; el.style.top = (sy + 10) + 'px';
  };

  window.UI = UI; window.UI_GROUP_COLOR = GROUP_COLOR; window.MODEL_NAMES = MODEL;
})();
