const EB = globalThis.EduBlock;
const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const reason = params.get('reason') || 'distraction';
const videoId = params.get('v') || '';

const COPY = {
  shorts: ['Shorts are blocked', 'EduBlock blocks YouTube Shorts. Search for a full-length video instead.'],
  distraction: ['Not a learning video', 'EduBlock thinks this video is entertainment rather than education.'],
  uncertain: ['Couldn’t confirm this is educational', 'You’ve set EduBlock to block videos it can’t confirm as educational.'],
  allowlist: ['Channel not on your allow list', 'Allow-list-only mode is on, so only channels you’ve approved can play.'],
  channel: ['Channel blocked', 'This channel is on your block list.']
};
const [headline, explain] = COPY[reason] || COPY.distraction;
$('headline').textContent = headline;
$('explain').textContent = explain;
document.title = `${headline} · EduBlock`;

const title = params.get('title') || '';
const channelLabel = params.get('channel') || params.get('handle') || '';
if (title || channelLabel) {
  $('videoBox').hidden = false;
  $('vTitle').textContent = title;
  $('vChannel').textContent = channelLabel;
}

const why = (params.get('why') || '').split('\n').filter(Boolean);
if (why.length) {
  $('whyBox').hidden = false;
  for (const line of why) {
    const li = document.createElement('li');
    li.textContent = line;
    $('why').append(li);
  }
}

const score = params.get('score');
chrome.storage.sync.get(EB.DEFAULTS).then((s) => {
  if (score !== null) {
    $('scoreLine').textContent =
      `Score ${score}. Videos play at ${s.allowThreshold} or more and are blocked at ${s.blockThreshold} or less.`;
  }
});

// Count this block once (not on page reloads).
(async () => {
  const nav = performance.getEntriesByType('navigation')[0];
  if (nav && nav.type === 'reload') return;
  const day = EB.todayKey();
  const { stats } = await chrome.storage.local.get('stats');
  const blocked = (stats && stats.date === day ? stats.blocked : 0) + 1;
  await chrome.storage.local.set({ stats: { date: day, blocked } });
})();

// "Always allow this channel" — only for uncertain or allow-list blocks.
const channelEntry = params.get('handle') || params.get('cid') || params.get('channel') || '';
if (videoId && channelEntry && (reason === 'uncertain' || reason === 'allowlist')) {
  const name = params.get('channel') || channelEntry;
  const btn = $('allowChannel');
  btn.hidden = false;
  btn.textContent = `Always allow ${name}`;
  btn.addEventListener('click', async () => {
    if (!confirm(`Add “${name}” to your allow list? Every video from this channel will play.`)) return;
    const { allowedChannels } = await chrome.storage.sync.get({ allowedChannels: [] });
    if (!allowedChannels.includes(channelEntry)) allowedChannels.push(channelEntry);
    await chrome.storage.sync.set({ allowedChannels });
    location.replace(`https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`);
  });
}

$('back').addEventListener('click', () => {
  if (history.length > 1) history.back();
  else location.href = 'https://www.youtube.com/';
});

$('search').addEventListener('submit', (e) => {
  e.preventDefault();
  const q = $('q').value.trim();
  location.href = q
    ? `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`
    : 'https://www.youtube.com/';
});

$('settings').addEventListener('click', () => chrome.runtime.openOptionsPage());