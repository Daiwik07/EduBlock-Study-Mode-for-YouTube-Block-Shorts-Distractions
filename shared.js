/* EduBlock — shared defaults and the video classifier.
   Loaded by the content script, background worker, popup, options and blocked pages. */
(function (g) {
  'use strict';

  const DEFAULTS = {
    enabled: true,
    filterMode: 'hybrid',        // 'hybrid' | 'keywords' | 'allowlist' | 'none'
    blockShorts: true,
    hideRecommendations: true,
    blockUncertain: true,
    allowThreshold: 2,           // score >= this -> allowed
    blockThreshold: -2,          // score <= this -> blocked; in between -> uncertain
    allowedChannels: [],
    blockedChannels: [],
    eduKeywords: [
      'lecture', 'lesson', 'tutorial', 'course', 'class', 'chapter', 'explained', 'explainer',
      'how to', 'how does', 'how do', 'what is', 'what are', 'why do', 'why does', 'why is',
      'documentary', 'learn', 'learning', 'study', 'education', 'educational', 'science',
      'physics', 'chemistry', 'biology', 'mathematics', 'math', 'maths', 'calculus', 'algebra',
      'geometry', 'trigonometry', 'statistics', 'probability', 'economics', 'history',
      'geography', 'civics', 'philosophy', 'psychology', 'literature', 'grammar', 'vocabulary',
      'programming', 'coding', 'computer science', 'python', 'javascript', 'java', 'c++', 'sql',
      'data structures', 'algorithms', 'machine learning', 'engineering', 'electronics',
      'astronomy', 'anatomy', 'medicine', 'accounting', 'finance', 'exam', 'revision',
      'practice problems', 'solved examples', 'theorem', 'proof', 'derivation', 'experiment',
      'ncert', 'cbse', 'jee', 'neet', 'upsc', 'gcse', 'a level', 'khan academy', 'crash course',
      'ted-ed', 'opencourseware', 'masterclass', 'seminar', 'workshop'
    ],
    distractionKeywords: [
      'prank', 'pranks', 'reacts', 'reacting', 'reaction video', 'meme', 'memes', 'funny',
      'funniest', 'comedy', 'stand up comedy', 'roast', 'fails', 'try not to laugh',
      'compilation', 'vlog', 'gameplay', "let's play", 'speedrun', 'minecraft', 'fortnite',
      'roblox', 'gta', 'free fire', 'pubg', 'bgmi', 'valorant', 'among us', 'tiktok', 'trailer',
      'teaser', 'official video', 'music video', 'lyrics', 'lyric video', 'official audio',
      'full movie', 'web series', 'gossip', 'celebrity', 'unboxing', 'haul', 'asmr', 'mukbang',
      'skibidi', 'rizz', 'storytime', 'highlights', 'last to leave', '24 hours', '#shorts'
    ],
    apiKey: ''
  };

  const CATEGORY_NAMES = {
    '1': 'Film & Animation', '2': 'Autos & Vehicles', '10': 'Music', '15': 'Pets & Animals',
    '17': 'Sports', '19': 'Travel & Events', '20': 'Gaming', '22': 'People & Blogs',
    '23': 'Comedy', '24': 'Entertainment', '25': 'News & Politics', '26': 'Howto & Style',
    '27': 'Education', '28': 'Science & Technology', '29': 'Nonprofits & Activism'
  };

  const CATEGORY_WEIGHTS = {
    'Education': 3,
    'Science & Technology': 2,
    'Howto & Style': 1,
    'News & Politics': 0,
    'Nonprofits & Activism': 0,
    'People & Blogs': 0,
    'Autos & Vehicles': -1,
    'Pets & Animals': -1,
    'Travel & Events': -1,
    'Film & Animation': -2,
    'Sports': -2,
    'Music': -2,
    'Comedy': -3,
    'Entertainment': -3,
    'Gaming': -4
  };

  const reCache = new Map();
  function keywordRegex(kw) {
    const key = kw.trim().toLowerCase();
    let re = reCache.get(key);
    if (!re) {
      const body = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
      re = new RegExp('(?:^|[^\\p{L}\\p{N}])' + body + '(?![\\p{L}\\p{N}])', 'iu');
      reCache.set(key, re);
    }
    return re;
  }

  function findKeywords(text, list) {
    const found = [];
    if (!text || !Array.isArray(list)) return found;
    for (const kw of list) {
      if (typeof kw !== 'string' || !kw.trim()) continue;
      if (keywordRegex(kw).test(text)) found.push(kw.trim().toLowerCase());
    }
    return found;
  }

  // Accepts "@handle", channel URLs, "UC…" IDs or plain channel names.
  function normalizeChannel(entry) {
    let s = String(entry || '').trim();
    if (!s) return '';
    const m = /youtube\.com\/(?:(@[^/?#\s]+)|channel\/(UC[\w-]+))/i.exec(s);
    if (m) s = m[1] || m[2];
    try { s = decodeURIComponent(s); } catch (_) { /* keep as typed */ }
    return s.toLowerCase();
  }

  function channelKeys(v) {
    const keys = new Set();
    for (const raw of [v.handle, v.channelId, v.channelName]) {
      const n = normalizeChannel(raw);
      if (!n) continue;
      keys.add(n);
      if (n.startsWith('@')) keys.add(n.slice(1));
    }
    return keys;
  }

  function onList(v, list) {
    if (!Array.isArray(list) || !list.length) return false;
    const keys = channelKeys(v);
    return list.some((e) => {
      const n = normalizeChannel(e);
      return n && (keys.has(n) || keys.has(n.replace(/^@/, '')));
    });
  }

  /* video: { title, description, tags[], category, channelName, handle, channelId } */
  function classify(v, s) {
    s = s || DEFAULTS;
    if (onList(v, s.blockedChannels)) {
      return { verdict: 'block', source: 'blocklist', score: null, reasons: ['Channel is on your block list'] };
    }
    if (onList(v, s.allowedChannels)) {
      return { verdict: 'allow', source: 'allowlist', score: null, reasons: ['Channel is on your allow list'] };
    }
    if (s.filterMode === 'none') {
      return { verdict: 'allow', source: 'none', score: null, reasons: ['Video filtering is off'] };
    }
    if (s.filterMode === 'allowlist') {
      return { verdict: 'block', source: 'allowlist-only', score: null, reasons: ['Allow-list-only mode: this channel isn’t on your allow list'] };
    }

    const title = v.title || '';
    const extra = (v.description || '') + '\n' + (v.tags || []).join(', ');
    const tEdu = findKeywords(title, s.eduKeywords);
    const tBad = findKeywords(title, s.distractionKeywords);
    const xEdu = findKeywords(extra, s.eduKeywords).filter((k) => !tEdu.includes(k));
    const xBad = findKeywords(extra, s.distractionKeywords).filter((k) => !tBad.includes(k));
    const edu = Math.min(4, tEdu.length * 2 + xEdu.length);
    const bad = Math.min(5, tBad.length * 2 + xBad.length);

    let score = edu - bad;
    const reasons = [];
    if (edu) reasons.push(`Learning keywords +${edu}: ${[...tEdu, ...xEdu].slice(0, 6).join(', ')}`);
    if (bad) reasons.push(`Distraction keywords −${bad}: ${[...tBad, ...xBad].slice(0, 6).join(', ')}`);
    if (!edu && !bad) reasons.push('No learning or distraction keywords found');

    if (s.filterMode === 'hybrid') {
      if (v.category) {
        const w = CATEGORY_WEIGHTS[v.category] ?? 0;
        score += w;
        reasons.push(`YouTube category “${v.category}” ${w >= 0 ? '+' : '−'}${Math.abs(w)}`);
      } else {
        reasons.push('YouTube category not available');
      }
    }

    const verdict = score >= s.allowThreshold ? 'allow' : score <= s.blockThreshold ? 'block' : 'uncertain';
    return { verdict, source: 'score', score, reasons };
  }

  const isBlocked = (r, s) =>
    r.verdict === 'block' || (r.verdict === 'uncertain' && !!(s || DEFAULTS).blockUncertain);

  const todayKey = () => new Date().toLocaleDateString('en-CA'); // YYYY-MM-DD, local time

  g.EduBlock = { DEFAULTS, CATEGORY_NAMES, CATEGORY_WEIGHTS, classify, isBlocked, normalizeChannel, todayKey };
})(globalThis);