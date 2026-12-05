const EB = globalThis.EduBlock;
const KEYS = ['enabled', 'filterMode', 'blockShorts', 'hideRecommendations', 'blockUncertain'];

(async () => {
  const s = await chrome.storage.sync.get(EB.DEFAULTS);
  for (const key of KEYS) {
    const el = document.getElementById(key);
    const isBox = el.type === 'checkbox';
    if (isBox) el.checked = !!s[key]; else el.value = s[key];
    el.addEventListener('change', () => {
      chrome.storage.sync.set({ [key]: isBox ? el.checked : el.value });
      if (key === 'enabled') document.body.classList.toggle('off', !el.checked);
    });
  }
  document.body.classList.toggle('off', !s.enabled);

  const { stats } = await chrome.storage.local.get('stats');
  document.getElementById('blockedToday').textContent =
    stats && stats.date === EB.todayKey() ? stats.blocked : 0;
})();

document.getElementById('openOptions').addEventListener('click', () => chrome.runtime.openOptionsPage());