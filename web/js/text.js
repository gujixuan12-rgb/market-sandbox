/* 像素小城 · 原话清理
 * 模型原话本来就是中文，只是夹着内部代号（字段名、状态码、单据编号、毫秒时间戳）。
 * 这里只做替换和截断，不改写意思；点开详情永远能看到一字未改的原话。
 * 代号对照表在 config/city.config.js 的 terms 里，世界加了新代号就往那里加。
 */
(function () {
  'use strict';
  function Text(feed, cfg) {
    this.feed = feed;
    const T = cfg.terms || {};
    this.words = Object.assign({}, T.words || {});
    // 股票代码 → 公司名（从数据里来，不用写死）
    feed.orgs.forEach(o => { if (o.symbol) this.words[o.symbol] = o.name; });
    this.ids = T.ids || [];
    const keys = Object.keys(this.words).sort((a, b) => b.length - a.length).map(k => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    this.re = keys.length ? new RegExp('(?<![A-Za-z0-9_\\-])(' + keys.join('|') + ')(?![A-Za-z0-9_])', 'g') : null;
    this.cache = new Map();
  }
  Text.prototype.clean = function (s) {
    if (!s) return '';
    if (this.cache.has(s)) return this.cache.get(s);
    let t = s.replace(/^〔[^〕]*〕/, '');
    const D = this.feed.dayMs;
    // 毫秒时间戳 → 第几天几点
    t = t.replace(/(\d{8,11})(\s*毫秒|ms)?/g, (m, n) => { const v = +n; if (v < 1e7 || v > 4e10) return m; const d = Math.floor(v / D), ms = v - d * D; return '第' + (d + 1) + '天 ' + String(Math.floor(ms / 3600000)).padStart(2, '0') + ':' + String(Math.floor(ms / 60000) % 60).padStart(2, '0'); });
    t = t.replace(/\$\s?([\d,]+(?:\.\d+)?)/g, '¥$1');
    // 单据编号：batch-002 → 批次2
    for (const [re, name] of this.ids) t = t.replace(new RegExp(re, 'g'), (m, ...g) => { const num = (m.match(/(\d+)(?!.*\d)/) || [])[1]; return name + (num ? String(+num) : ''); });
    if (this.re) t = t.replace(this.re, (m) => this.words[m]);
    t = t.replace(/\s+/g, ' ').replace(/（\s*）|\(\s*\)/g, '').trim();
    if (this.cache.size > 20000) this.cache.clear();
    this.cache.set(s, t);
    return t;
  };
  // 气泡用：在句子边界截断
  Text.prototype.short = function (s, max) {
    const t = this.clean(s); max = max || 64;
    if (t.length <= max) return t;
    const cut = t.slice(0, max);
    let k = Math.max(cut.lastIndexOf('。'), cut.lastIndexOf('；'), cut.lastIndexOf('！'), cut.lastIndexOf('？'));
    if (k < max * 0.45) k = Math.max(k, cut.lastIndexOf('，'), cut.lastIndexOf(','));
    if (k < max * 0.45) k = max - 1;
    return t.slice(0, k + 1).replace(/[，,；]$/, '') + '…';
  };
  window.Text = Text;
})();
