import {
  AdItem,
  AppNotification,
  AppState,
  CategoryDef,
  ChatMessage,
  CreatorDef,
  CreatorInfo,
  VideoItem,
} from '../types';

export const TILL_NUMBER = '123456';
export const PHONE_REGEX = /^(?:\+?254|0)?[17]\d{8}$/;

export const PACKAGES: Record<number, { imp: number; dur: number; skip: number }> = {
  500: { imp: 100, dur: 6, skip: 3 },
  1200: { imp: 300, dur: 8, skip: 4 },
  2500: { imp: 800, dur: 10, skip: 5 },
};

export type FeedCategoryFilter = 'all' | 'comedy' | 'gaming' | 'tech' | 'animals' | 'saved';

export const FEED_CATEGORIES: { id: FeedCategoryFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'comedy', label: 'Comedy' },
  { id: 'gaming', label: 'Gaming' },
  { id: 'tech', label: 'Tech' },
  { id: 'animals', label: 'Animals' },
  { id: 'saved', label: 'Saved' },
];

export function matchesFeedCategory(video: VideoItem, filter: FeedCategoryFilter): boolean {
  if (filter === 'all') return true;

  const catName = CATS[video.c]?.name || '';
  const haystack = `${catName} ${video.t} ${video.text} ${video.description || ''}`.toLowerCase();

  switch (filter) {
    case 'gaming':
      return video.c === 4 || /\b(gam(e|er|ing)|lag|clutch|rage|fps|xbox|ps5|controller)\b/.test(haystack);
    case 'tech':
      return (
        video.c === 0 ||
        /\b(ai|bot|tech|future|email|network|code|coding|app|software|cyber|robot)\b/.test(haystack)
      );
    case 'animals':
      return (
        video.c === 5 ||
        /\b(animal|pet|pets|cat|cats|dog|dogs|doggo|puppy|kitten|lion|snack)\b/.test(haystack)
      );
    case 'comedy':
      return (
        [1, 2, 3, 6, 7, 8, 9, 10, 11].includes(video.c) ||
        /\b(comedy|funny|laugh|meme|joke|mood|monday|lol|boss|twist|replay)\b/.test(haystack)
      );
    case 'saved':
      return true;
  }
}

export const CATS: CategoryDef[] = [
  {
    name: 'AI & LIFE',
    emoji: '😹',
    gradient: ['#7c3aed', '#1e1b4b'],
    overlayText: 'GOOD VIBES ONLY!',
    titles: ['Stay Happy Always 😂', 'Bot Made Me Laugh 🤖', 'Future Vibes 🚀'],
  },
  {
    name: 'RELATABLE MODERN LIFE',
    emoji: '👶',
    gradient: ['#0284c7', '#0f172a'],
    overlayText: 'MONDAY AGAIN?',
    titles: ['Monday Mood 😂', 'Alarm Clock Lies ⏰', 'Coffee First ☕'],
  },
  {
    name: 'FUNNY SHORTS',
    emoji: '🐶',
    gradient: ['#16a34a', '#052e16'],
    overlayText: 'LIKE A BOSS',
    titles: ['Like a Boss 😎', 'Wait For It 👀', 'Plot Twist 😂'],
  },
  {
    name: 'CULTURE & TRENDS',
    emoji: '🤣',
    gradient: ['#ea580c', '#431407'],
    overlayText: 'BEST MEME EVER!',
    titles: ['Best Meme Ever 😂', 'Main Character Energy ✨', 'Vibe Check 🔥'],
  },
  {
    name: 'GAMING MEMES',
    emoji: '😼',
    gradient: ['#2563eb', '#1e1b4b'],
    overlayText: 'PRO GAMER',
    titles: ['Pro Gamer 😎', 'Lag Spike Rage 🎮', 'Clutch Moment 🏆'],
  },
  {
    name: 'ANIMALS & PETS',
    emoji: '🦁',
    gradient: ['#d97706', '#451a03'],
    overlayText: 'HAVE FUN!',
    titles: ['Cat Boss 🐱', 'Doggo Zoomies 🐕', 'Snack Time 🦴'],
  },
  {
    name: 'RELATIONSHIPS',
    emoji: '💔',
    gradient: ['#db2777', '#500724'],
    overlayText: 'WHO TEXTS FIRST?',
    titles: ['Who Texts First? 📱', 'Dinner Debate 🍕', 'Typing... 💬'],
  },
  {
    name: 'AFRICAN MEMES',
    emoji: '🌍',
    gradient: ['#16a34a', '#facc15'],
    overlayText: 'ONLY IN AFRICA',
    titles: ['Mama Said No 😂', 'Matatu Vibes 🚌', 'Network Loading... 📶'],
  },
  {
    name: 'SPORTS MEMES',
    emoji: '⚽',
    gradient: ['#0ea5e9', '#0c4a6e'],
    overlayText: 'WHAT A GOAL!',
    titles: ['Referee Why? 🟨', 'Offside Again 🚩', 'Fan Reactions 😱'],
  },
  {
    name: 'WORK & BUSINESS MEMES',
    emoji: '💼',
    gradient: ['#64748b', '#0f172a'],
    overlayText: 'MEETING AGAIN?',
    titles: ['Could Be an Email 📧', 'Friday 4:59 PM ⏰', 'Boss Mode 😤'],
  },
  {
    name: 'CELEBRITY MEMES',
    emoji: '⭐',
    gradient: ['#a855f7', '#4c1d95'],
    overlayText: 'RED CARPET FAIL',
    titles: ['Star Slip 😂', 'Awkward Interview 🎤', 'Plot Twist 🎬'],
  },
  {
    name: 'TRENDING MEMES',
    emoji: '🔥',
    gradient: ['#ef4444', '#7f1d1d'],
    overlayText: 'TRENDING NOW',
    titles: ['Viral in 5 Min 🚀', 'Trend Check 💃', 'You Laughed 😆'],
  },
];

export const USERS: CreatorDef[] = [
  { name: 'FunnyKing', emoji: '😹', followers: 12500, bio: 'Making you laugh, one meme at a time! 😎' },
  { name: 'LaughMaster', emoji: '👶', followers: 8700, bio: 'Daily dose of giggles' },
  { name: 'BossDog', emoji: '🐶', followers: 15200, bio: 'Living like a boss' },
  { name: 'MemeLord', emoji: '🤣', followers: 10800, bio: 'Culture, trends, chaos' },
  { name: 'GamerTom', emoji: '😼', followers: 9600, bio: 'Rage quit champion' },
  { name: 'AfroJokes', emoji: '🌍', followers: 22300, bio: 'Funny from Nairobi to Lagos' },
];

export const DEFAULT_ADS: AdItem[] = [
  { n: 'Jumia', tag: 'Shop smart. Delivered fast.', e: '🛍️', dur: 8, skip: 3, imp: 0 },
  { n: 'Safaricom', tag: 'Be Limitless.', e: '📶', dur: 6, skip: 0, imp: 0 },
  { n: 'Tusker', tag: 'Enjoy responsibly.', e: '🍺', dur: 7, skip: 4, imp: 0 },
];

export const INITIAL_NOTIFICATIONS: AppNotification[] = [
  { id: 'n1', actor: 'FunnyKing', avatar: '😹', text: 'started following you', read: false, time: '5m' },
  { id: 'n2', actor: 'LaughMaster', avatar: '👶', text: 'liked your video', read: false, time: '12m' },
  { id: 'n3', actor: 'MemeLord', avatar: '🤣', text: 'shared your video', read: false, time: '1h' },
];

export function buildDefaultChats(video: VideoItem): ChatMessage[] {
  const creator = typeof video.u === 'number' ? USERS[video.u] : null;
  const creatorName = creator ? creator.name : String(video.u);
  const creatorAvatar = creator ? creator.emoji : '🙂';
  const peer = USERS[((typeof video.u === 'number' ? video.u : 0) + 1) % USERS.length];
  const peer2 = USERS[((typeof video.u === 'number' ? video.u : 0) + 2) % USERS.length];

  const r1 = `c_${video.id}_1`;
  const r2 = `c_${video.id}_2`;
  const r3 = `c_${video.id}_3`;
  const r4 = `c_${video.id}_4`;

  return [
    {
      id: r1,
      videoId: video.id,
      parentId: null,
      author: peer.name,
      avatar: peer.emoji,
      verified: true,
      text: `😂 "${video.t}" had me crying fr 💀`,
      createdAt: '14m',
      likes: 24 + (video.id % 19),
    },
    {
      id: r2,
      videoId: video.id,
      parentId: r1,
      author: creatorName,
      avatar: creatorAvatar,
      verified: true,
      text: 'Appreciate it! Wait till you see the next drop 🔥',
      createdAt: '9m',
      likes: 11 + (video.id % 7),
    },
    {
      id: r3,
      videoId: video.id,
      parentId: r2,
      author: peer2.name,
      avatar: peer2.emoji,
      verified: true,
      text: 'Already followed so I get notified immediately 🔔😎',
      createdAt: '4m',
      likes: 6,
    },
    {
      id: r4,
      videoId: video.id,
      parentId: null,
      author: peer2.name,
      avatar: peer2.emoji,
      verified: true,
      text: 'Replay button working overtime today 🤣',
      createdAt: '2m',
      likes: 9 + (video.id % 5),
    },
  ];
}

export function buildSeedVideos(): VideoItem[] {
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const list: VideoItem[] = [];
  CATS.forEach((c, ci) => {
    c.titles.forEach((t, k) => {
      const id = list.length + 1;
      list.push({
        id,
        u: (ci + k) % 6,
        t,
        c: ci,
        dur: 8,
        views: Math.floor(3000 + rnd() * 13000),
        likes: Math.floor(800 + rnd() * 2600),
        shares: Math.floor(300 + rnd() * 700),
        text: c.overlayText,
        aspectRatio: id % 2 === 1 ? '16:9' : '9:16',
        file: true,
        url: `/api/videos/${id}/mp4`,
      });
    });
  });

  if (list[0]) Object.assign(list[0], { dur: 8, views: 12500, likes: 2100, shares: 728 });
  if (list[3]) Object.assign(list[3], { dur: 8, views: 8700, likes: 1600, shares: 503 });
  if (list[6]) Object.assign(list[6], { dur: 8, views: 15200, likes: 3100, shares: 995 });
  if (list[9]) Object.assign(list[9], { dur: 8, views: 10800, likes: 1900, shares: 611 });
  if (list[12]) Object.assign(list[12], { dur: 8, views: 9600, likes: 1500, shares: 472 });
  return list;
}

export const SEED_VIDEOS: VideoItem[] = buildSeedVideos();

export function fmt(n: number): string {
  if (n >= 1e6) return (n / 1e6).toFixed(1).replace('.0', '') + 'M';
  if (n >= 1e3) return (n / 1e3).toFixed(1).replace('.0', '') + 'K';
  return '' + n;
}

export function mmss(s: number): string {
  const sec = Math.max(0, Math.floor(s));
  return Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0');
}

export function rid(prefix: string): string {
  return prefix + Math.random().toString(36).slice(2, 8).toUpperCase();
}

export function resolveCreator(u: number | string, state: AppState): CreatorInfo {
  if (typeof u === 'number') {
    const def = USERS[u] || USERS[0];
    return {
      key: 'u' + u,
      name: def.name,
      avatar: def.emoji,
      baseFollowers: def.followers,
      bio: def.bio,
      isMe: false,
    };
  }
  const knownUser = state.users?.[u];
  const isCurrentUser = Boolean(state.me && u.toLowerCase() === state.me.toLowerCase());
  return {
    key: 'me:' + u,
    name: isCurrentUser && state.me ? state.me : knownUser?.username || u,
    avatar: (isCurrentUser && state.avatar) || knownUser?.avatar || '🙂',
    baseFollowers: 0,
    bio: (isCurrentUser && state.bio) || knownUser?.bio || 'New creator on MEME.COM',
    isMe: isCurrentUser,
  };
}

export function parseCreatorKey(key: string): number | string {
  if (key.startsWith('u') && !key.startsWith('me:')) {
    return Number(key.slice(1));
  }
  return key.startsWith('me:') ? key.slice(3) : key;
}

export function drawMemeFrame(
  canvas: HTMLCanvasElement,
  video: VideoItem,
  t: number,
  playingBig: boolean
) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const w = canvas.width;
  const h = canvas.height;
  const cat = CATS[video.c] || CATS[11];

  const g = ctx.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, cat.gradient[0]);
  g.addColorStop(1, cat.gradient[1]);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);

  // Animated shimmer sweep during playback
  const sweep = ((t * 0.25) % 1.4) - 0.2;
  const sg = ctx.createLinearGradient(w * sweep, 0, w * (sweep + 0.3), h);
  sg.addColorStop(0, 'rgba(255,255,255,0)');
  sg.addColorStop(0.5, 'rgba(255,255,255,0.12)');
  sg.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = sg;
  ctx.fillRect(0, 0, w, h);

  // Subtle depth glow behind emoji
  ctx.fillStyle = 'rgba(0,0,0,0.22)';
  ctx.beginPath();
  ctx.arc(w * 0.24, h * 0.52, Math.min(w, h) * 0.34, 0, Math.PI * 2);
  ctx.fill();

  const isPortrait = h > w;

  if (isPortrait) {
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    ctx.font = `${Math.round(w * 0.34)}px sans-serif`;
    ctx.fillText(cat.emoji, w * 0.5, h * 0.35 + Math.sin(t * 4) * h * 0.025);

    const lines = (video.text || cat.overlayText).split(' ');
    const fontSize = playingBig ? Math.round(w * 0.11) : Math.round(w * 0.1);
    ctx.font = `900 ${fontSize}px system-ui, sans-serif`;
    ctx.lineWidth = Math.max(4, Math.round(fontSize * 0.16));
    ctx.strokeStyle = '#000';
    ctx.fillStyle = '#fde047';

    lines.slice(0, 4).forEach((word, idx) => {
      const yPos = h * 0.6 + idx * fontSize * 1.05;
      ctx.strokeText(word, w * 0.5, yPos);
      ctx.fillText(word, w * 0.5, yPos);
    });
    ctx.textAlign = 'left';
    return;
  }

  // Landscape (16:9 / banner) layout
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.font = `${Math.round(h * 0.52)}px sans-serif`;
  ctx.fillText(cat.emoji, w * 0.08, h * 0.52 + Math.sin(t * 4) * h * 0.04);

  const lines = (video.text || cat.overlayText).split(' ');
  const fontSize = playingBig ? Math.round(h * 0.17) : Math.round(h * 0.16);
  ctx.font = `900 ${fontSize}px system-ui, sans-serif`;
  ctx.lineWidth = Math.max(4, Math.round(fontSize * 0.16));
  ctx.strokeStyle = '#000';
  ctx.fillStyle = '#fde047';

  lines.slice(0, 3).forEach((word, idx) => {
    const yPos = h * (0.28 + idx * 0.24);
    ctx.strokeText(word, w * 0.48, yPos);
    ctx.fillText(word, w * 0.48, yPos);
  });
}

export const INITIAL_STATE: AppState = {
  me: null,
  avatar: '🙂',
  bio: '',
  users: {},
  f: [],
  l: [],
  saved: [],
  vw: [],
  n: [],
  notifications: INITIAL_NOTIFICATIONS,
  chats: {},
  chatLikes: [],
  ad: { imp: 0, done: 0, skip: 0 },
  ads: [],
  orders: [],
  w: { platform: 0, commission_private: 0 },
  tx: [],
  log: [],
};
