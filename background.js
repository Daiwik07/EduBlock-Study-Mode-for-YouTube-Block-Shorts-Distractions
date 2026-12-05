/* EduBlock — background service worker: Shorts redirect rule, badge, optional Data API lookups. */
importScripts('shared.js');
const EB = globalThis.EduBlock;
const API = 'https://www.googleapis.com/youtube/v3/videos';

const getSettings = () => chrome.storage.sync.get(EB.DEFAULTS);

async function applyState(s) {
  s = s || (await getSettings());
  const shortsOn = s.enabled && s.blockShorts;
  try {
    await chrome.declarativeNetRequest.updateEnabledRulesets(
      shortsOn ? { enableRulesetIds: ['shorts'] } : { disableRulesetIds: ['shorts'] }
    );
  } catch (e) {
    console.warn('EduBlock: could not update the Shorts rule', e);
  }
  await chrome.action.setBadgeBackgroundColor({ color: '#6b7280' });
  await chrome.action.setBadgeText({ text: s.enabled ? '' : 'OFF' });
}

chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  const stored = await chrome.storage.sync.get(null);
  await chrome.storage.sync.set({ ...EB.DEFAULTS, ...stored });
  await applyState();
  if (reason === 'install') chrome.runtime.openOptionsPage();
});

chrome.runtime.onStartup.addListener(() => applyState());

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'sync' && ('enabled' in changes || 'blockShorts' in changes)) applyState();
});

async function lookupVideos(ids, apiKey) {
  const cached = await chrome.storage.session.get(ids.map((id) => 'v:' + id));
  const items = {};
  const missing = [];
  for (const id of ids) {
    const hit = cached['v:' + id];
    if (hit) items[id] = hit; else missing.push(id);
  }
  for (let i = 0; i < missing.length; i += 50) {
    const chunk = missing.slice(i, i + 50);
    const url = `${API}?part=snippet&id=${chunk.join(',')}&key=${encodeURIComponent(apiKey)}` +
      '&fields=items(id,snippet(title,description,tags,categoryId,channelId,channelTitle))';
    const res = await fetch(url);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error?.message || `HTTP ${res.status}`);
    const store = {};
    for (const it of data.items || []) {
      const sn = it.snippet || {};
      const meta = {
        title: sn.title || '',
        category: EB.CATEGORY_NAMES[sn.categoryId] || '',
        tags: (sn.tags || []).slice(0, 40),
        description: (sn.description || '').slice(0, 1500),
        channelId: sn.channelId || '',
        channelName: sn.channelTitle || ''
      };
      items[it.id] = meta;
      store['v:' + it.id] = meta;
    }
    if (Object.keys(store).length) await chrome.storage.session.set(store);
  }
  return items;
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  (async () => {
    switch (msg && msg.type) {
      case 'LOOKUP': {
        const { apiKey, filterMode } = await getSettings();
        if (!apiKey || filterMode !== 'hybrid') return { items: {} };
        const ids = [...new Set((msg.ids || []).filter((id) => /^[\w-]{11}$/.test(id)))].slice(0, 200);
        return { items: await lookupVideos(ids, apiKey) };
      }
      case 'TEST_KEY': {
        const res = await fetch(`${API}?part=id&chart=mostPopular&maxResults=1&key=${encodeURIComponent(msg.apiKey || '')}`);
        const data = await res.json().catch(() => ({}));
        return res.ok ? { ok: true } : { ok: false, error: data?.error?.message || `HTTP ${res.status}` };
      }
      case 'OPEN_OPTIONS':
        chrome.runtime.openOptionsPage();
        return { ok: true };
      default:
        return { error: 'Unknown message' };
    }
  })().then(sendResponse, (e) => sendResponse({ error: String(e?.message || e) }));
  return true;
});