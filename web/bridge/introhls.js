// 片头：HLS 自适应清晰度（intro/hls/，由 tools/make_intro_hls.sh 生成：540p / 720p / 1080p / 1440p / 4K，2 秒一段）。
// 标题页一出来就在后台：先拉一段 1080p 测网速，按网速和屏幕挑起步清晰度，再预加载前几秒。
// 点「开始」时直接播；网速够就逐段升档，屏幕多大最多拿多大（手机不会去下 4K）。
// 浏览器不支持、或者中途出错，就交还给原来的 mp4 播放（main.js 里的 tryNext）。
// 网址参数：?intro=mp4 不用 HLS；?intro=4k / 1440 / 1080 / 720 / 540 固定清晰度。
(function () {
  'use strict';
  const me = document.currentScript;
  const LIB = me && me.src ? new URL('hls.min.js', me.src).href : 'bridge/hls.min.js';
  const qs = new URLSearchParams(location.search);
  const FORCE = { '4k': 2160, '2160': 2160, '1440': 1440, '1080': 1080, '720': 720, '540': 540 }[qs.get('intro') || ''] || 0;
  let st = null;
  // 支持 HEVC（Mac、iPhone、带硬解的 Windows）就用 HEVC 那套：同样画质码率约一半，4K 只要约 10 Mbps
  function hevcOK() {
    if (qs.get('codec') === 'avc') return false;
    if (qs.get('codec') === 'hevc') return true;
    const MS = window.ManagedMediaSource || window.MediaSource;
    try { return !!(MS && MS.isTypeSupported && MS.isTypeSupported('video/mp4; codecs="hvc1.1.6.L153.90"')); } catch (e) { return false; }
  }

  function loadLib() {
    if (window.Hls) return Promise.resolve(window.Hls);
    return new Promise((res, rej) => {
      const s = document.createElement('script'); s.src = LIB; s.async = true;
      s.onload = () => res(window.Hls); s.onerror = () => rej(new Error('hls.js 没加载上'));
      document.head.append(s);
    });
  }
  // 画面按 contain 铺满窗口：16:9 的视频实际显示多宽（物理像素）
  function needWidth() {
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    return Math.min(innerWidth, innerHeight * 16 / 9) * dpr;
  }
  function capIndex(levels) {
    const w = needWidth();
    for (let i = 0; i < levels.length; i++) if (levels[i].width >= w * 0.9) return i;
    return levels.length - 1;
  }
  // 拉 1080p 的第一段测网速（不算等首字节的时间），失败就当 3 Mbps
  function probe(base) {
    const url = new URL('v1080/seg_000.m4s', base).href;
    return fetch(url, { cache: 'no-store' }).then(r => {
      const t0 = performance.now();
      return r.arrayBuffer().then(b => {
        const s = Math.max(0.05, (performance.now() - t0) / 1000);
        return Math.max(b.byteLength * 8 / s, 1e6);
      });
    }).catch(() => 3e6);
  }

  function fail(s) {
    if (!s || s.dead) return;
    s.dead = true;
    if (s.hls) { try { s.hls.destroy(); } catch (e) {} s.hls = null; s.v._hls = null; }
    if (s.taken && s.v.onerror) s.v.onerror();          // 已经在播：换 mp4
  }

  function attach(s, Hls, url, avc, from) {
    const v = s.v, bps = s.bps;
    const hls = new Hls({
      startLevel: -1, capLevelToPlayerSize: false, startPosition: from || -1,
      // 标题页预加载只拉前几秒（按时长 6 秒、按大小 3 MB 封顶），点开始后放开到整段
      maxBufferLength: s.taken ? 30 : 6, maxBufferSize: s.taken ? 60e6 : 3e6, maxMaxBufferLength: 40, backBufferLength: 8,
      abrEwmaDefaultEstimate: bps, abrBandWidthFactor: 0.8, abrBandWidthUpFactor: 0.7,
      fragLoadPolicy: { default: { maxTimeToFirstByteMs: 10000, maxLoadTimeMs: 60000, timeoutRetry: { maxNumRetry: 3, retryDelayMs: 0, maxRetryDelayMs: 0 }, errorRetry: { maxNumRetry: 4, retryDelayMs: 500, maxRetryDelayMs: 4000 } } },
    });
    s.hls = hls; v._hls = hls; s.recovered = false; s.frags = [];
    hls.on(Hls.Events.MANIFEST_PARSED, () => {
      const L = hls.levels, cap = capIndex(L);
      let start = 0;
      for (let i = 0; i <= cap; i++) if (L[i].bitrate <= bps * 0.75) start = i;
      const f = FORCE ? L.findIndex(l => l.height === FORCE) : -1;
      if (f >= 0) { hls.autoLevelCapping = -1; hls.startLevel = f; hls.currentLevel = f; }
      else { hls.autoLevelCapping = cap; hls.startLevel = start; }
      s.info = s.codec + ' ' + L.map(l => l.height + 'p').join('/') + ' 起步 ' + L[f >= 0 ? f : start].height + 'p，网速约 ' + (bps / 1e6).toFixed(1) + ' Mbps';
    });
    hls.on(Hls.Events.FRAG_LOADED, (e, d) => { if (d.frag.type === 'main' && s.frags.length < 60) s.frags.push((hls.levels[d.frag.level] || {}).height + 'p#' + d.frag.sn); });
    hls.on(Hls.Events.ERROR, (e, d) => {
      if (!d.fatal || s.hls !== hls) return;
      if (s.codec === 'HEVC') {                          // HEVC 解不了：换 H.264 那套，从当前位置接着放
        const at = v.currentTime || 0;
        try { hls.destroy(); } catch (e2) {}
        s.codec = 'H.264'; attach(s, Hls, avc, avc, at);
        if (s.taken) { const pr = v.play(); if (pr && pr.catch) pr.catch(() => {}); }
        return;
      }
      if (d.type === Hls.ErrorTypes.MEDIA_ERROR && !s.recovered) { s.recovered = true; hls.recoverMediaError(); return; }
      fail(s);
    });
    hls.loadSource(url); hls.attachMedia(v);
  }

  function prepare(cfg) {
    if (st && !st.taken && !st.dead) return;
    st = null;
    if (!cfg || !cfg.hls || qs.get('intro') === 'mp4') return;
    const v = document.createElement('video'); v.playsInline = true; v.preload = 'auto';
    const s = st = { v, hls: null, dead: false, taken: false, bps: 0 };
    const avc = new URL(cfg.hls, location.href).href;
    const base = cfg.hlsHevc && hevcOK() ? new URL(cfg.hlsHevc, location.href).href : avc;
    s.codec = base === avc ? 'H.264' : 'HEVC';
    Promise.all([loadLib(), probe(avc)]).then(([Hls, bps]) => {
      if (s.dead || st !== s) return;
      s.bps = bps;
      if (Hls && Hls.isSupported()) attach(s, Hls, base, avc, 0);
      else if (v.canPlayType('application/vnd.apple.mpegurl')) v.src = base;      // 老 iPhone：系统自带 HLS，自己挑清晰度
      else fail(s);
    }).catch(() => fail(s));
    addEventListener('resize', () => { if (st === s && s.hls && s.hls.levels && s.hls.levels.length && !FORCE) s.hls.autoLevelCapping = capIndex(s.hls.levels); });
  }

  // 点「开始」时取走预加载好的视频；用不了返回 null（main.js 照旧走 mp4）
  function take() {
    const s = st;
    if (!s || s.dead || s.taken) return null;
    s.taken = true;
    s.v.autoplay = true;
    s.v._introHls = true;
    if (s.hls) { s.hls.config.maxBufferLength = 30; s.hls.config.maxBufferSize = 60e6; }          // 开播后整段 30 秒都缓冲
    return s.v;
  }
  function release(v) {
    if (v && v._hls) { try { v._hls.destroy(); } catch (e) {} v._hls = null; }
    if (st && st.v === v) st = null;
  }
  function info() { return st ? { level: st.hls && st.hls.levels[st.hls.currentLevel] ? st.hls.levels[st.hls.currentLevel].height + 'p' : null, plan: st.info || null, dead: st.dead, frags: st.frags || [], bw: st.hls ? Math.round(st.hls.bandwidthEstimate / 1e5) / 10 + ' Mbps' : null } : null; }

  window.IntroHLS = { prepare, take, release, fail: () => fail(st), info };
})();
