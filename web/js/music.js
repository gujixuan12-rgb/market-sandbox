// 背景音乐（视频部）：片头放完、进入导览时淡入；顶栏右上角 ♪ 按钮静音 / 调音量 / 换版本，记住选择。
// 说明见 docs/背景音乐接口.md。只依赖 window.App 的 finishIntro / playIntro / showTitle 三个钩子，不改 main.js。
(function () {
  'use strict';
  if (/[?&]capture=1/.test(location.search)) return;          // 片头渲染模式不出声
  // 两个版本结构、长度、小节完全一样，切换时在同一位置交叉淡化
  const TRACKS = {
    talk: { label: '讲解版', hint: '轻，不抢话', src: 'audio/bgm_talk_loop' },
    full: { label: '完整版', hint: '主题更完整', src: 'audio/bgm_loop' },
  };
  const KEY = 'market-sandbox.town.pixelcity.bgm.v1';     // 合并版：加前缀，放到网站子路径下也不和别的页面撞
  const DEF = { vol: 70, muted: false, ver: 'talk' };          // 默认：讲解版、70%（文件本身是 -23 LUFS，再低 6 dB）
  let st = Object.assign({}, DEF);
  try { Object.assign(st, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch (e) {}
  if (!TRACKS[st.ver]) st.ver = DEF.ver;
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch (e) {} };
  const gainOf = () => st.muted ? 0 : Math.pow(st.vol / 100, 2);

  let ctx = null, master = null, cur = null;   // cur = { ver, src, g }
  const bufs = {}, loading = {};
  let wantPlay = false, startedAt = 0;          // startedAt：ctx 时间里循环第 0 秒对应的时刻（用来换版本时对齐）

  // ---------- 读文件 ----------
  // 网页服务器上用 fetch 读 mp3；双击打开（file://）浏览器不让 fetch，就用同名 .js（mp3 的 base64）
  function loadBytes(src) {
    if (/^https?:/.test(location.protocol)) {
      return fetch(src + '.mp3').then(r => { if (!r.ok) throw new Error(r.status); return r.arrayBuffer(); }).catch(() => viaScript(src));
    }
    return viaScript(src);
  }
  function viaScript(src) {
    return new Promise((ok, bad) => {
      window.BGM_DATA = window.BGM_DATA || {};
      if (window.BGM_DATA[src]) return ok(b64(window.BGM_DATA[src].b64));
      const s = document.createElement('script'); s.src = src + '.js';
      s.onload = () => { const d = window.BGM_DATA[src]; d ? ok(b64(d.b64)) : bad(new Error('no data ' + src)); };
      s.onerror = () => bad(new Error('load ' + src)); document.head.append(s);
    });
  }
  function b64(s) { const bin = atob(s), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u.buffer; }
  function meta(src) { return (window.BGM_DATA && window.BGM_DATA[src] && window.BGM_DATA[src].meta) || { pre: 1, loop: null }; }
  function getBuf(ver) {
    if (bufs[ver]) return Promise.resolve(bufs[ver]);
    if (loading[ver]) return loading[ver];
    const src = TRACKS[ver].src;
    return loading[ver] = loadBytes(src).then(ab => new Promise((ok, bad) => ctx.decodeAudioData(ab, ok, bad))).then(b => {
      // 文件 = 循环尾 pre 秒 + 一整圈 + 循环头 pre 秒。前后多出来的是同样的音乐，所以解码器有没有补偿 MP3 起始延迟都不会出接缝
      const m = meta(src), pre = m.pre || 1, loop = m.loop || (b.duration - 2 * pre);
      b._loopStart = pre; b._loopLen = loop;
      return bufs[ver] = b;
    }).catch(e => { console.warn('[背景音乐] 读不到 ' + src + '：', e.message || e); delete loading[ver]; return null; });
  }

  // ---------- 播放 ----------
  function ensureCtx() {
    if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return true; }
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return false;
    ctx = new AC(); master = ctx.createGain(); master.gain.value = gainOf(); master.connect(ctx.destination);
    return true;
  }
  function voice(ver, buf, offset, fade) {
    const src = ctx.createBufferSource(), g = ctx.createGain();
    src.buffer = buf; src.loop = true; src.loopStart = buf._loopStart; src.loopEnd = buf._loopStart + buf._loopLen;
    src.connect(g); g.connect(master);
    const t = ctx.currentTime + 0.05;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(1, t + fade);
    src.start(t, buf._loopStart + (offset % buf._loopLen));
    return { ver, src, g };
  }
  function stopVoice(v, fade) {
    if (!v) return; const t = ctx.currentTime;
    v.g.gain.cancelScheduledValues(t); v.g.gain.setValueAtTime(v.g.gain.value, t); v.g.gain.linearRampToValueAtTime(0, t + fade);
    try { v.src.stop(t + fade + 0.05); } catch (e) {}
  }
  function pos() { return cur && bufs[cur.ver] ? Math.max(0, ctx.currentTime - startedAt) % bufs[cur.ver]._loopLen : 0; }
  function start(fade) {
    wantPlay = true;
    if (!ensureCtx()) return;
    getBuf(st.ver).then(buf => {
      if (!buf || !wantPlay || cur) return;
      cur = voice(st.ver, buf, 0, fade == null ? 3 : fade); startedAt = ctx.currentTime + 0.05;
      ui.sync();
    });
  }
  function stop(fade) {
    wantPlay = false; if (!ctx || !cur) return;
    stopVoice(cur, fade == null ? 1.2 : fade); cur = null; ui.sync();
  }
  function setVer(ver) {
    if (!TRACKS[ver] || ver === st.ver) return;
    st.ver = ver; save(); ui.sync();
    if (!ctx || !cur) return;
    const p = pos(), old = cur;
    getBuf(ver).then(buf => {
      if (!buf || !wantPlay || st.ver !== ver || cur !== old) return;
      stopVoice(old, 2); cur = voice(ver, buf, p, 2); startedAt = ctx.currentTime + 0.05 - p;   // 同一小节交叉淡化
    });
  }
  function applyGain() {
    if (!master) return; const t = ctx.currentTime;
    master.gain.cancelScheduledValues(t); master.gain.setValueAtTime(master.gain.value, t); master.gain.linearRampToValueAtTime(gainOf(), t + 0.15);
  }
  function setVol(v) { st.vol = Math.max(0, Math.min(100, Math.round(v))); if (st.vol > 0) st.muted = false; save(); applyGain(); ui.sync(); }
  function toggleMute() { st.muted = !st.muted; if (!st.muted && st.vol === 0) st.vol = DEF.vol; save(); applyGain(); ui.sync(); }

  // ---------- 按钮（顶栏 ⚙ 左边）----------
  const ICON_ON = '<svg viewBox="0 0 16 16" width="16" height="16" shape-rendering="crispEdges" aria-hidden="true"><path fill="currentColor" d="M2 6h3v4H2zM5 5h1v6H5zM6 4h1v8H6zM7 3h1v10H7zM10 6h1v4h-1zM12 4h1v1h-1zM13 5h1v6h-1zM12 11h1v1h-1z"/></svg>';
  const ICON_OFF = '<svg viewBox="0 0 16 16" width="16" height="16" shape-rendering="crispEdges" aria-hidden="true"><path fill="currentColor" d="M2 6h3v4H2zM5 5h1v6H5zM6 4h1v8H6zM7 3h1v10H7z"/><path fill="#ff7a6b" d="M10 5h1v1h-1zM11 6h1v1h-1zM12 7h1v2h-1zM13 6h1v1h-1zM14 5h1v1h-1zM11 9h1v1h-1zM10 10h1v1h-1zM13 9h1v1h-1zM14 10h1v1h-1z"/></svg>';
  const ui = {
    el: null,
    build() {
      const top = document.getElementById('top'); if (!top || ui.el) return !!ui.el;
      const anchor = top.querySelector('.setbox'); if (!anchor) return false;
      const box = document.createElement('div'); box.className = 'musicbox';
      box.innerHTML =
        '<button class="mbtn" title="背景音乐：点一下静音 / 打开（M）"></button>' +
        '<div class="mpanel" role="dialog" aria-label="背景音乐">' +
          '<div class="mhead"><b>背景音乐</b><span class="mstate"></span></div>' +
          '<div class="mvol"><input type="range" min="0" max="100" step="1" aria-label="音量"><span class="mnum"></span></div>' +
          '<div class="mver">' + Object.keys(TRACKS).map(k => '<button data-ver="' + k + '"><b>' + TRACKS[k].label + '</b><small>' + TRACKS[k].hint + '</small></button>').join('') + '</div>' +
          '<div class="mfoot">M 键静音 · 选择会记住</div>' +
        '</div>';
      top.insertBefore(box, anchor);
      const btn = box.querySelector('.mbtn'), rng = box.querySelector('input');
      btn.addEventListener('click', e => { e.stopPropagation(); toggleMute(); });
      rng.addEventListener('input', () => setVol(+rng.value));
      box.querySelectorAll('.mver button').forEach(b => b.addEventListener('click', e => { e.stopPropagation(); setVer(b.dataset.ver); }));
      // 鼠标移上去展开面板；移开 0.4 秒后收起
      let hideT = null;
      box.addEventListener('mouseenter', () => { clearTimeout(hideT); box.classList.add('open'); });
      box.addEventListener('mouseleave', () => { hideT = setTimeout(() => box.classList.remove('open'), 400); });
      box.querySelector('.mpanel').addEventListener('click', e => e.stopPropagation());
      ui.el = box; ui.sync(); return true;
    },
    sync() {
      const box = ui.el; if (!box) return;
      const off = st.muted || st.vol === 0;
      const btn = box.querySelector('.mbtn'); btn.innerHTML = off ? ICON_OFF : ICON_ON;
      btn.classList.toggle('muted', off); btn.classList.toggle('playing', !!cur && !off);
      btn.setAttribute('aria-label', off ? '背景音乐已静音' : '背景音乐');
      const rng = box.querySelector('input'); rng.value = st.vol; rng.style.setProperty('--p', st.vol + '%');
      box.querySelector('.mnum').textContent = off ? '静音' : st.vol + '%';
      box.querySelector('.mstate').textContent = cur ? (off ? '已静音' : '播放中') : '进入导览后播放';
      box.querySelectorAll('.mver button').forEach(b => b.classList.toggle('on', b.dataset.ver === st.ver));
    },
  };

  // ---------- 接上演示 ----------
  function hook() {
    const A = window.App; if (!A || !A.finishIntro || A._bgmHooked) return !!(A && A._bgmHooked);
    A._bgmHooked = true;
    const fin = A.finishIntro, play = A.playIntro, title = A.showTitle;
    A.finishIntro = function () { const was = A.introOn; const r = fin.apply(this, arguments); if (was) start(3); return r; };   // 片头放完 → 导览第 1 章 → 淡入
    A.playIntro = function () { ensureCtx(); stop(0.6); return play.apply(this, arguments); };                                   // 「点击开始」= 用户手势：解锁声音
    A.showTitle = function () { stop(1.2); return title.apply(this, arguments); };                                              // 回到开场：淡出
    return true;
  }
  hook();
  // 首次手势解锁 AudioContext（浏览器自动播放限制）；没有标题页的打开方式（?notitle=1）在第一次操作后开始播放
  function gesture() {
    ensureCtx();
    const A = window.App;
    if (!wantPlay && A && A.tour && !A.introOn && !document.getElementById('title')) start(3);
  }
  window.addEventListener('pointerdown', gesture, true);
  window.addEventListener('keydown', e => {
    if (e.target && e.target.tagName === 'INPUT') return;
    if ((e.key === 'm' || e.key === 'M') && !e.metaKey && !e.ctrlKey) { toggleMute(); return; }
    gesture();
  }, true);
  // 顶栏是 main.js 读完数据后才建的：等它出来再插按钮
  const iv = setInterval(() => { hook(); if (ui.build()) clearInterval(iv); }, 200);

  window.BGM = { start, stop, setVer, setVol, toggleMute, state: () => Object.assign({ playing: !!cur, position: ctx ? pos() : 0, ctx: ctx && ctx.state }, st), _buf: v => getBuf(v || st.ver) };   // _buf 给自查脚本用
})();
