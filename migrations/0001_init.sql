CREATE TABLE IF NOT EXISTS users (
  username_lower TEXT PRIMARY KEY,
  username TEXT NOT NULL,
  avatar TEXT NOT NULL DEFAULT '😹',
  bio TEXT NOT NULL DEFAULT 'Making you laugh, one meme at a time! 😎',
  password_hash TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  username TEXT NOT NULL,
  is_admin INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS app_config (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS videos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner TEXT NOT NULL,
  title TEXT NOT NULL,
  cat INTEGER NOT NULL DEFAULT 0,
  dur INTEGER NOT NULL DEFAULT 60,
  aspect_ratio TEXT NOT NULL DEFAULT '9:16',
  thumb_path TEXT,
  video_path TEXT,
  views INTEGER NOT NULL DEFAULT 0,
  shares INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

-- Advance autoincrement counter to 999 so uploaded videos start at ID 1000
INSERT OR IGNORE INTO videos (id, owner, title, cat, dur, aspect_ratio, views, shares, created_at)
VALUES (999, '__seed__', '__offset__', 0, 1, '9:16', 0, 0, '');
DELETE FROM videos WHERE id = 999;

CREATE TABLE IF NOT EXISTS video_stats (
  video_id INTEGER PRIMARY KEY,
  extra_views INTEGER NOT NULL DEFAULT 0,
  extra_shares INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS follows (
  actor_id TEXT NOT NULL,
  creator_key TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (actor_id, creator_key)
);

CREATE TABLE IF NOT EXISTS video_likes (
  actor_id TEXT NOT NULL,
  video_id INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (actor_id, video_id)
);

CREATE INDEX IF NOT EXISTS idx_video_likes_video_id ON video_likes(video_id);

CREATE TABLE IF NOT EXISTS video_bookmarks (
  actor_id TEXT NOT NULL,
  video_id INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (actor_id, video_id)
);

CREATE TABLE IF NOT EXISTS chats (
  id TEXT PRIMARY KEY,
  video_id INTEGER NOT NULL,
  parent_id TEXT,
  author TEXT NOT NULL,
  avatar TEXT NOT NULL,
  verified INTEGER NOT NULL DEFAULT 0,
  text TEXT NOT NULL,
  created_at TEXT NOT NULL,
  likes INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_chats_video_id ON chats(video_id);

CREATE TABLE IF NOT EXISTS chat_likes (
  actor_id TEXT NOT NULL,
  message_id TEXT NOT NULL,
  PRIMARY KEY (actor_id, message_id)
);

CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  actor TEXT NOT NULL,
  avatar TEXT NOT NULL,
  text TEXT NOT NULL,
  video_id INTEGER,
  is_read INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ad_orders (
  id TEXT PRIMARY KEY,
  adv TEXT NOT NULL,
  text TEXT NOT NULL,
  img TEXT NOT NULL,
  amt INTEGER NOT NULL,
  phone TEXT NOT NULL,
  owner TEXT NOT NULL,
  buyer_actor TEXT,
  vt TEXT NOT NULL,
  st TEXT NOT NULL,
  receipt TEXT,
  co TEXT,
  left_imp INTEGER NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ad_orders_owner ON ad_orders(owner);

CREATE TABLE IF NOT EXISTS ads (
  order_id TEXT PRIMARY KEY,
  n TEXT NOT NULL,
  tag TEXT NOT NULL,
  img TEXT,
  e TEXT NOT NULL DEFAULT '📢',
  dur INTEGER NOT NULL,
  skip INTEGER NOT NULL,
  owner TEXT NOT NULL,
  left_imp INTEGER NOT NULL,
  imp INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS wallets (
  wallet_key TEXT PRIMARY KEY,
  balance INTEGER NOT NULL DEFAULT 0
);

INSERT OR IGNORE INTO wallets (wallet_key, balance) VALUES ('platform', 0);
INSERT OR IGNORE INTO wallets (wallet_key, balance) VALUES ('commission_private', 0);

CREATE TABLE IF NOT EXISTS wallet_tx (
  id TEXT PRIMARY KEY,
  wallet_key TEXT NOT NULL,
  type TEXT NOT NULL,
  amount INTEGER NOT NULL,
  ref TEXT NOT NULL,
  status TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_wallet_tx_wallet_key ON wallet_tx(wallet_key);

CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entry TEXT NOT NULL
);

INSERT OR IGNORE INTO notifications (id, actor, avatar, text, video_id, is_read, created_at)
VALUES
  ('n1', 'FunnyKing', '😹', 'started following you', NULL, 0, '5m'),
  ('n2', 'LaughMaster', '👶', 'liked your video', NULL, 0, '12m'),
  ('n3', 'MemeLord', '🤣', 'shared your video', NULL, 0, '1h');
