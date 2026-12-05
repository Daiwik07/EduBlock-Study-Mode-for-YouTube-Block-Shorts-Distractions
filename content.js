/* EduBlock — content script for www.youtube.com (isolated world). */
(() => {
  'use strict';
  const EB = globalThis.EduBlock;
  if (!EB || globalThis.__eduBlockLoaded) return;
  globalThis.__eduBlockLoaded = true;

  const root = document.documentElement;
  const TILE = [
    'ytd-video-renderer', 'ytd-rich-item-renderer', 'ytd-grid-video-renderer',
    'ytd-compact-video-renderer', 'ytd-playlist-video-renderer', 'ytd-reel-item-renderer',
    'yt-lockup-view-model'
  ].join(',');
  const RECS_AREA = '#related, ytd-watch-next-secondary-results-renderer, ytd-browse[page-subtype="home"]';

  let settings = { ...EB.DEFAULTS };
  let ready = false;
  let lastHref = '';

  // Watch-page state
  let allowedId = null;
  let checkingId = null;
  let checkToken = 0;
  let pausedByUs = false;

  // Tile + API state
  const apiCache = new Map();
  const apiQueue = new Set();
  let apiTimer = 0;
  let apiPausedUntil = 0;
  let scanTimer = 0;
  let lastAutoplayClick = 0;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const alive = () => { try { return !!chrome.runtime?.id; } catch (_) { return false; } };
  const watchId = () => (location.pathname === '/watch' ? new URLSearchParams(location.search).get('v') : null);
  const canUseApi = () =>
    settings.filterMode === 'hybrid' && !!settings.apiKey && Date.now() > apiPausedUntil && alive();
  const filteringOff = () =>
    settings.filterMode === 'none' && !(settings.blockedChannels || []).length;

  /* ---------- settings ---------- */
  applyClasses();
  chrome.storage.sync.get(EB.DEFAULTS).then((s) => {
    settings = s;
    ready = true;
    applyClasses();
    route();
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'sync') return;
    for (const [k, c] of Object.entries(changes)) {
      settings[k] = c.newValue === undefined ? EB.DEFAULTS[k] : c.newValue;
    }
    applyClasses();
    resetTiles();
    allowedId = null;
    checkingId = null;
    route();
  });

  function applyClasses() {
    const on = !!settings.enabled;
    root.classList.toggle('eb-on', on);
    root.classList.toggle('eb-no-shorts', on && settings.blockShorts);
    root.classList.toggle('eb-no-recs', on && settings.hideRecommendations);
  }

  /* ---------- navigation ---------- */
  function route() {
    if (!ready) return;
    lastHref = location.href;
    root.classList.toggle('eb-home', location.pathname === '/');
    ensureHomeMessage();
    if (!settings.enabled) { cancelCheck(); release(); return; }
    if (settings.blockShorts && /^\/shorts(\/|$)/.test(location.pathname)) { block({ reason: 'shorts' }); return; }
    const vid = watchId();
    if (!vid) cancelCheck();
    else if (filteringOff()) {           // no filtering: play right away, no checking screen
      checkToken++;
      checkingId = null;
      allowedId = vid;
      release();
    }
    else if (vid !== allowedId && vid !== checkingId) checkWatch(vid);
    scheduleScan();
  }

  document.addEventListener('yt-navigate-finish', route);
  window.addEventListener('popstate', route);
  new MutationObserver(() => {
    if (ready && location.href !== lastHref) route();
    scheduleScan();
  }).observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['href'] });

  /* ---------- watch page ---------- */
  async function checkWatch(vid) {
    const token = ++checkToken;
    checkingId = vid;
    allowedId = null;
    root.classList.add('eb-checking');
    pauseAll();
    const video = (await getMeta(vid, token)) || metaFromDom(vid);
    if (token !== checkToken) return;
    const result = EB.classify(video, settings);
    if (EB.isBlocked(result, settings)) {
      block({ reason: reasonFor(result), video, result });
      return;
    }
    checkingId = null;
    allowedId = vid;
    release();
  }

  function reasonFor(r) {
    if (r.source === 'blocklist') return 'channel';
    if (r.source === 'allowlist-only') return 'allowlist';
    return r.verdict === 'uncertain' ? 'uncertain' : 'distraction';
  }

  function pauseAll() {
    for (const v of document.querySelectorAll('video')) {
      if (!v.paused) { v.pause(); pausedByUs = true; }
    }
  }

  function release() {
    root.classList.remove('eb-checking');
    if (!pausedByUs) return;
    pausedByUs = false;
    const v = document.querySelector('#movie_player video');
    if (v && v.paused) v.play().catch(() => {});
  }

  function cancelCheck() {
    checkToken++;
    checkingId = null;
    pausedByUs = false;
    root.classList.remove('eb-checking');
  }

  // Nothing plays on a watch page until EduBlock has cleared that exact video.
  document.addEventListener('play', (e) => {
    const vid = watchId();
    if (!vid || !(e.target instanceof HTMLVideoElement)) return;
    if (ready && (!settings.enabled || vid === allowedId)) return;
    e.target.pause();
    pausedByUs = true;
    if (ready && vid !== checkingId) route();
  }, true);

  function block({ reason, video, result }) {
    checkToken++;
    pauseAll();
    if (!alive()) return;
    const p = new URLSearchParams({ reason });
    if (video) {
      if (video.videoId) p.set('v', video.videoId);
      if (video.title) p.set('title', video.title.slice(0, 200));
      if (video.channelName) p.set('channel', video.channelName);
      if (video.handle) p.set('handle', video.handle);
      if (video.channelId) p.set('cid', video.channelId);
    }
    if (result) {
      if (result.score !== null) p.set('score', String(result.score));
      p.set('why', result.reasons.join('\n'));
    }
    location.replace(`${chrome.runtime.getURL('blocked.html')}?${p}`);
  }

  async function getMeta(vid, token) {
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      if (token !== checkToken) return null;
      const meta = await askBridge(vid);
      if (meta) return meta;
      await sleep(200);
    }
    if (canUseApi()) {
      const api = (await lookup([vid]))[vid];
      if (api) return { ...metaFromDom(vid), ...api, videoId: vid };
    }
    return null;
  }

  function askBridge(videoId) {
    return new Promise((resolve) => {
      const reqId = Math.random().toString(36).slice(2);
      const done = (meta) => {
        clearTimeout(timer);
        window.removeEventListener('message', onMsg);
        resolve(meta);
      };
      const onMsg = (e) => {
        const d = e.data;
        if (e.source === window && d && d.source === 'edublock-bridge' && d.reqId === reqId) done(d.meta || null);
      };
      const timer = setTimeout(() => done(null), 300);
      window.addEventListener('message', onMsg);
      window.postMessage({ source: 'edublock-content', type: 'GET_META', videoId, reqId }, '*');
    });
  }

  function metaFromDom(vid) {
    const h1 = document.querySelector('ytd-watch-metadata h1, #above-the-fold #title h1');
    const ch = document.querySelector('ytd-watch-metadata ytd-channel-name a, #owner ytd-channel-name a');
    const href = ch?.getAttribute('href') || '';
    return {
      videoId: vid,
      title: (h1?.textContent || document.title.replace(/\s*-\s*YouTube\s*$/i, '')).trim(),
      channelName: ch?.textContent.trim() || '',
      handle: (/^\/(@[^/?#]+)/.exec(href) || [])[1] || '',
      channelId: (/^\/channel\/(UC[\w-]+)/.exec(href) || [])[1] || '',
      description: '', tags: [], category: ''
    };
  }

  /* ---------- feeds, search results, channel pages ---------- */
  function scheduleScan() {
    if (!scanTimer) scanTimer = setTimeout(() => { scanTimer = 0; scan(); }, 150);
  }

  function scan() {
    if (!ready || !settings.enabled) return;
    ensureHomeMessage();
    if (settings.hideRecommendations && watchId()) turnOffAutoplay();
    const pageChannel = channelFromUrl();
    for (const el of document.querySelectorAll(TILE)) {
      if (el.parentElement && el.parentElement.closest(TILE)) continue;          // outermost tile only
      if (settings.hideRecommendations && el.closest(RECS_AREA)) continue;      // already hidden by CSS
      const t = readTile(el, pageChannel);
      if (!t) continue;
      const key = `${t.videoId}|${t.title}|${t.handle || t.channelId || t.channelName}`;
      if (el.dataset.ebKey === key && el.dataset.eb && el.dataset.eb !== 'pending') continue;
      el.dataset.ebKey = key;
      el.dataset.eb = decideTile(t);
    }
    flushApiSoon();
  }

  function decideTile(t) {
    if (t.isShort) return settings.blockShorts ? 'block' : 'allow';
    const api = apiCache.get(t.videoId);
    const video = api
      ? {
          ...t,
          category: api.category || '',
          tags: api.tags || [],
          description: api.description || '',
          channelId: t.channelId || api.channelId || '',
          channelName: t.channelName || api.channelName || ''
        }
      : t;
    const r = EB.classify(video, settings);
    if (r.verdict === 'uncertain' && !api && canUseApi()) {
      apiQueue.add(t.videoId);
      return 'pending';
    }
    return EB.isBlocked(r, settings) ? 'block' : 'allow';
  }

  function readTile(el, pageChannel) {
    const a = el.querySelector('a[href*="/watch?v="], a[href^="/shorts/"]');
    if (!a) return null;
    const href = a.getAttribute('href') || '';
    const isShort = href.startsWith('/shorts/');
    let videoId = '';
    try {
      videoId = isShort
        ? href.split('/')[2].split(/[?#]/)[0]
        : new URL(href, location.origin).searchParams.get('v') || '';
    } catch (_) { return null; }
    if (!videoId) return null;
    if (isShort) return { videoId, isShort, title: '', channelName: '', handle: '', channelId: '' };

    let title = '';
    for (const sel of ['#video-title', 'h3 a[title]', 'h3', 'a[title]']) {
      const x = el.querySelector(sel);
      const txt = x && (x.getAttribute('title') || x.textContent || '').trim();
      if (txt) { title = txt.replace(/\s+/g, ' '); break; }
    }
    if (!title) title = (a.getAttribute('aria-label') || '').trim();
    if (!title) return null; // tile still rendering; try again on the next scan

    let ch = null;
    for (const x of el.querySelectorAll('ytd-channel-name a, a[href^="/@"], a[href^="/channel/"]')) {
      if (!ch) ch = x;
      if (x.textContent.trim()) { ch = x; break; }
    }
    const chHref = ch?.getAttribute('href') || '';
    return {
      videoId, isShort, title,
      channelName: ch?.textContent.trim() || '',
      handle: (/^\/(@[^/?#]+)/.exec(chHref) || [])[1] || (ch ? '' : pageChannel.handle),
      channelId: (/^\/channel\/(UC[\w-]+)/.exec(chHref) || [])[1] || (ch ? '' : pageChannel.channelId),
      description: '', tags: [], category: ''
    };
  }

  function channelFromUrl() {
    const m = /^\/(@[^/]+)|^\/channel\/(UC[\w-]+)/.exec(location.pathname);
    let handle = '';
    if (m && m[1]) { try { handle = decodeURIComponent(m[1]); } catch (_) { handle = m[1]; } }
    return { handle, channelId: (m && m[2]) || '' };
  }

  function resetTiles() {
    for (const el of document.querySelectorAll('[data-eb]')) {
      delete el.dataset.eb;
      delete el.dataset.ebKey;
    }
  }

  function flushApiSoon() {
    if (apiTimer || !apiQueue.size) return;
    if (!canUseApi()) { apiQueue.clear(); return; }
    apiTimer = setTimeout(async () => {
      const ids = [...apiQueue].slice(0, 50);
      ids.forEach((id) => apiQueue.delete(id));
      const items = await lookup(ids);
      for (const id of ids) apiCache.set(id, items[id] || {});
      apiTimer = 0;
      scan();
    }, 250);
  }

  async function lookup(ids) {
    if (!alive()) return {};
    try {
      const res = await chrome.runtime.sendMessage({ type: 'LOOKUP', ids });
      if (res && res.error) throw new Error(res.error);
      return (res && res.items) || {};
    } catch (err) {
      apiPausedUntil = Date.now() + 60000;
      console.warn('[EduBlock] YouTube Data API lookup failed:', err.message || err);
      return {};
    }
  }

  /* ---------- recommendations ---------- */
  function turnOffAutoplay() {
    const btn = document.querySelector('.ytp-autonav-toggle-button[aria-checked="true"]');
    if (!btn || Date.now() - lastAutoplayClick < 3000) return;
    lastAutoplayClick = Date.now();
    btn.click();
  }

  function ensureHomeMessage() {
    if (!document.body || document.getElementById('eb-home-msg')) return;
    const box = document.createElement('div');
    box.id = 'eb-home-msg';
    const strong = document.createElement('strong');
    strong.textContent = 'Recommendations are hidden by EduBlock';
    const span = document.createElement('span');
    span.textContent = 'Search for what you want to learn.';
    box.append(strong, span);
    document.body.append(box);
  }
})();