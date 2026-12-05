const EB = globalThis.EduBlock;
const $ = (id) => document.getElementById(id);
const BOOLS = ['enabled', 'blockUncertain', 'blockShorts', 'hideRecommendations'];
const LISTS = ['allowedChannels', 'blockedChannels', 'eduKeywords', 'distractionKeywords'];

function fill(s) {
  for (const r of document.querySelectorAll('input[name="filterMode"]')) r.checked = r.value === s.filterMode;
  for (const k of BOOLS) $(k).checked = !!s[k];
  for (const k of LISTS) $(k).value = (s[k] || []).join('\n');
  $('allowThreshold').value = s.allowThreshold;
  $('blockThreshold').value = s.blockThreshold;
  $('apiKey').value = s.apiKey || '';
}

function collect() {
  const lines = (id) => [...new Set($(id).value.split('\n').map((x) => x.trim()).filter(Boolean))];
  const allowAt = Number($('allowThreshold').value);
  const blockAt = Number($('blockThreshold').value);
  if (!Number.isFinite(allowAt) || !Number.isFinite(blockAt) || blockAt >= allowAt) {
    throw new Error('“Block at” must be lower than “Allow at”.');
  }
  const out = {
    filterMode: document.querySelector('input[name="filterMode"]:checked')?.value || 'hybrid',
    allowThreshold: allowAt,
    blockThreshold: blockAt,
    apiKey: $('apiKey').value.trim()
  };
  for (const k of BOOLS) out[k] = $(k).checked;
  for (const k of LISTS) out[k] = lines(k);
  return out;
}

function status(msg, isError) {
  const el = $('status');
  el.textContent = msg;
  el.classList.toggle('err', !!isError);
  if (!isError) setTimeout(() => { if (el.textContent === msg) el.textContent = ''; }, 2500);
}

$('save').addEventListener('click', async () => {
  try {
    await chrome.storage.sync.set(collect());
    status('Saved. Open YouTube tabs update automatically.');
  } catch (e) {
    status(e.message || String(e), true);
  }
});

$('reset').addEventListener('click', async () => {
  if (!confirm('Reset every EduBlock setting, list and keyword to the defaults?')) return;
  await chrome.storage.sync.set(EB.DEFAULTS);
  fill(EB.DEFAULTS);
  status('Defaults restored.');
});

$('testKey').addEventListener('click', async () => {
  const key = $('apiKey').value.trim();
  const out = $('keyStatus');
  if (!key) { out.textContent = 'Paste a key first.'; return; }
  out.textContent = 'Testing…';
  const res = await chrome.runtime
    .sendMessage({ type: 'TEST_KEY', apiKey: key })
    .catch((e) => ({ ok: false, error: e.message }));
  out.textContent = res && res.ok ? 'Key works. Remember to Save.' : `Key failed: ${res?.error || 'unknown error'}`;
});

chrome.storage.sync.get(EB.DEFAULTS).then(fill);