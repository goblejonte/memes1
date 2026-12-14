import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const DATA_DIR = path.resolve(process.cwd(), 'data');
export const UPLOADS_DIR = path.resolve(DATA_DIR, 'uploads');
const DB_PATH = path.resolve(DATA_DIR, 'memes.db');

fs.mkdirSync(UPLOADS_DIR, { recursive: true });

export const db = new DatabaseSync(DB_PATH);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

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

  CREATE TABLE IF NOT EXISTS wallet_tx (
    id TEXT PRIMARY KEY,
    wallet_key TEXT NOT NULL,
    type TEXT NOT NULL,
    amount INTEGER NOT NULL,
    ref TEXT NOT NULL,
    status TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS audit_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    entry TEXT NOT NULL
  );
`);

try {
  db.exec('ALTER TABLE ad_orders ADD COLUMN buyer_actor TEXT');
} catch {
  // column already exists
}

// Seed initial auto-increment offset for uploaded videos so they never collide with seed IDs 1..36
const seqRow = db
  .prepare("SELECT seq FROM sqlite_sequence WHERE name = 'videos'")
  .get() as { seq: number } | undefined;
if (!seqRow) {
  db.prepare("INSERT INTO sqlite_sequence (name, seq) VALUES ('videos', 999)").run();
}

// Seed initial wallets if missing
db.prepare("INSERT OR IGNORE INTO wallets (wallet_key, balance) VALUES ('platform', 0)").run();
db.prepare("INSERT OR IGNORE INTO wallets (wallet_key, balance) VALUES ('commission_private', 0)").run();

// Seed initial notifications once if table is empty
const notifCount = db.prepare('SELECT COUNT(*) as cnt FROM notifications').get() as { cnt: number };
if (notifCount.cnt === 0) {
  const ins = db.prepare(
    'INSERT INTO notifications (id, actor, avatar, text, video_id, is_read, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)'
  );
  ins.run('n1', 'FunnyKing', '😹', 'started following you', null, '5m');
  ins.run('n2', 'LaughMaster', '👶', 'liked your video', null, '12m');
  ins.run('n3', 'MemeLord', '🤣', 'shared your video', null, '1h');
}

export function hashSecret(secret: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(secret, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifySecret(secret: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, hex] = parts;
  const expected = Buffer.from(hex, 'hex');
  const actual = crypto.scryptSync(secret, salt, 64);
  if (expected.length !== actual.length) return false;
  return crypto.timingSafeEqual(expected, actual);
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function addAuditLog(entry: string): void {
  const line = `${new Date().toLocaleTimeString()}  ${entry}`;
  db.prepare('INSERT INTO audit_logs (entry) VALUES (?)').run(line);
  db.prepare(
    'DELETE FROM audit_logs WHERE id NOT IN (SELECT id FROM audit_logs ORDER BY id DESC LIMIT 20)'
  ).run();
}

export function runInTransaction<T>(fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
