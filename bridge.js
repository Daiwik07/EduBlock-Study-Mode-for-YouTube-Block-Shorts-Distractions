/* EduBlock — runs in YouTube's own page context (MAIN world) to read the current video's
   metadata (title, tags, category), which the isolated content script can't see.
   It only answers requests and never changes the page. */
(() => {
  if (window.__eduBlockBridge) return;
  window.__eduBlockBridge = true;

  let lastNav = null;
  const capture = (e) => {
    const pr = e.detail && e.detail.response && e.detail.response.playerResponse;
    if (pr) lastNav = pr;
  };
  document.addEventListener('yt-navigate-finish', capture);
  document.addEventListener('yt-page-data-updated', capture);

  function toMeta(pr) {
    const vd = pr && pr.videoDetails;
    if (!vd || !vd.videoId) return null;
    const mf = (pr.microformat && pr.microformat.playerMicroformatRenderer) || {};
    const handle = (/\/(@[^/?#]+)/.exec(mf.ownerProfileUrl || '') || [])[1] || '';
    return {
      videoId: vd.videoId,
      title: vd.title || '',
      channelName: vd.author || mf.ownerChannelName || '',
      channelId: vd.channelId || mf.externalChannelId || '',
      handle,
      description: String(vd.shortDescription || '').slice(0, 3000),
      tags: Array.isArray(vd.keywords) ? vd.keywords.slice(0, 40) : [],
      category: mf.category || ''
    };
  }

  function candidates() {
    const list = [lastNav];
    try {
      const p = document.getElementById('movie_player');
      if (p && typeof p.getPlayerResponse === 'function') list.push(p.getPlayerResponse());
    } catch (_) { /* player not ready */ }
    list.push(window.ytInitialPlayerResponse);
    return list;
  }

  window.addEventListener('message', (e) => {
    const d = e.data;
    if (e.source !== window || !d || d.source !== 'edublock-content' || d.type !== 'GET_META') return;
    let meta = null;
    for (const pr of candidates()) {
      const m = toMeta(pr);
      if (!m || m.videoId !== d.videoId) continue;
      if (!meta || (!meta.category && m.category)) meta = m;
      if (meta.category) break;
    }
    window.postMessage({ source: 'edublock-bridge', reqId: d.reqId, meta }, '*');
  });
})();