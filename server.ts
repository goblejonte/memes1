import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import {
  addAuditLog,
  db,
  hashSecret,
  hashToken,
  runInTransaction,
  UPLOADS_DIR,
  verifySecret,
} from './server/db.ts';
import {
  ensureSeedMp4,
  prewarmSeedMp4s,
  streamMp4WithRange,
} from './server/mp4.ts';

const PORT = 3000;
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const USERNAME_RE = /^[a-zA-Z0-9_]{2,20}$/;
const PHONE_RE = /^(?:\+?254|0)?[17]\d{8}$/;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_VIDEO_BYTES = 10 * 1024 * 1024;
const SESSION_COOKIE_NAME = 'mc_session';
const ADMIN_COOKIE_NAME = 'mc_admin';

const PACKAGES: Record<number, { imp: number; dur: number; skip: number }> = {
  500: { imp: 100, dur: 6, skip: 3 },
  1200: { imp: 300, dur: 8, skip: 4 },
  2500: { imp: 800, dur: 10, skip: 5 },
};

const IMAGE_MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
};

const VIDEO_MIME_TO_EXT: Record<string, string> = {
  'video/mp4': '.mp4',
  'video/webm': '.webm',
  'video/quicktime': '.mov',
  'video/ogg': '.ogv',
};

const MIME_TO_EXT: Record<string, string> = {
  ...IMAGE_MIME_TO_EXT,
  ...VIDEO_MIME_TO_EXT,
};

interface AuthSession {
  username: string;
  isAdmin: boolean;
  tokenHash: string;
}

function rid(prefix: string): string {
  return prefix + crypto.randomBytes(4).toString('hex').toUpperCase();
}

function saveDataUrlImage(dataUrl: string): string {
  const match = dataUrl.match(/^data:(image\/(?:jpeg|jpg|png|webp|gif));base64,([A-Za-z0-9+/=]+)$/);
  if (!match) {
    throw new Error('Unsupported image format. Use JPG, PNG, WebP, or GIF.');
  }
  const mime = match[1];
  const ext = MIME_TO_EXT[mime] || '.jpg';
  const buffer = Buffer.from(match[2], 'base64');
  if (buffer.length > 5 * 1024 * 1024) {
    throw new Error('Image must be under 5 MB.');
  }
  const filename = `${crypto.randomUUID()}${ext}`;
  const targetPath = path.resolve(UPLOADS_DIR, filename);
  if (!targetPath.startsWith(UPLOADS_DIR + path.sep)) {
    throw new Error('Invalid upload path.');
  }
  fs.writeFileSync(targetPath, buffer);
  return `/uploads/${filename}`;
}

function sanitizeAvatarInput(avatar?: string): string {
  if (!avatar || typeof avatar !== 'string') return '😹';
  const trimmed = avatar.trim();
  if (trimmed.startsWith('data:image/')) {
    return saveDataUrlImage(trimmed);
  }
  if (trimmed.startsWith('/uploads/')) {
    return trimmed;
  }
  return trimmed.slice(0, 12) || '😹';
}

function parseCookies(req: Request): Record<string, string> {
  const raw = req.header('cookie') || '';
  const map: Record<string, string> = {};
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    try {
      map[k] = decodeURIComponent(v);
    } catch {
      map[k] = v;
    }
  }
  return map;
}

function isHttpsReq(req: Request): boolean {
  return req.secure || req.header('x-forwarded-proto') === 'https';
}

function setSessionCookie(res: Response, req: Request, name: string, value: string, maxAgeSec: number) {
  const encoded = encodeURIComponent(value);
  if (isHttpsReq(req)) {
    const isCrossSite = req.header('sec-fetch-site') === 'cross-site';
    if (isCrossSite) {
      res.append(
        'Set-Cookie',
        `${name}=${encoded}; Path=/; Max-Age=${maxAgeSec}; HttpOnly; Secure; SameSite=None; Partitioned`
      );
    } else {
      res.append(
        'Set-Cookie',
        `${name}=${encoded}; Path=/; Max-Age=${maxAgeSec}; HttpOnly; Secure; SameSite=Lax`
      );
    }
  } else {
    res.append('Set-Cookie', `${name}=${encoded}; Path=/; Max-Age=${maxAgeSec}; HttpOnly; SameSite=Lax`);
  }
}

function getAuthSession(req: Request, preferAdmin = false): AuthSession | null {
  const cookies = parseCookies(req);
  const header = req.header('authorization') || '';
  const bearerToken = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  const rawToken = preferAdmin
    ? bearerToken || cookies[ADMIN_COOKIE_NAME] || ''
    : cookies[SESSION_COOKIE_NAME] || bearerToken || '';
  if (!rawToken || rawToken.length < 16) return null;
  const tokenHash = hashToken(rawToken);
  const row = db
    .prepare('SELECT username, is_admin, expires_at FROM sessions WHERE token_hash = ?')
    .get(tokenHash) as { username: string; is_admin: number; expires_at: number } | undefined;
  if (!row || row.expires_at < Date.now()) {
    if (row) {
      db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
    }
    return null;
  }
  return {
    username: row.username,
    isAdmin: Boolean(row.is_admin),
    tokenHash,
  };
}

function getActorId(req: Request, session: AuthSession | null): string {
  if (session && session.username && session.username !== '__admin__') {
    return `me:${session.username}`;
  }
  const rawVisitor = (req.header('x-visitor-id') || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32);
  return rawVisitor ? `guest:${rawVisitor}` : 'guest:anon';
}

function createSession(username: string, isAdmin: boolean): string {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashToken(rawToken);
  db.prepare(
    'INSERT INTO sessions (token_hash, username, is_admin, created_at, expires_at) VALUES (?, ?, ?, ?, ?)'
  ).run(tokenHash, username, isAdmin ? 1 : 0, new Date().toISOString(), Date.now() + SESSION_TTL_MS);
  return rawToken;
}

function requireUser(req: Request, res: Response): AuthSession | null {
  const session = getAuthSession(req, false);
  if (!session || !session.username || session.username === '__admin__') {
    res.status(401).json({ error: 'Please create a profile or log in first.' });
    return null;
  }
  return session;
}

function requireAdmin(req: Request, res: Response): AuthSession | null {
  const session = getAuthSession(req, true);
  if (!session || !session.isAdmin) {
    res.status(403).json({ error: 'Admin authorization required.' });
    return null;
  }
  return session;
}

function collect100ToAdminTx(orderId: string, receipt?: string): boolean {
  const order = db.prepare('SELECT * FROM ad_orders WHERE id = ?').get(orderId) as
    | Record<string, any>
    | undefined;
  if (!order || order.st === 'collected_100' || order.st === 'paid') {
    return false;
  }
  const now = new Date().toLocaleString();
  const nextReceipt = receipt || order.receipt || null;
  db.prepare("UPDATE ad_orders SET st = 'collected_100', receipt = ? WHERE id = ?").run(
    nextReceipt,
    orderId
  );
  db.prepare("UPDATE wallets SET balance = balance + ? WHERE wallet_key = 'platform'").run(order.amt);
  db.prepare(
    'INSERT INTO wallet_tx (id, wallet_key, type, amount, ref, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(rid('TX'), 'platform', 'admin_collect', order.amt, order.id, 'completed', now);
  addAuditLog(`ADMIN COLLECT 100% ${order.id}: +KES ${order.amt} into Admin Wallet`);
  return true;
}

function deduct50AndCreditHostTx(orderId: string): boolean {
  const order = db.prepare('SELECT * FROM ad_orders WHERE id = ?').get(orderId) as
    | Record<string, any>
    | undefined;
  if (!order || order.st === 'paid') return false;
  if (order.st !== 'collected_100') {
    collect100ToAdminTx(orderId);
  }
  const updated = db.prepare('SELECT * FROM ad_orders WHERE id = ?').get(orderId) as Record<string, any>;
  if (!updated || updated.st === 'paid') return false;

  const hostShare = Math.floor(updated.amt / 2);
  const commissionShare = updated.amt - hostShare;
  const pkg = PACKAGES[updated.amt] || PACKAGES[500];
  const now = new Date().toLocaleString();

  db.prepare("UPDATE ad_orders SET st = 'paid' WHERE id = ?").run(orderId);
  db.prepare(
    "UPDATE wallets SET balance = MAX(0, balance - ?) WHERE wallet_key = 'platform'"
  ).run(updated.amt);
  db.prepare('INSERT OR IGNORE INTO wallets (wallet_key, balance) VALUES (?, 0)').run(updated.owner);
  db.prepare('UPDATE wallets SET balance = balance + ? WHERE wallet_key = ?').run(
    hostShare,
    updated.owner
  );
  db.prepare(
    "UPDATE wallets SET balance = balance + ? WHERE wallet_key = 'commission_private'"
  ).run(commissionShare);

  const txStmt = db.prepare(
    'INSERT INTO wallet_tx (id, wallet_key, type, amount, ref, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  );
  txStmt.run(rid('TX'), 'platform', 'admin_deduct', -hostShare, updated.id, 'completed', now);
  txStmt.run(rid('TX'), updated.owner, 'ad_earning', hostShare, updated.id, 'completed', now);
  txStmt.run(
    rid('TX'),
    'commission_private',
    'commission',
    commissionShare,
    updated.id,
    'completed',
    now
  );

  db.prepare(
    `INSERT OR REPLACE INTO ads (order_id, n, tag, img, e, dur, skip, owner, left_imp, imp)
     VALUES (?, ?, ?, ?, '📢', ?, ?, ?, ?, 0)`
  ).run(
    updated.id,
    updated.adv,
    updated.text,
    updated.img || null,
    pkg.dur,
    pkg.skip,
    updated.owner,
    pkg.imp
  );

  addAuditLog(
    `ADMIN DEDUCT 50% ${updated.id}: -${hostShare} -> host ${updated.owner} +${hostShare}, private commission +${commissionShare}`
  );
  return true;
}

function scheduleB2cCallback(txId: string) {
  setTimeout(() => {
    try {
      runInTransaction(() => {
        const tx = db
          .prepare('SELECT * FROM wallet_tx WHERE id = ?')
          .get(txId) as Record<string, any> | undefined;
        if (!tx || tx.status !== 'processing') return;
        const failed = Math.random() < 0.1;
        db.prepare('UPDATE wallet_tx SET status = ? WHERE id = ?').run(
          failed ? 'failed' : 'completed',
          txId
        );
        if (failed) {
          db.prepare('UPDATE wallets SET balance = balance + ? WHERE wallet_key = ?').run(
            -tx.amount,
            tx.wallet_key
          );
          db.prepare(
            'INSERT INTO wallet_tx (id, wallet_key, type, amount, ref, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
          ).run(
            rid('TX'),
            tx.wallet_key,
            'reversal',
            -tx.amount,
            tx.id,
            'completed',
            new Date().toLocaleString()
          );
        }
        addAuditLog(`B2C callback ${txId} -> ${failed ? 'failed' : 'completed'}`);
      });
    } catch {
      // ignore background timer error
    }
  }, 2500);
}

function getAllPublicUsersMap() {
  const rows = db
    .prepare('SELECT username, avatar, bio FROM users')
    .all() as { username: string; avatar: string; bio: string }[];
  const map: Record<string, { username: string; avatar: string; bio: string }> = {};
  for (const r of rows) {
    map[r.username] = r;
  }
  return map;
}

function buildBootstrapPayload(session: AuthSession | null, actorId: string) {
  const userRow =
    session && session.username !== '__admin__'
      ? (db
          .prepare('SELECT username, avatar, bio FROM users WHERE username_lower = ?')
          .get(session.username.toLowerCase()) as
          | { username: string; avatar: string; bio: string }
          | undefined)
      : undefined;

  const videosRows = db.prepare('SELECT * FROM videos ORDER BY id DESC').all() as Record<string, any>[];
  const statsRows = db.prepare('SELECT * FROM video_stats').all() as {
    video_id: number;
    extra_views: number;
    extra_shares: number;
  }[];
  const likeCountsRows = db
    .prepare('SELECT video_id, COUNT(*) as cnt FROM video_likes GROUP BY video_id')
    .all() as { video_id: number; cnt: number }[];

  const extraViews: Record<number, number> = {};
  const extraShares: Record<number, number> = {};
  for (const s of statsRows) {
    extraViews[s.video_id] = s.extra_views;
    extraShares[s.video_id] = s.extra_shares;
  }
  const extraLikes: Record<number, number> = {};
  for (const l of likeCountsRows) {
    extraLikes[l.video_id] = l.cnt;
  }

  const follows = (
    db
      .prepare('SELECT creator_key FROM follows WHERE actor_id = ?')
      .all(actorId) as { creator_key: string }[]
  ).map((r) => r.creator_key);

  const likedVideos = (
    db
      .prepare('SELECT video_id FROM video_likes WHERE actor_id = ?')
      .all(actorId) as { video_id: number }[]
  ).map((r) => r.video_id);

  const savedVideos = (
    db
      .prepare('SELECT video_id FROM video_bookmarks WHERE actor_id = ? ORDER BY created_at DESC')
      .all(actorId) as { video_id: number }[]
  ).map((r) => r.video_id);

  const chatLikes = (
    db
      .prepare('SELECT message_id FROM chat_likes WHERE actor_id = ?')
      .all(actorId) as { message_id: string }[]
  ).map((r) => r.message_id);

  const chatRows = db.prepare('SELECT * FROM chats').all() as Record<string, any>[];
  const chats: Record<number, any[]> = {};
  for (const c of chatRows) {
    if (!chats[c.video_id]) chats[c.video_id] = [];
    chats[c.video_id].push({
      id: c.id,
      videoId: c.video_id,
      parentId: c.parent_id,
      author: c.author,
      avatar: c.avatar,
      verified: Boolean(c.verified),
      text: c.text,
      createdAt: c.created_at,
      likes: c.likes,
    });
  }

  const notifications = (
    db.prepare('SELECT * FROM notifications ORDER BY rowid DESC LIMIT 40').all() as Record<
      string,
      any
    >[]
  )
    .reverse()
    .map((n) => ({
      id: n.id,
      actor: n.actor,
      avatar: n.avatar,
      text: n.text,
      videoId: n.video_id ?? undefined,
      read: Boolean(n.is_read),
      time: n.created_at,
    }));

  const ads = (db.prepare('SELECT * FROM ads').all() as Record<string, any>[]).map((a) => ({
    orderId: a.order_id,
    n: a.n,
    tag: a.tag,
    img: a.img || undefined,
    e: a.e,
    dur: a.dur,
    skip: a.skip,
    owner: a.owner,
    left: a.left_imp,
    imp: a.imp,
  }));

  const wallets: Record<string, number> = {};
  let userTx: any[] = [];
  let userOrders: any[] = [];

  if (userRow) {
    const myKey = `me:${userRow.username}`;
    const wRow = db
      .prepare('SELECT balance FROM wallets WHERE wallet_key = ?')
      .get(myKey) as { balance: number } | undefined;
    wallets[myKey] = wRow?.balance || 0;

    userTx = (
      db
        .prepare('SELECT * FROM wallet_tx WHERE wallet_key = ? ORDER BY rowid ASC')
        .all(myKey) as Record<string, any>[]
    ).map((t) => ({
      id: t.id,
      k: t.wallet_key,
      type: t.type,
      a: t.amount,
      ref: t.ref,
      st: t.status,
      d: t.created_at,
    }));

    userOrders = (
      db
        .prepare('SELECT * FROM ad_orders WHERE owner = ? ORDER BY rowid ASC')
        .all(myKey) as Record<string, any>[]
    ).map((o) => ({
      id: o.id,
      adv: o.adv,
      text: o.text,
      img: o.img,
      amt: o.amt,
      phone: o.phone,
      owner: o.owner,
      vt: o.vt,
      st: o.st,
      receipt: o.receipt || undefined,
      co: o.co || undefined,
      left: o.left_imp,
    }));
  }

  return {
    me: userRow ? userRow.username : null,
    avatar: userRow ? userRow.avatar : '🙂',
    bio: userRow ? userRow.bio : '',
    users: getAllPublicUsersMap(),
    uploadedVideos: videosRows.map((v) => ({
      id: v.id,
      u: v.owner,
      uname: v.owner,
      t: v.title,
      c: v.cat,
      dur: v.dur,
      views: v.views,
      likes: 0,
      shares: v.shares,
      text: v.title,
      aspectRatio: v.aspect_ratio === '16:9' ? '16:9' : '9:16',
      file: true,
      url: v.video_path || undefined,
      thumb: v.thumb_path || undefined,
    })),
    extraViews,
    extraShares,
    extraLikes,
    f: follows,
    l: likedVideos,
    saved: savedVideos,
    chatLikes,
    chats,
    notifications,
    ads,
    orders: userOrders,
    w: wallets,
    tx: userTx,
  };
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);

  // CSRF check for mutating /api/* requests
  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    const method = req.method.toUpperCase();
    if (method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE') {
      const origin = req.header('origin');
      const expectedHost = req.header('x-forwarded-host') || req.header('host') || '';
      let valid = false;
      if (origin && expectedHost) {
        try {
          if (new URL(origin).host === expectedHost) valid = true;
        } catch {
          valid = false;
        }
      }
      if (!valid && req.header('x-requested-with') === 'fetch') {
        valid = true;
      }
      if (!valid) {
        res.status(403).json({ error: 'Invalid request origin.' });
        return;
      }
    }
    next();
  });

  // Raw media upload route (must be before express.json)
  app.post(
    '/api/media/upload',
    express.raw({
      type: [
        'video/mp4',
        'video/webm',
        'video/quicktime',
        'video/ogg',
        'image/jpeg',
        'image/jpg',
        'image/png',
        'image/webp',
        'image/gif',
      ],
      limit: '11mb',
    }),
    (req: Request, res: Response) => {
      const session = requireUser(req, res);
      if (!session) return;

      const contentType = (req.header('content-type') || '').split(';')[0].trim().toLowerCase();
      const isVideo = Boolean(VIDEO_MIME_TO_EXT[contentType]);
      const isImage = Boolean(IMAGE_MIME_TO_EXT[contentType]);
      if (!isVideo && !isImage) {
        res.status(400).json({
          error: 'Unsupported file type. Upload MP4/WebM/MOV video or JPG/PNG/WebP/GIF image.',
        });
        return;
      }
      if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
        res.status(400).json({ error: 'Empty media file.' });
        return;
      }
      const maxBytes = isVideo ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES;
      if (req.body.length > maxBytes) {
        res.status(413).json({
          error: isVideo ? 'Video must be 10 MB or smaller.' : 'Image must be 5 MB or smaller.',
        });
        return;
      }

      const ext = isVideo ? VIDEO_MIME_TO_EXT[contentType] : IMAGE_MIME_TO_EXT[contentType];
      const fileBase = crypto.randomUUID();
      const filename = `${fileBase}${ext}`;
      const targetPath = path.resolve(UPLOADS_DIR, filename);
      if (!targetPath.startsWith(UPLOADS_DIR + path.sep)) {
        res.status(400).json({ error: 'Invalid file path.' });
        return;
      }
      fs.writeFileSync(targetPath, req.body);

      res.status(201).json({ url: `/uploads/${filename}` });
    }
  );

  app.use(express.json({ limit: '15mb' }));

  // Safe static serving for user-uploaded avatars & videos (with HTTP Range streaming for MP4)
  app.get('/uploads/:filename', (req: Request, res: Response) => {
    const rawName = path.basename(String(req.params.filename || ''));
    const safeName = rawName.replace(/[^a-zA-Z0-9._-]/g, '');
    if (!safeName || safeName !== rawName) {
      res.status(400).send('Invalid file name');
      return;
    }
    const targetPath = path.resolve(UPLOADS_DIR, safeName);
    if (!targetPath.startsWith(UPLOADS_DIR + path.sep) || !fs.existsSync(targetPath)) {
      res.status(404).send('Not found');
      return;
    }
    if (safeName.toLowerCase().endsWith('.mp4')) {
      streamMp4WithRange(req, res, targetPath);
      return;
    }
    res.sendFile(targetPath);
  });

  // Dedicated MP4 stream & download endpoint for all seed and uploaded videos
  app.get('/api/videos/:id/mp4', async (req: Request, res: Response) => {
    const videoId = Number(req.params.id);
    if (!Number.isFinite(videoId) || videoId <= 0) {
      res.status(400).json({ error: 'Invalid video ID.' });
      return;
    }

    const download = req.query.download === '1';
    const downloadName = download ? `memes-com-${videoId}.mp4` : undefined;

    try {
      const uploadedRow = db
        .prepare('SELECT video_path FROM videos WHERE id = ?')
        .get(videoId) as { video_path?: string } | undefined;

      if (uploadedRow?.video_path && uploadedRow.video_path.startsWith('/uploads/')) {
        const rawName = path.basename(uploadedRow.video_path);
        const safeName = rawName.replace(/[^a-zA-Z0-9._-]/g, '');
        const targetPath = path.resolve(UPLOADS_DIR, safeName);
        if (targetPath.startsWith(UPLOADS_DIR + path.sep) && fs.existsSync(targetPath)) {
          streamMp4WithRange(req, res, targetPath, downloadName);
          return;
        }
      }

      const seedMp4Path = await ensureSeedMp4(videoId);
      if (!seedMp4Path || !fs.existsSync(seedMp4Path)) {
        res.status(404).json({ error: 'MP4 video not found.' });
        return;
      }
      streamMp4WithRange(req, res, seedMp4Path, downloadName);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to stream MP4.' });
    }
  });

  // Health check
  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  // Bootstrap full app state
  app.get('/api/bootstrap', (req: Request, res: Response) => {
    const session = getAuthSession(req);
    const actorId = getActorId(req, session);
    res.json(buildBootstrapPayload(session, actorId));
  });

  // Create Profile / Login (Step 3)
  app.post('/api/auth/login', (req: Request, res: Response) => {
    try {
      const rawUsername = typeof req.body?.username === 'string' ? req.body.username : '';
      const clean = rawUsername.trim().replace(/^@+/, '').replace(/[^\w]/g, '');
      if (!USERNAME_RE.test(clean)) {
        res.status(400).json({
          error: 'Enter a username (2–20 letters, numbers, or underscores).',
        });
        return;
      }

      const password = typeof req.body?.password === 'string' ? req.body.password.trim() : '';
      if (password && password.length < 4) {
        res.status(400).json({
          error: 'Optional passcode must be at least 4 characters.',
        });
        return;
      }

      const lower = clean.toLowerCase();
      const existing = db
        .prepare('SELECT * FROM users WHERE username_lower = ?')
        .get(lower) as Record<string, any> | undefined;

      const rawAvatar = typeof req.body?.avatar === 'string' ? req.body.avatar : '';
      const uploadedCustomPhoto = rawAvatar.startsWith('data:image/');

      if (!existing) {
        const savedAvatar = sanitizeAvatarInput(rawAvatar || '😹');
        const passwordHash = password ? hashSecret(password) : null;
        const bio = 'Making you laugh, one meme at a time! 😎';
        const now = new Date().toISOString();

        runInTransaction(() => {
          db.prepare(
            'INSERT INTO users (username_lower, username, avatar, bio, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)'
          ).run(lower, clean, savedAvatar, bio, passwordHash, now);
          db.prepare('INSERT OR IGNORE INTO wallets (wallet_key, balance) VALUES (?, 0)').run(
            `me:${clean}`
          );
          addAuditLog(`REGISTER @${clean}`);
        });

        const token = createSession(clean, false);
        setSessionCookie(res, req, SESSION_COOKIE_NAME, token, Math.floor(SESSION_TTL_MS / 1000));
        res.status(201).json({
          token,
          created: true,
          user: { username: clean, avatar: savedAvatar, bio },
          users: getAllPublicUsersMap(),
        });
        return;
      }

      // Existing profile login
      if (existing.password_hash) {
        if (!password) {
          res.status(401).json({
            error: 'This profile has a passcode. Enter your passcode to log in.',
            needsPassword: true,
          });
          return;
        }
        if (!verifySecret(password, existing.password_hash)) {
          res.status(401).json({ error: 'Incorrect passcode for this profile.' });
          return;
        }
      }

      let finalAvatar = existing.avatar as string;
      if (uploadedCustomPhoto) {
        finalAvatar = sanitizeAvatarInput(rawAvatar);
        runInTransaction(() => {
          db.prepare('UPDATE users SET avatar = ? WHERE username_lower = ?').run(finalAvatar, lower);
          db.prepare('UPDATE chats SET avatar = ? WHERE author = ?').run(
            finalAvatar,
            existing.username
          );
          db.prepare('UPDATE notifications SET avatar = ? WHERE actor = ?').run(
            finalAvatar,
            existing.username
          );
        });
      }

      if (!existing.password_hash && password) {
        db.prepare('UPDATE users SET password_hash = ? WHERE username_lower = ?').run(
          hashSecret(password),
          lower
        );
      }

      const token = createSession(existing.username, false);
      addAuditLog(`LOGIN @${existing.username}`);
      setSessionCookie(res, req, SESSION_COOKIE_NAME, token, Math.floor(SESSION_TTL_MS / 1000));
      res.json({
        token,
        created: false,
        user: { username: existing.username, avatar: finalAvatar, bio: existing.bio },
        users: getAllPublicUsersMap(),
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to create or log into profile.',
      });
    }
  });

  app.post('/api/auth/logout', (req: Request, res: Response) => {
    const session = getAuthSession(req, false);
    if (session) {
      db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(session.tokenHash);
    }
    setSessionCookie(res, req, SESSION_COOKIE_NAME, '', 0);
    res.json({ ok: true });
  });

  // Update authenticated profile (photo, bio, optional passcode)
  app.patch('/api/profile/me', (req: Request, res: Response) => {
    const session = requireUser(req, res);
    if (!session) return;

    try {
      const lower = session.username.toLowerCase();
      const user = db
        .prepare('SELECT * FROM users WHERE username_lower = ?')
        .get(lower) as Record<string, any> | undefined;
      if (!user) {
        res.status(404).json({ error: 'Profile not found.' });
        return;
      }

      let nextAvatar = user.avatar as string;
      let nextBio = user.bio as string;

      if (typeof req.body?.avatar === 'string' && req.body.avatar.trim()) {
        nextAvatar = sanitizeAvatarInput(req.body.avatar);
      }
      if (typeof req.body?.bio === 'string') {
        nextBio = req.body.bio.trim().slice(0, 160);
      }

      runInTransaction(() => {
        db.prepare('UPDATE users SET avatar = ?, bio = ? WHERE username_lower = ?').run(
          nextAvatar,
          nextBio,
          lower
        );
        if (nextAvatar !== user.avatar) {
          db.prepare('UPDATE chats SET avatar = ? WHERE author = ?').run(nextAvatar, user.username);
          db.prepare('UPDATE notifications SET avatar = ? WHERE actor = ?').run(
            nextAvatar,
            user.username
          );
        }
      });

      res.json({
        user: { username: user.username, avatar: nextAvatar, bio: nextBio },
        users: getAllPublicUsersMap(),
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Could not update profile.',
      });
    }
  });

  // Publish uploaded video (requires authenticated profile)
  app.post('/api/videos', (req: Request, res: Response) => {
    const session = requireUser(req, res);
    if (!session) return;

    try {
      const title = typeof req.body?.title === 'string' ? req.body.title.trim().slice(0, 36) : '';
      const cat = Number(req.body?.cat ?? 0);
      const dur = Math.min(60, Math.max(1, Math.round(Number(req.body?.dur ?? 60))));
      const aspectRatio = req.body?.aspectRatio === '16:9' ? '16:9' : '9:16';
      const videoUrl = typeof req.body?.videoUrl === 'string' ? req.body.videoUrl.trim() : '';
      const thumbDataUrl = typeof req.body?.thumbDataUrl === 'string' ? req.body.thumbDataUrl : '';

      if (!title) {
        res.status(400).json({ error: 'Add a short funny title + emoji.' });
        return;
      }
      if (!videoUrl.startsWith('/uploads/')) {
        res.status(400).json({ error: 'Upload a valid video file first.' });
        return;
      }

      const thumbPath = thumbDataUrl.startsWith('data:image/')
        ? saveDataUrlImage(thumbDataUrl)
        : null;
      const user = db
        .prepare('SELECT username, avatar FROM users WHERE username_lower = ?')
        .get(session.username.toLowerCase()) as { username: string; avatar: string };

      const result = runInTransaction(() => {
        const info = db
          .prepare(
            `INSERT INTO videos (owner, title, cat, dur, aspect_ratio, thumb_path, video_path, views, shares, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, ?)`
          )
          .run(
            user.username,
            title,
            Number.isFinite(cat) ? cat : 0,
            dur,
            aspectRatio,
            thumbPath,
            videoUrl,
            new Date().toISOString()
          );

        const videoId = Number(info.lastInsertRowid);
        const notifId = rid('N');
        const notifText = `dropped a new video: "${title}" (followers notified)`;
        db.prepare(
          'INSERT INTO notifications (id, actor, avatar, text, video_id, is_read, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)'
        ).run(notifId, user.username, user.avatar, notifText, videoId, 'now');

        addAuditLog(`UPLOAD VIDEO #${videoId} by @${user.username}`);
        return {
          video: {
            id: videoId,
            u: user.username,
            uname: user.username,
            t: title,
            c: Number.isFinite(cat) ? cat : 0,
            dur,
            views: 0,
            likes: 0,
            shares: 0,
            text: title,
            aspectRatio,
            file: true,
            url: videoUrl,
            thumb: thumbPath || undefined,
          },
          notification: {
            id: notifId,
            actor: user.username,
            avatar: user.avatar,
            text: notifText,
            videoId,
            read: false,
            time: 'now',
          },
        };
      });

      res.status(201).json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to publish video.' });
    }
  });

  // Open Engagement: Views, Shares, Likes, Follows, Nested Chats
  app.post('/api/videos/:id/view', (req: Request, res: Response) => {
    const videoId = Number(req.params.id);
    if (!Number.isFinite(videoId) || videoId <= 0) {
      res.status(400).json({ error: 'Invalid video ID.' });
      return;
    }
    db.prepare(
      `INSERT INTO video_stats (video_id, extra_views, extra_shares) VALUES (?, 1, 0)
       ON CONFLICT(video_id) DO UPDATE SET extra_views = extra_views + 1`
    ).run(videoId);
    res.json({ ok: true });
  });

  app.post('/api/videos/:id/share', (req: Request, res: Response) => {
    const videoId = Number(req.params.id);
    if (!Number.isFinite(videoId) || videoId <= 0) {
      res.status(400).json({ error: 'Invalid video ID.' });
      return;
    }
    db.prepare(
      `INSERT INTO video_stats (video_id, extra_views, extra_shares) VALUES (?, 0, 1)
       ON CONFLICT(video_id) DO UPDATE SET extra_shares = extra_shares + 1`
    ).run(videoId);
    res.json({ ok: true });
  });

  app.post('/api/videos/:id/like', (req: Request, res: Response) => {
    const videoId = Number(req.params.id);
    if (!Number.isFinite(videoId) || videoId <= 0) {
      res.status(400).json({ error: 'Invalid video ID.' });
      return;
    }
    const session = getAuthSession(req);
    const actorId = getActorId(req, session);

    const liked = runInTransaction(() => {
      const existing = db
        .prepare('SELECT 1 FROM video_likes WHERE actor_id = ? AND video_id = ?')
        .get(actorId, videoId);
      if (existing) {
        db.prepare('DELETE FROM video_likes WHERE actor_id = ? AND video_id = ?').run(
          actorId,
          videoId
        );
        return false;
      }
      db.prepare('INSERT INTO video_likes (actor_id, video_id, created_at) VALUES (?, ?, ?)').run(
        actorId,
        videoId,
        new Date().toISOString()
      );
      return true;
    });

    const cntRow = db
      .prepare('SELECT COUNT(*) as cnt FROM video_likes WHERE video_id = ?')
      .get(videoId) as { cnt: number };
    res.json({ liked, extraLikes: cntRow.cnt });
  });

  app.post('/api/videos/:id/bookmark', (req: Request, res: Response) => {
    const videoId = Number(req.params.id);
    if (!Number.isFinite(videoId) || videoId <= 0) {
      res.status(400).json({ error: 'Invalid video ID.' });
      return;
    }
    const session = getAuthSession(req);
    const actorId = getActorId(req, session);

    const saved = runInTransaction(() => {
      const existing = db
        .prepare('SELECT 1 FROM video_bookmarks WHERE actor_id = ? AND video_id = ?')
        .get(actorId, videoId);
      if (existing) {
        db.prepare('DELETE FROM video_bookmarks WHERE actor_id = ? AND video_id = ?').run(
          actorId,
          videoId
        );
        return false;
      }
      db.prepare(
        'INSERT INTO video_bookmarks (actor_id, video_id, created_at) VALUES (?, ?, ?)'
      ).run(actorId, videoId, new Date().toISOString());
      return true;
    });

    res.json({ saved });
  });

  app.post('/api/follows/toggle', (req: Request, res: Response) => {
    const creatorKey = typeof req.body?.creatorKey === 'string' ? req.body.creatorKey.trim() : '';
    if (!creatorKey || creatorKey.length > 64) {
      res.status(400).json({ error: 'Invalid creator key.' });
      return;
    }
    const session = getAuthSession(req);
    const actorId = getActorId(req, session);
    if (session && session.username !== '__admin__' && creatorKey === `me:${session.username}`) {
      res.status(400).json({ error: 'Cannot follow yourself.' });
      return;
    }

    const following = runInTransaction(() => {
      const existing = db
        .prepare('SELECT 1 FROM follows WHERE actor_id = ? AND creator_key = ?')
        .get(actorId, creatorKey);
      if (existing) {
        db.prepare('DELETE FROM follows WHERE actor_id = ? AND creator_key = ?').run(
          actorId,
          creatorKey
        );
        return false;
      }
      db.prepare('INSERT INTO follows (actor_id, creator_key, created_at) VALUES (?, ?, ?)').run(
        actorId,
        creatorKey,
        new Date().toISOString()
      );
      return true;
    });
    res.json({ following });
  });

  app.post('/api/videos/:id/chats', (req: Request, res: Response) => {
    const videoId = Number(req.params.id);
    if (!Number.isFinite(videoId) || videoId <= 0) {
      res.status(400).json({ error: 'Invalid video ID.' });
      return;
    }
    const text = typeof req.body?.text === 'string' ? req.body.text.trim().slice(0, 140) : '';
    if (!text) {
      res.status(400).json({ error: 'Reply text cannot be empty.' });
      return;
    }
    const parentId = typeof req.body?.parentId === 'string' ? req.body.parentId.trim() : null;
    const seedMessages = Array.isArray(req.body?.seedMessages) ? req.body.seedMessages : [];

    const session = getAuthSession(req);
    let author = 'Guest';
    let avatar = '😎';
    let verified = 0;

    if (session && session.username !== '__admin__') {
      const u = db
        .prepare('SELECT username, avatar FROM users WHERE username_lower = ?')
        .get(session.username.toLowerCase()) as { username: string; avatar: string } | undefined;
      if (u) {
        author = u.username;
        avatar = u.avatar;
        verified = 1;
      }
    }

    const newMsg = {
      id: rid('C'),
      videoId,
      parentId,
      author,
      avatar,
      verified: Boolean(verified),
      text,
      createdAt: 'now',
      likes: 0,
    };

    runInTransaction(() => {
      const existingCount = db
        .prepare('SELECT COUNT(*) as cnt FROM chats WHERE video_id = ?')
        .get(videoId) as { cnt: number };

      if (existingCount.cnt === 0 && seedMessages.length > 0) {
        const seedStmt = db.prepare(
          'INSERT OR IGNORE INTO chats (id, video_id, parent_id, author, avatar, verified, text, created_at, likes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
        );
        for (const m of seedMessages.slice(0, 10)) {
          if (m && typeof m.id === 'string' && typeof m.text === 'string') {
            seedStmt.run(
              m.id,
              videoId,
              typeof m.parentId === 'string' ? m.parentId : null,
              String(m.author || 'User').slice(0, 32),
              String(m.avatar || '🙂').slice(0, 200),
              m.verified ? 1 : 0,
              String(m.text).slice(0, 140),
              String(m.createdAt || '5m').slice(0, 16),
              Number(m.likes || 0)
            );
          }
        }
      }

      db.prepare(
        'INSERT INTO chats (id, video_id, parent_id, author, avatar, verified, text, created_at, likes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)'
      ).run(
        newMsg.id,
        videoId,
        parentId,
        author,
        avatar,
        verified,
        text,
        newMsg.createdAt
      );
    });

    res.status(201).json({ message: newMsg });
  });

  app.post('/api/chats/:messageId/like', (req: Request, res: Response) => {
    const messageId = String(req.params.messageId || '').trim();
    if (!messageId) {
      res.status(400).json({ error: 'Invalid message ID.' });
      return;
    }
    const session = getAuthSession(req);
    const actorId = getActorId(req, session);

    const liked = runInTransaction(() => {
      const existing = db
        .prepare('SELECT 1 FROM chat_likes WHERE actor_id = ? AND message_id = ?')
        .get(actorId, messageId);
      if (existing) {
        db.prepare('DELETE FROM chat_likes WHERE actor_id = ? AND message_id = ?').run(
          actorId,
          messageId
        );
        return false;
      }
      db.prepare('INSERT INTO chat_likes (actor_id, message_id) VALUES (?, ?)').run(
        actorId,
        messageId
      );
      return true;
    });
    res.json({ liked });
  });

  // Notifications
  app.post('/api/notifications/read', (_req: Request, res: Response) => {
    db.prepare('UPDATE notifications SET is_read = 1 WHERE is_read = 0').run();
    res.json({ ok: true });
  });

  app.post('/api/notifications/simulate-drop', (req: Request, res: Response) => {
    const actor = typeof req.body?.actor === 'string' ? req.body.actor.trim().slice(0, 32) : '';
    const avatar = sanitizeAvatarInput(req.body?.avatar || '😹');
    const title = typeof req.body?.title === 'string' ? req.body.title.trim().slice(0, 60) : '';
    const videoId = Number(req.body?.videoId || 1);
    if (!actor || !title) {
      res.status(400).json({ error: 'Missing actor or video title.' });
      return;
    }
    const notif = {
      id: rid('N'),
      actor,
      avatar,
      text: `dropped a new video: "${title}"`,
      videoId,
      read: false,
      time: 'now',
    };
    db.prepare(
      'INSERT INTO notifications (id, actor, avatar, text, video_id, is_read, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)'
    ).run(notif.id, notif.actor, notif.avatar, notif.text, videoId, notif.time);
    res.status(201).json({ notification: notif });
  });

  // Ad Orders, STK Push, Till Claim, & Host Withdrawals
  app.post('/api/orders', (req: Request, res: Response) => {
    try {
      const adv = typeof req.body?.adv === 'string' ? req.body.adv.trim().slice(0, 40) : '';
      const text = typeof req.body?.text === 'string' ? req.body.text.trim().slice(0, 120) : '';
      const rawImg = typeof req.body?.img === 'string' ? req.body.img.trim() : '';
      const amt = Number(req.body?.amt || 500);
      const phone = typeof req.body?.phone === 'string' ? req.body.phone.replace(/\s/g, '') : '';
      const owner = typeof req.body?.owner === 'string' ? req.body.owner.trim().slice(0, 64) : '';
      const vt = typeof req.body?.vt === 'string' ? req.body.vt.trim().slice(0, 60) : '';

      if (!adv || !text || !PACKAGES[amt] || !PHONE_RE.test(phone) || !owner) {
        res.status(400).json({ error: 'Invalid ad order details.' });
        return;
      }

      if (!/^u[0-5]$/.test(owner)) {
        if (!owner.startsWith('me:')) {
          res.status(400).json({ error: 'Invalid creator host.' });
          return;
        }
        const hostExists = db
          .prepare('SELECT 1 FROM users WHERE username_lower = ?')
          .get(owner.slice(3).toLowerCase());
        if (!hostExists) {
          res.status(400).json({ error: 'Target creator profile does not exist.' });
          return;
        }
      }

      const img = rawImg.startsWith('data:image/') ? saveDataUrlImage(rawImg) : rawImg;
      const session = getAuthSession(req, false);
      const buyerActor = getActorId(req, session);
      const pkg = PACKAGES[amt];
      const id = rid('MC-');

      runInTransaction(() => {
        db.prepare(
          `INSERT INTO ad_orders (id, adv, text, img, amt, phone, owner, buyer_actor, vt, st, receipt, co, left_imp, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'awaiting_payment', NULL, NULL, ?, ?)`
        ).run(id, adv, text, img, amt, phone, owner, buyerActor, vt, pkg.imp, new Date().toISOString());
        addAuditLog(`POST /orders -> ${id} (awaiting_payment)`);
      });

      res.status(201).json({
        order: {
          id,
          adv,
          text,
          img,
          amt,
          phone,
          owner,
          vt,
          st: 'awaiting_payment',
          left: pkg.imp,
        },
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Order failed.' });
    }
  });

  app.post('/api/orders/:id/stk', (req: Request, res: Response) => {
    const orderId = String(req.params.id || '').trim();
    const order = db.prepare('SELECT * FROM ad_orders WHERE id = ?').get(orderId) as
      | Record<string, any>
      | undefined;
    if (!order) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    const actorId = getActorId(req, getAuthSession(req, false));
    if (order.buyer_actor && order.buyer_actor !== actorId) {
      res.status(403).json({ error: 'You can only manage your own ad order.' });
      return;
    }
    const co = rid('ws_CO_');
    db.prepare('UPDATE ad_orders SET co = ? WHERE id = ?').run(co, orderId);
    addAuditLog(`POST /mpesa/stkpush ${co} to ${order.phone}`);
    res.json({ co });
  });

  app.post('/api/orders/:id/stk-callback', (req: Request, res: Response) => {
    const orderId = String(req.params.id || '').trim();
    const resultCode = Number(req.body?.resultCode ?? 0);
    const order = db.prepare('SELECT * FROM ad_orders WHERE id = ?').get(orderId) as
      | Record<string, any>
      | undefined;
    if (!order) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    const actorId = getActorId(req, getAuthSession(req, false));
    if (order.buyer_actor && order.buyer_actor !== actorId) {
      res.status(403).json({ error: 'You can only complete your own ad order.' });
      return;
    }

    if (resultCode !== 0) {
      addAuditLog(`POST /mpesa/callback ResultCode=${resultCode}`);
      res.json({
        ok: false,
        error: resultCode === 2001 ? 'Wrong M-Pesa PIN. Try again.' : 'Payment cancelled.',
      });
      return;
    }

    const receipt = rid('MP');
    runInTransaction(() => {
      addAuditLog('POST /mpesa/callback ResultCode=0');
      collect100ToAdminTx(orderId, receipt);
      deduct50AndCreditHostTx(orderId);
    });
    res.json({ ok: true, receipt });
  });

  app.post('/api/orders/:id/till', (req: Request, res: Response) => {
    const orderId = String(req.params.id || '').trim();
    const code = typeof req.body?.code === 'string' ? req.body.code.trim().toUpperCase() : '';
    if (!/^[A-Z0-9]{8,12}$/.test(code)) {
      res.status(400).json({ error: 'Enter the 8-12 character M-Pesa code.' });
      return;
    }
    const order = db.prepare('SELECT * FROM ad_orders WHERE id = ?').get(orderId) as
      | Record<string, any>
      | undefined;
    if (!order) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    const actorId = getActorId(req, getAuthSession(req, false));
    if (order.buyer_actor && order.buyer_actor !== actorId) {
      res.status(403).json({ error: 'You can only submit payment for your own order.' });
      return;
    }
    if (order.st === 'paid' || order.st === 'collected_100') {
      res.status(409).json({ error: 'Order is already paid.' });
      return;
    }
    const dup = db.prepare('SELECT id FROM ad_orders WHERE receipt = ?').get(code);
    if (dup) {
      res.status(409).json({ error: 'That code was already used.' });
      return;
    }
    db.prepare("UPDATE ad_orders SET receipt = ?, st = 'pending_review' WHERE id = ?").run(
      code,
      orderId
    );
    addAuditLog(`POST /orders/${orderId}/till ${code} (pending_review)`);
    res.json({ ok: true });
  });

  app.post('/api/ads/:orderId/event', (req: Request, res: Response) => {
    const orderId = String(req.params.orderId || '').trim();
    if (orderId && orderId !== 'default') {
      db.prepare('UPDATE ads SET imp = imp + 1, left_imp = MAX(0, left_imp - 1) WHERE order_id = ?').run(
        orderId
      );
    }
    res.json({ ok: true });
  });

  app.post('/api/wallets/withdraw', (req: Request, res: Response) => {
    const session = requireUser(req, res);
    if (!session) return;
    const amount = Math.floor(Number(req.body?.amount || 0));
    const phone = typeof req.body?.phone === 'string' ? req.body.phone.replace(/\s/g, '') : '';
    if (!(amount >= 100)) {
      res.status(400).json({ error: 'Minimum withdrawal is KES 100.' });
      return;
    }
    if (!PHONE_RE.test(phone)) {
      res.status(400).json({ error: 'Enter a valid M-Pesa number.' });
      return;
    }

    const walletKey = `me:${session.username}`;
    const txId = rid('TX');
    try {
      runInTransaction(() => {
        const w = db
          .prepare('SELECT balance FROM wallets WHERE wallet_key = ?')
          .get(walletKey) as { balance: number } | undefined;
        const balance = w?.balance || 0;
        if (amount > balance) {
          throw new Error('Insufficient balance.');
        }
        db.prepare('UPDATE wallets SET balance = balance - ? WHERE wallet_key = ?').run(
          amount,
          walletKey
        );
        db.prepare(
          'INSERT INTO wallet_tx (id, wallet_key, type, amount, ref, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
        ).run(
          txId,
          walletKey,
          'withdrawal',
          -amount,
          phone,
          'processing',
          new Date().toLocaleString()
        );
        addAuditLog(`POST /wallet/withdraw ${txId} (${walletKey}) KES ${amount}`);
      });
      scheduleB2cCallback(txId);
      res.json({ ok: true, txId });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Withdrawal failed.' });
    }
  });

  // Admin PIN Setup / Claim & Unlock (per security guidelines)
  app.get('/api/admin/status', (req: Request, res: Response) => {
    const envPin = (process.env.ADMIN_PIN || '').trim();
    const claimedRow = db
      .prepare("SELECT value FROM app_config WHERE key = 'admin_pin_hash'")
      .get() as { value: string } | undefined;
    const adminSession = getAuthSession(req, true);
    res.json({
      configured: Boolean(envPin),
      claimed: Boolean(claimedRow?.value),
      unlocked: Boolean(adminSession?.isAdmin),
    });
  });

  app.post('/api/admin/claim', (req: Request, res: Response) => {
    const envPin = (process.env.ADMIN_PIN || '').trim();
    if (envPin) {
      res.status(409).json({ error: 'Admin passcode is configured by environment secret.' });
      return;
    }
    const existing = db
      .prepare("SELECT value FROM app_config WHERE key = 'admin_pin_hash'")
      .get() as { value: string } | undefined;
    if (existing?.value) {
      res.status(409).json({ error: 'Admin passcode has already been claimed.' });
      return;
    }
    const pin = typeof req.body?.pin === 'string' ? req.body.pin.trim() : '';
    if (pin.length < 4 || pin.length > 24) {
      res.status(400).json({ error: 'Choose an Admin passcode (4–24 characters).' });
      return;
    }
    const hash = hashSecret(pin);
    db.prepare("INSERT INTO app_config (key, value) VALUES ('admin_pin_hash', ?)").run(hash);
    const adminToken = createSession('__admin__', true);
    addAuditLog('ADMIN PASSCODE CLAIMED');
    setSessionCookie(res, req, ADMIN_COOKIE_NAME, adminToken, Math.floor(SESSION_TTL_MS / 1000));
    res.status(201).json({ adminToken });
  });

  app.post('/api/admin/unlock', (req: Request, res: Response) => {
    const pin = typeof req.body?.pin === 'string' ? req.body.pin.trim() : '';
    if (!pin) {
      res.status(400).json({ error: 'Enter the Admin passcode.' });
      return;
    }
    const envPin = (process.env.ADMIN_PIN || '').trim();
    if (envPin) {
      const expectedBuf = Buffer.from(envPin);
      const actualBuf = Buffer.from(pin);
      if (expectedBuf.length !== actualBuf.length || !crypto.timingSafeEqual(expectedBuf, actualBuf)) {
        res.status(401).json({ error: 'Wrong Admin passcode.' });
        return;
      }
      const adminToken = createSession('__admin__', true);
      setSessionCookie(res, req, ADMIN_COOKIE_NAME, adminToken, Math.floor(SESSION_TTL_MS / 1000));
      res.json({ adminToken });
      return;
    }

    const claimedRow = db
      .prepare("SELECT value FROM app_config WHERE key = 'admin_pin_hash'")
      .get() as { value: string } | undefined;
    if (!claimedRow?.value) {
      res.status(400).json({ error: 'Claim an Admin passcode first.', needsClaim: true });
      return;
    }
    if (!verifySecret(pin, claimedRow.value)) {
      res.status(401).json({ error: 'Wrong Admin passcode.' });
      return;
    }
    const adminToken = createSession('__admin__', true);
    setSessionCookie(res, req, ADMIN_COOKIE_NAME, adminToken, Math.floor(SESSION_TTL_MS / 1000));
    res.json({ adminToken });
  });

  app.get('/api/admin/state', (req: Request, res: Response) => {
    if (!requireAdmin(req, res)) return;
    const wRows = db.prepare('SELECT * FROM wallets').all() as { wallet_key: string; balance: number }[];
    const wallets: Record<string, number> = {};
    for (const w of wRows) wallets[w.wallet_key] = w.balance;

    const orders = (db.prepare('SELECT * FROM ad_orders ORDER BY rowid ASC').all() as Record<string, any>[]).map(
      (o) => ({
        id: o.id,
        adv: o.adv,
        text: o.text,
        img: o.img,
        amt: o.amt,
        phone: o.phone,
        owner: o.owner,
        vt: o.vt,
        st: o.st,
        receipt: o.receipt || undefined,
        co: o.co || undefined,
        left: o.left_imp,
      })
    );

    const tx = (db.prepare('SELECT * FROM wallet_tx ORDER BY rowid ASC').all() as Record<string, any>[]).map(
      (t) => ({
        id: t.id,
        k: t.wallet_key,
        type: t.type,
        a: t.amount,
        ref: t.ref,
        st: t.status,
        d: t.created_at,
      })
    );

    const ads = (db.prepare('SELECT * FROM ads').all() as Record<string, any>[]).map((a) => ({
      orderId: a.order_id,
      n: a.n,
      tag: a.tag,
      img: a.img || undefined,
      e: a.e,
      dur: a.dur,
      skip: a.skip,
      owner: a.owner,
      left: a.left_imp,
      imp: a.imp,
    }));

    const log = (
      db.prepare('SELECT entry FROM audit_logs ORDER BY id ASC').all() as { entry: string }[]
    ).map((r) => r.entry);

    res.json({ w: wallets, orders, tx, ads, log });
  });

  app.post('/api/admin/orders/:id/decide', (req: Request, res: Response) => {
    if (!requireAdmin(req, res)) return;
    const orderId = String(req.params.id || '').trim();
    const approve = Boolean(req.body?.approve);
    runInTransaction(() => {
      if (approve) {
        collect100ToAdminTx(orderId);
      } else {
        db.prepare("UPDATE ad_orders SET st = 'rejected' WHERE id = ?").run(orderId);
        addAuditLog(`REJECT ${orderId}`);
      }
    });
    res.json({ ok: true });
  });

  app.post('/api/admin/orders/:id/deduct-credit', (req: Request, res: Response) => {
    if (!requireAdmin(req, res)) return;
    const orderId = String(req.params.id || '').trim();
    runInTransaction(() => {
      deduct50AndCreditHostTx(orderId);
    });
    res.json({ ok: true });
  });

  app.post('/api/admin/commission/withdraw', (req: Request, res: Response) => {
    if (!requireAdmin(req, res)) return;
    const amount = Math.floor(Number(req.body?.amount || 0));
    const phone = typeof req.body?.phone === 'string' ? req.body.phone.replace(/\s/g, '') : '';
    if (!(amount >= 100)) {
      res.status(400).json({ error: 'Minimum withdrawal is KES 100.' });
      return;
    }
    if (!PHONE_RE.test(phone)) {
      res.status(400).json({ error: 'Enter a valid M-Pesa number.' });
      return;
    }

    const txId = rid('TX');
    try {
      runInTransaction(() => {
        const w = db
          .prepare("SELECT balance FROM wallets WHERE wallet_key = 'commission_private'")
          .get() as { balance: number } | undefined;
        if (amount > (w?.balance || 0)) {
          throw new Error('Insufficient balance.');
        }
        db.prepare(
          "UPDATE wallets SET balance = balance - ? WHERE wallet_key = 'commission_private'"
        ).run(amount);
        db.prepare(
          'INSERT INTO wallet_tx (id, wallet_key, type, amount, ref, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
        ).run(
          txId,
          'commission_private',
          'withdrawal',
          -amount,
          phone,
          'processing',
          new Date().toLocaleString()
        );
        addAuditLog(`POST /wallet/withdraw ${txId} (commission_private) KES ${amount}`);
      });
      scheduleB2cCallback(txId);
      res.json({ ok: true, txId });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Withdrawal failed.' });
    }
  });

  // Error handler for payload errors
  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    res.status(500).json({ error: err.message || 'Server error.' });
  });

  // Mount Vite middleware in dev, or serve dist in production
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`MEMES.COM backend running on http://0.0.0.0:${PORT}`);
    prewarmSeedMp4s([1, 4, 7, 10, 13, 16, 2, 3, 5, 6, 14, 15, 17, 18]);
  });
}

startServer();
