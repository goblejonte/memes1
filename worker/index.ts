/// <reference types="@cloudflare/workers-types" />

export interface Env {
  DB: D1Database;
  UPLOADS_KV: KVNamespace;
  ASSETS: Fetcher;
  ADMIN_PIN?: string;
}

interface UploadMetadata {
  contentType: string;
  size: number;
}

interface AuthSession {
  username: string;
  isAdmin: boolean;
  tokenHash: string;
}

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const USERNAME_RE = /^[a-zA-Z0-9_]{2,20}$/;
const PHONE_RE = /^(?:\+?254|0)?[17]\d{8}$/;

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_VIDEO_BYTES = 10 * 1024 * 1024;

const IMAGE_MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
};

const VIDEO_MIME_TO_EXT: Record<string, string> = {
  'video/mp4': '.mp4',
  'video/x-m4v': '.mp4',
  'video/webm': '.webm',
  'video/quicktime': '.mov',
  'video/ogg': '.ogv',
};

const PACKAGES: Record<number, { imp: number; dur: number; skip: number }> = {
  500: { imp: 100, dur: 6, skip: 3 },
  1200: { imp: 300, dur: 8, skip: 4 },
  2500: { imp: 800, dur: 10, skip: 5 },
};

const SESSION_COOKIE_NAME = 'mc_session';
const ADMIN_COOKIE_NAME = 'mc_admin';

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim();
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

function randomHex(byteLen: number): string {
  const buf = new Uint8Array(byteLen);
  crypto.getRandomValues(buf);
  return bytesToHex(buf);
}

function rid(prefix: string): string {
  return prefix + randomHex(4).toUpperCase();
}

async function sha256Bytes(input: string): Promise<Uint8Array> {
  const encoded = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', encoded);
  return new Uint8Array(digest);
}

async function hashToken(token: string): Promise<string> {
  return bytesToHex(await sha256Bytes(token));
}

async function hashSecret(secret: string): Promise<string> {
  const iterations = 100_000;
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const derived = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    keyMaterial,
    256
  );
  return `pbkdf2$${iterations}$${bytesToHex(salt)}$${bytesToHex(new Uint8Array(derived))}`;
}

async function verifySecret(secret: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2') {
    return false;
  }
  const iterations = Number.parseInt(parts[1], 10);
  if (!Number.isFinite(iterations) || iterations < 10_000 || iterations > 500_000) {
    return false;
  }
  const salt = hexToBytes(parts[2]);
  const expected = hexToBytes(parts[3]);
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const derived = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    keyMaterial,
    expected.length * 8
  );
  return constantTimeEqual(expected, new Uint8Array(derived));
}

async function verifyConstantTimeString(input: string, expected: string): Promise<boolean> {
  const [a, b] = await Promise.all([sha256Bytes(input), sha256Bytes(expected)]);
  return constantTimeEqual(a, b);
}

function parseCookies(request: Request): Record<string, string> {
  const raw = request.headers.get('cookie') || '';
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

function isHttpsRequest(request: Request): boolean {
  const url = new URL(request.url);
  if (url.protocol === 'https:') return true;
  const proto = request.headers.get('x-forwarded-proto');
  return proto === 'https';
}

function buildCookieHeader(
  request: Request,
  name: string,
  value: string,
  maxAgeSeconds: number
): string {
  const encoded = encodeURIComponent(value);
  if (isHttpsRequest(request)) {
    const isCrossSite = request.headers.get('sec-fetch-site') === 'cross-site';
    if (isCrossSite) {
      return `${name}=${encoded}; Path=/; Max-Age=${maxAgeSeconds}; HttpOnly; Secure; SameSite=None; Partitioned`;
    }
    return `${name}=${encoded}; Path=/; Max-Age=${maxAgeSeconds}; HttpOnly; Secure; SameSite=Lax`;
  }
  return `${name}=${encoded}; Path=/; Max-Age=${maxAgeSeconds}; HttpOnly; SameSite=Lax`;
}

function jsonResponse(
  data: unknown,
  status = 200,
  extraHeaders?: Record<string, string | string[]>
): Response {
  const headers = new Headers({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  if (extraHeaders) {
    for (const [k, v] of Object.entries(extraHeaders)) {
      if (Array.isArray(v)) {
        for (const item of v) headers.append(k, item);
      } else {
        headers.set(k, v);
      }
    }
  }
  return new Response(JSON.stringify(data), { status, headers });
}

function verifyMutationCsrf(request: Request): boolean {
  const url = new URL(request.url);
  const origin = request.headers.get('origin');
  const expectedHost = request.headers.get('x-forwarded-host') || request.headers.get('host') || url.host;
  if (origin) {
    try {
      if (new URL(origin).host === expectedHost) return true;
    } catch {
      return false;
    }
  }
  return request.headers.get('x-requested-with') === 'fetch';
}

async function readJsonBody<T = Record<string, any>>(request: Request): Promise<T> {
  try {
    return (await request.json()) as T;
  } catch {
    return {} as T;
  }
}

async function addAuditLog(env: Env, entry: string): Promise<void> {
  const line = `${new Date().toISOString().slice(11, 19)}  ${entry}`;
  await env.DB.prepare('INSERT INTO audit_logs (entry) VALUES (?)').bind(line).run();
  await env.DB.prepare(
    'DELETE FROM audit_logs WHERE id NOT IN (SELECT id FROM audit_logs ORDER BY id DESC LIMIT 20)'
  ).run();
}

async function getSessionFromRequest(
  request: Request,
  env: Env,
  preferAdmin = false
): Promise<AuthSession | null> {
  const cookies = parseCookies(request);
  const authHeader = request.headers.get('authorization') || '';
  const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';

  const candidateToken = preferAdmin
    ? bearerToken || cookies[ADMIN_COOKIE_NAME] || ''
    : cookies[SESSION_COOKIE_NAME] || bearerToken || '';

  if (!candidateToken || candidateToken.length < 16) return null;

  const tokenHash = await hashToken(candidateToken);
  const row = await env.DB.prepare(
    'SELECT username, is_admin, expires_at FROM sessions WHERE token_hash = ?'
  )
    .bind(tokenHash)
    .first<{ username: string; is_admin: number; expires_at: number }>();

  if (!row || row.expires_at < Date.now()) {
    if (row) {
      await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(tokenHash).run();
    }
    return null;
  }

  return {
    username: row.username,
    isAdmin: Boolean(row.is_admin),
    tokenHash,
  };
}

function getActorId(request: Request, session: AuthSession | null): string {
  if (session && session.username && session.username !== '__admin__') {
    return `me:${session.username}`;
  }
  const rawVisitor = (request.headers.get('x-visitor-id') || '')
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 32);
  return rawVisitor ? `guest:${rawVisitor}` : 'guest:anon';
}

async function createSession(env: Env, username: string, isAdmin: boolean): Promise<string> {
  const rawToken = randomHex(32);
  const tokenHash = await hashToken(rawToken);
  await env.DB.prepare(
    'INSERT INTO sessions (token_hash, username, is_admin, created_at, expires_at) VALUES (?, ?, ?, ?, ?)'
  )
    .bind(tokenHash, username, isAdmin ? 1 : 0, new Date().toISOString(), Date.now() + SESSION_TTL_MS)
    .run();
  return rawToken;
}

async function requireUser(
  request: Request,
  env: Env
): Promise<{ session: AuthSession } | { error: Response }> {
  const session = await getSessionFromRequest(request, env, false);
  if (!session || !session.username || session.username === '__admin__') {
    return { error: jsonResponse({ error: 'Please create a profile or log in first.' }, 401) };
  }
  return { session };
}

async function requireAdmin(
  request: Request,
  env: Env
): Promise<{ session: AuthSession } | { error: Response }> {
  const session = await getSessionFromRequest(request, env, true);
  if (!session || !session.isAdmin) {
    return { error: jsonResponse({ error: 'Admin authorization required.' }, 403) };
  }
  return { session };
}

function base64ToUint8Array(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

class KvLimitError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'KvLimitError';
    this.status = status;
  }
}

function toKvLimitError(err: unknown, op: 'read' | 'write'): KvLimitError {
  if (err instanceof KvLimitError) return err;
  const raw = err instanceof Error ? err.message : String(err || '');
  const msg = raw.toLowerCase();

  if (
    msg.includes('storage') ||
    msg.includes('capacity') ||
    msg.includes('space') ||
    msg.includes('1 gb') ||
    msg.includes('namespace')
  ) {
    return new KvLimitError(
      'Upload storage limit reached (Workers KV 1 GB Free plan limit). Free up space or try again later.',
      507
    );
  }
  if (
    msg.includes('429') ||
    msg.includes('limit') ||
    msg.includes('quota') ||
    msg.includes('too many') ||
    msg.includes('rate') ||
    msg.includes('daily') ||
    msg.includes('10048')
  ) {
    return new KvLimitError(
      op === 'write'
        ? 'Daily upload limit reached for Workers KV storage (1,000 writes/day on Free plan). Please try again tomorrow.'
        : 'Daily media read limit reached for Workers KV storage (100,000 reads/day on Free plan). Please try again tomorrow.',
      429
    );
  }
  if (msg.includes('value') || msg.includes('25') || msg.includes('large') || msg.includes('413')) {
    return new KvLimitError('File exceeds the 25 MB Workers KV storage limit.', 413);
  }

  return new KvLimitError(
    op === 'write'
      ? 'Could not save file to Workers KV storage. Storage or daily limits may have been reached.'
      : 'Could not read file from Workers KV storage. Daily read limits may have been reached.',
    503
  );
}

function errorStatus(err: unknown, fallback = 400): number {
  return err instanceof KvLimitError ? err.status : fallback;
}

async function putKvUpload(
  env: Env,
  key: string,
  data: ArrayBuffer | Uint8Array,
  contentType: string,
  size: number
): Promise<void> {
  if (size <= 0) {
    throw new Error('Empty media file.');
  }
  if (size > MAX_VIDEO_BYTES) {
    throw new KvLimitError('Video must be 10 MB or smaller.', 413);
  }
  try {
    const metadata: UploadMetadata = { contentType, size };
    await env.UPLOADS_KV.put(key, data, { metadata });
  } catch (err) {
    throw toKvLimitError(err, 'write');
  }
}

async function saveDataUrlImageToKV(env: Env, dataUrl: string): Promise<string> {
  const match = dataUrl.match(/^data:(image\/(?:jpeg|jpg|png|webp|gif));base64,([A-Za-z0-9+/=]+)$/);
  if (!match) {
    throw new Error('Unsupported image format. Use JPG, PNG, WebP, or GIF.');
  }
  const mime = match[1];
  const ext = IMAGE_MIME_TO_EXT[mime] || '.jpg';
  const bytes = base64ToUint8Array(match[2]);
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_IMAGE_BYTES) {
    throw new Error('Image must be under 5 MB.');
  }
  const filename = `${crypto.randomUUID()}${ext}`;
  const key = `uploads/${filename}`;
  await putKvUpload(env, key, bytes, mime, bytes.byteLength);
  return `/uploads/${filename}`;
}

async function sanitizeAvatarInput(env: Env, avatar?: string): Promise<string> {
  if (!avatar || typeof avatar !== 'string') return '😹';
  const trimmed = avatar.trim();
  if (trimmed.startsWith('data:image/')) {
    return saveDataUrlImageToKV(env, trimmed);
  }
  if (trimmed.startsWith('/uploads/')) {
    const safeName = trimmed.slice('/uploads/'.length);
    if (/^[a-zA-Z0-9._-]+$/.test(safeName)) {
      return `/uploads/${safeName}`;
    }
    return '😹';
  }
  return trimmed.slice(0, 12) || '😹';
}

async function getAllPublicUsersMap(env: Env) {
  const { results } = await env.DB.prepare('SELECT username, avatar, bio FROM users').all<{
    username: string;
    avatar: string;
    bio: string;
  }>();
  const map: Record<string, { username: string; avatar: string; bio: string }> = {};
  for (const r of results) {
    map[r.username] = r;
  }
  return map;
}

async function collect100ToAdmin(env: Env, orderId: string, receipt?: string): Promise<boolean> {
  const order = await env.DB.prepare('SELECT * FROM ad_orders WHERE id = ?')
    .bind(orderId)
    .first<Record<string, any>>();
  if (!order || order.st === 'collected_100' || order.st === 'paid') {
    return false;
  }

  const nextReceipt = receipt || order.receipt || null;
  const upd = await env.DB.prepare(
    "UPDATE ad_orders SET st = 'collected_100', receipt = ? WHERE id = ? AND st NOT IN ('collected_100', 'paid')"
  )
    .bind(nextReceipt, orderId)
    .run();

  if (!upd.meta.changes) return false;

  const now = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare("UPDATE wallets SET balance = balance + ? WHERE wallet_key = 'platform'").bind(
      order.amt
    ),
    env.DB.prepare(
      'INSERT INTO wallet_tx (id, wallet_key, type, amount, ref, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).bind(rid('TX'), 'platform', 'admin_collect', order.amt, order.id, 'completed', now),
  ]);
  await addAuditLog(env, `ADMIN COLLECT 100% ${order.id}: +KES ${order.amt} into Admin Wallet`);
  return true;
}

async function deduct50AndCreditHost(env: Env, orderId: string): Promise<boolean> {
  const initial = await env.DB.prepare('SELECT * FROM ad_orders WHERE id = ?')
    .bind(orderId)
    .first<Record<string, any>>();
  if (!initial || initial.st === 'paid') return false;

  if (initial.st !== 'collected_100') {
    await collect100ToAdmin(env, orderId);
  }

  const upd = await env.DB.prepare(
    "UPDATE ad_orders SET st = 'paid' WHERE id = ? AND st = 'collected_100'"
  )
    .bind(orderId)
    .run();
  if (!upd.meta.changes) return false;

  const updated = await env.DB.prepare('SELECT * FROM ad_orders WHERE id = ?')
    .bind(orderId)
    .first<Record<string, any>>();
  if (!updated) return false;

  const hostShare = Math.floor(updated.amt / 2);
  const commissionShare = updated.amt - hostShare;
  const pkg = PACKAGES[updated.amt] || PACKAGES[500];
  const now = new Date().toISOString();

  await env.DB.batch([
    env.DB.prepare(
      "UPDATE wallets SET balance = MAX(0, balance - ?) WHERE wallet_key = 'platform'"
    ).bind(updated.amt),
    env.DB.prepare('INSERT OR IGNORE INTO wallets (wallet_key, balance) VALUES (?, 0)').bind(
      updated.owner
    ),
    env.DB.prepare('UPDATE wallets SET balance = balance + ? WHERE wallet_key = ?').bind(
      hostShare,
      updated.owner
    ),
    env.DB.prepare(
      "UPDATE wallets SET balance = balance + ? WHERE wallet_key = 'commission_private'"
    ).bind(commissionShare),
    env.DB.prepare(
      'INSERT INTO wallet_tx (id, wallet_key, type, amount, ref, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).bind(rid('TX'), 'platform', 'admin_deduct', -hostShare, updated.id, 'completed', now),
    env.DB.prepare(
      'INSERT INTO wallet_tx (id, wallet_key, type, amount, ref, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).bind(rid('TX'), updated.owner, 'ad_earning', hostShare, updated.id, 'completed', now),
    env.DB.prepare(
      'INSERT INTO wallet_tx (id, wallet_key, type, amount, ref, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).bind(
      rid('TX'),
      'commission_private',
      'commission',
      commissionShare,
      updated.id,
      'completed',
      now
    ),
    env.DB.prepare(
      "INSERT OR REPLACE INTO ads (order_id, n, tag, img, e, dur, skip, owner, left_imp, imp) VALUES (?, ?, ?, ?, '📢', ?, ?, ?, ?, 0)"
    ).bind(
      updated.id,
      updated.adv,
      updated.text,
      updated.img || null,
      pkg.dur,
      pkg.skip,
      updated.owner,
      pkg.imp
    ),
  ]);

  await addAuditLog(
    env,
    `ADMIN DEDUCT 50% ${updated.id}: -${hostShare} -> host ${updated.owner} +${hostShare}, private commission +${commissionShare}`
  );
  return true;
}

async function buildBootstrapPayload(env: Env, session: AuthSession | null, actorId: string) {
  const userRow =
    session && session.username !== '__admin__'
      ? await env.DB.prepare('SELECT username, avatar, bio FROM users WHERE username_lower = ?')
          .bind(session.username.toLowerCase())
          .first<{ username: string; avatar: string; bio: string }>()
      : null;

  const [
    videosRes,
    statsRes,
    likeCountsRes,
    followsRes,
    likedRes,
    savedRes,
    chatLikesRes,
    chatsRes,
    notifsRes,
    adsRes,
    usersMap,
  ] = await Promise.all([
    env.DB.prepare('SELECT * FROM videos ORDER BY id DESC').all<Record<string, any>>(),
    env.DB.prepare('SELECT * FROM video_stats').all<{
      video_id: number;
      extra_views: number;
      extra_shares: number;
    }>(),
    env.DB.prepare('SELECT video_id, COUNT(*) as cnt FROM video_likes GROUP BY video_id').all<{
      video_id: number;
      cnt: number;
    }>(),
    env.DB.prepare('SELECT creator_key FROM follows WHERE actor_id = ?').bind(actorId).all<{
      creator_key: string;
    }>(),
    env.DB.prepare('SELECT video_id FROM video_likes WHERE actor_id = ?').bind(actorId).all<{
      video_id: number;
    }>(),
    env.DB.prepare(
      'SELECT video_id FROM video_bookmarks WHERE actor_id = ? ORDER BY created_at DESC'
    )
      .bind(actorId)
      .all<{ video_id: number }>(),
    env.DB.prepare('SELECT message_id FROM chat_likes WHERE actor_id = ?').bind(actorId).all<{
      message_id: string;
    }>(),
    env.DB.prepare('SELECT * FROM chats').all<Record<string, any>>(),
    env.DB.prepare('SELECT * FROM notifications ORDER BY rowid DESC LIMIT 40').all<
      Record<string, any>
    >(),
    env.DB.prepare('SELECT * FROM ads').all<Record<string, any>>(),
    getAllPublicUsersMap(env),
  ]);

  const extraViews: Record<number, number> = {};
  const extraShares: Record<number, number> = {};
  for (const s of statsRes.results) {
    extraViews[s.video_id] = s.extra_views;
    extraShares[s.video_id] = s.extra_shares;
  }

  const extraLikes: Record<number, number> = {};
  for (const l of likeCountsRes.results) {
    extraLikes[l.video_id] = l.cnt;
  }

  const chats: Record<number, any[]> = {};
  for (const c of chatsRes.results) {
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

  const notifications = [...notifsRes.results].reverse().map((n) => ({
    id: n.id,
    actor: n.actor,
    avatar: n.avatar,
    text: n.text,
    videoId: n.video_id ?? undefined,
    read: Boolean(n.is_read),
    time: n.created_at,
  }));

  const ads = adsRes.results.map((a) => ({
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
    const [wRow, txRes, ordersRes] = await Promise.all([
      env.DB.prepare('SELECT balance FROM wallets WHERE wallet_key = ?')
        .bind(myKey)
        .first<{ balance: number }>(),
      env.DB.prepare('SELECT * FROM wallet_tx WHERE wallet_key = ? ORDER BY rowid ASC')
        .bind(myKey)
        .all<Record<string, any>>(),
      env.DB.prepare('SELECT * FROM ad_orders WHERE owner = ? ORDER BY rowid ASC')
        .bind(myKey)
        .all<Record<string, any>>(),
    ]);

    wallets[myKey] = wRow?.balance || 0;
    userTx = txRes.results.map((t) => ({
      id: t.id,
      k: t.wallet_key,
      type: t.type,
      a: t.amount,
      ref: t.ref,
      st: t.status,
      d: t.created_at,
    }));
    userOrders = ordersRes.results.map((o) => ({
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
    users: usersMap,
    uploadedVideos: videosRes.results.map((v) => ({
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
    f: followsRes.results.map((r) => r.creator_key),
    l: likedRes.results.map((r) => r.video_id),
    saved: savedRes.results.map((r) => r.video_id),
    chatLikes: chatLikesRes.results.map((r) => r.message_id),
    chats,
    notifications,
    ads,
    orders: userOrders,
    w: wallets,
    tx: userTx,
  };
}

function fallbackMimeForKey(kvKey: string): string {
  const lower = kvKey.toLowerCase();
  if (lower.endsWith('.mp4')) return 'video/mp4';
  if (lower.endsWith('.webm')) return 'video/webm';
  if (lower.endsWith('.mov')) return 'video/quicktime';
  if (lower.endsWith('.ogv')) return 'video/ogg';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  return 'application/octet-stream';
}

function parseByteRange(
  rangeHeader: string,
  totalSize: number
): { start: number; end: number } | 'unsatisfiable' | null {
  const trimmed = rangeHeader.trim();
  if (!trimmed.toLowerCase().startsWith('bytes=')) return null;
  const spec = trimmed.slice(6).trim();
  if (!spec || spec.includes(',')) return null;
  const dash = spec.indexOf('-');
  if (dash < 0) return null;

  if (totalSize <= 0) return 'unsatisfiable';

  const startStr = spec.slice(0, dash).trim();
  const endStr = spec.slice(dash + 1).trim();

  if (startStr === '') {
    const suffix = Number(endStr);
    if (!Number.isInteger(suffix) || suffix <= 0) return null;
    const start = Math.max(0, totalSize - suffix);
    return { start, end: totalSize - 1 };
  }

  const start = Number(startStr);
  if (!Number.isInteger(start) || start < 0) return null;
  if (start >= totalSize) return 'unsatisfiable';

  if (endStr === '') {
    return { start, end: totalSize - 1 };
  }

  const requestedEnd = Number(endStr);
  if (!Number.isInteger(requestedEnd) || requestedEnd < start) return null;
  return { start, end: Math.min(totalSize - 1, requestedEnd) };
}

async function serveKvObjectWithRange(
  request: Request,
  env: Env,
  kvKey: string,
  downloadFilename?: string
): Promise<Response> {
  const isHead = request.method.toUpperCase() === 'HEAD';
  const rangeHeader = request.headers.get('range');

  const headers = new Headers();
  headers.set('Accept-Ranges', 'bytes');
  headers.set('Cache-Control', 'public, max-age=86400');
  headers.set('X-Content-Type-Options', 'nosniff');
  if (downloadFilename) {
    const safeDownload = downloadFilename.replace(/[^a-zA-Z0-9._-]/g, '_');
    headers.set('Content-Disposition', `attachment; filename="${safeDownload}"`);
  }

  try {
    if (!rangeHeader) {
      const result = await env.UPLOADS_KV.getWithMetadata<UploadMetadata>(kvKey, 'stream');
      if (!result.value) {
        return new Response('Not found', { status: 404 });
      }
      headers.set('Content-Type', result.metadata?.contentType || fallbackMimeForKey(kvKey));
      if (typeof result.metadata?.size === 'number') {
        headers.set('Content-Length', String(result.metadata.size));
      }
      if (isHead) {
        await result.value.cancel().catch(() => {});
        return new Response(null, { status: 200, headers });
      }
      return new Response(result.value, { status: 200, headers });
    }

    const result = await env.UPLOADS_KV.getWithMetadata<UploadMetadata>(kvKey, 'arrayBuffer');
    if (!result.value) {
      return new Response('Not found', { status: 404 });
    }

    const totalSize = result.value.byteLength;
    headers.set('Content-Type', result.metadata?.contentType || fallbackMimeForKey(kvKey));

    const parsed = parseByteRange(rangeHeader, totalSize);
    if (parsed === 'unsatisfiable') {
      return new Response(null, {
        status: 416,
        headers: {
          'Content-Range': `bytes */${totalSize}`,
          'Accept-Ranges': 'bytes',
        },
      });
    }
    if (!parsed) {
      headers.set('Content-Length', String(totalSize));
      return new Response(isHead ? null : result.value, { status: 200, headers });
    }

    const length = parsed.end - parsed.start + 1;
    headers.set('Content-Range', `bytes ${parsed.start}-${parsed.end}/${totalSize}`);
    headers.set('Content-Length', String(length));
    const slice = isHead ? null : result.value.slice(parsed.start, parsed.end + 1);
    return new Response(slice, { status: 206, headers });
  } catch (err) {
    const kvErr = toKvLimitError(err, 'read');
    return jsonResponse({ error: kvErr.message }, kvErr.status);
  }
}

function scheduleB2cSettlement(ctx: ExecutionContext, env: Env, txId: string) {
  const job = (async () => {
    await new Promise((resolve) => setTimeout(resolve, 1800));
    const tx = await env.DB.prepare('SELECT * FROM wallet_tx WHERE id = ?')
      .bind(txId)
      .first<Record<string, any>>();
    if (!tx || tx.status !== 'processing') return;
    await env.DB.prepare("UPDATE wallet_tx SET status = 'completed' WHERE id = ? AND status = 'processing'")
      .bind(txId)
      .run();
    await addAuditLog(env, `B2C callback ${txId} -> completed`);
  })();
  ctx.waitUntil(job);
}

async function handleApi(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method.toUpperCase();

  if (path === '/api/health' && method === 'GET') {
    return jsonResponse({ ok: true });
  }

  if (!env.DB) {
    return jsonResponse(
      { error: 'Cloudflare D1 binding (DB) is not configured on this Worker.' },
      500
    );
  }
  if (!env.UPLOADS_KV) {
    return jsonResponse(
      { error: 'Cloudflare Workers KV binding (UPLOADS_KV) is not configured on this Worker.' },
      500
    );
  }

  if (
    (method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE') &&
    !verifyMutationCsrf(request)
  ) {
    return jsonResponse({ error: 'Invalid request origin.' }, 403);
  }

  if (path === '/api/bootstrap' && method === 'GET') {
    const session = await getSessionFromRequest(request, env, false);
    const actorId = getActorId(request, session);
    return jsonResponse(await buildBootstrapPayload(env, session, actorId));
  }

  // Raw media upload -> Workers KV
  if (path === '/api/media/upload' && method === 'POST') {
    const auth = await requireUser(request, env);
    if ('error' in auth) return auth.error;

    const contentType = (request.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    const isVideo = Boolean(VIDEO_MIME_TO_EXT[contentType]);
    const isImage = Boolean(IMAGE_MIME_TO_EXT[contentType]);
    if (!isVideo && !isImage) {
      return jsonResponse(
        { error: 'Unsupported file type. Upload MP4/WebM/MOV video or JPG/PNG/WebP/GIF image.' },
        400
      );
    }

    const maxBytes = isVideo ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES;
    const contentLengthHeader = Number(request.headers.get('content-length') || 0);
    if (contentLengthHeader > maxBytes) {
      return jsonResponse(
        { error: isVideo ? 'Video must be 10 MB or smaller.' : 'Image must be 5 MB or smaller.' },
        413
      );
    }

    let buf: ArrayBuffer;
    try {
      buf = await request.arrayBuffer();
    } catch {
      return jsonResponse({ error: 'Upload stream interrupted before completion.' }, 400);
    }
    if (buf.byteLength === 0) {
      return jsonResponse({ error: 'Empty media file.' }, 400);
    }
    if (buf.byteLength > maxBytes) {
      return jsonResponse(
        { error: isVideo ? 'Video must be 10 MB or smaller.' : 'Image must be 5 MB or smaller.' },
        413
      );
    }

    const ext = isVideo ? VIDEO_MIME_TO_EXT[contentType] : IMAGE_MIME_TO_EXT[contentType];
    const filename = `${crypto.randomUUID()}${ext}`;
    const key = `uploads/${filename}`;

    try {
      await putKvUpload(env, key, buf, contentType, buf.byteLength);
    } catch (err) {
      return jsonResponse(
        { error: err instanceof Error ? err.message : 'Upload failed.' },
        errorStatus(err, 503)
      );
    }

    return jsonResponse({ url: `/uploads/${filename}` }, 201);
  }

  // Stream MP4 (seed static MP4s from ASSETS or uploaded MP4/video from Workers KV)
  const mp4Match = path.match(/^\/api\/videos\/(\d+)\/mp4$/);
  if (mp4Match && (method === 'GET' || method === 'HEAD')) {
    const videoId = Number(mp4Match[1]);
    if (!Number.isFinite(videoId) || videoId <= 0) {
      return jsonResponse({ error: 'Invalid video ID.' }, 400);
    }

    const download = url.searchParams.get('download') === '1';
    const downloadName = download ? `memes-com-${videoId}.mp4` : undefined;

    const uploaded = await env.DB.prepare('SELECT video_path FROM videos WHERE id = ?')
      .bind(videoId)
      .first<{ video_path?: string }>();

    if (uploaded?.video_path && uploaded.video_path.startsWith('/uploads/')) {
      const safeName = uploaded.video_path.slice('/uploads/'.length);
      if (/^[a-zA-Z0-9._-]+$/.test(safeName)) {
        return serveKvObjectWithRange(request, env, `uploads/${safeName}`, downloadName);
      }
    }

    if (videoId >= 1 && videoId <= 36) {
      const assetUrl = new URL(`/seed-mp4/seed_${videoId}.mp4`, request.url);
      const assetHeaders = new Headers();
      const range = request.headers.get('range');
      if (range) assetHeaders.set('range', range);
      const assetRes = await env.ASSETS.fetch(
        new Request(assetUrl.toString(), {
          method: method === 'HEAD' ? 'HEAD' : 'GET',
          headers: assetHeaders,
        })
      );
      if (!assetRes.ok && assetRes.status !== 206) {
        return new Response('Not found', { status: 404 });
      }
      const headers = new Headers(assetRes.headers);
      headers.set('Content-Type', 'video/mp4');
      headers.set('Accept-Ranges', 'bytes');
      headers.set('X-Content-Type-Options', 'nosniff');
      if (downloadName) {
        headers.set('Content-Disposition', `attachment; filename="${downloadName}"`);
      }
      return new Response(assetRes.body, { status: assetRes.status, headers });
    }

    return new Response('MP4 video not found', { status: 404 });
  }

  // Auth: Create Profile / Login with secure HttpOnly cookie
  if (path === '/api/auth/login' && method === 'POST') {
    try {
      const body = await readJsonBody(request);
      const rawUsername = typeof body.username === 'string' ? body.username : '';
      const clean = rawUsername.trim().replace(/^@+/, '').replace(/[^\w]/g, '');
      if (!USERNAME_RE.test(clean)) {
        return jsonResponse(
          { error: 'Enter a username (2–20 letters, numbers, or underscores).' },
          400
        );
      }

      const password = typeof body.password === 'string' ? body.password.trim() : '';
      if (password && password.length < 4) {
        return jsonResponse({ error: 'Optional passcode must be at least 4 characters.' }, 400);
      }

      const lower = clean.toLowerCase();
      const existing = await env.DB.prepare('SELECT * FROM users WHERE username_lower = ?')
        .bind(lower)
        .first<Record<string, any>>();

      const rawAvatar = typeof body.avatar === 'string' ? body.avatar : '';
      const uploadedCustomPhoto = rawAvatar.startsWith('data:image/');

      if (!existing) {
        const savedAvatar = await sanitizeAvatarInput(env, rawAvatar || '😹');
        const passwordHash = password ? await hashSecret(password) : null;
        const bio = 'Making you laugh, one meme at a time! 😎';
        const now = new Date().toISOString();

        await env.DB.batch([
          env.DB.prepare(
            'INSERT INTO users (username_lower, username, avatar, bio, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)'
          ).bind(lower, clean, savedAvatar, bio, passwordHash, now),
          env.DB.prepare('INSERT OR IGNORE INTO wallets (wallet_key, balance) VALUES (?, 0)').bind(
            `me:${clean}`
          ),
        ]);
        await addAuditLog(env, `REGISTER @${clean}`);

        const token = await createSession(env, clean, false);
        const cookie = buildCookieHeader(
          request,
          SESSION_COOKIE_NAME,
          token,
          Math.floor(SESSION_TTL_MS / 1000)
        );
        return jsonResponse(
          {
            token,
            created: true,
            user: { username: clean, avatar: savedAvatar, bio },
            users: await getAllPublicUsersMap(env),
          },
          201,
          { 'Set-Cookie': cookie }
        );
      }

      if (existing.password_hash) {
        if (!password) {
          return jsonResponse(
            {
              error: 'This profile has a passcode. Enter your passcode to log in.',
              needsPassword: true,
            },
            401
          );
        }
        const ok = await verifySecret(password, existing.password_hash);
        if (!ok) {
          return jsonResponse({ error: 'Incorrect passcode for this profile.' }, 401);
        }
      }

      let finalAvatar = existing.avatar as string;
      if (uploadedCustomPhoto) {
        finalAvatar = await sanitizeAvatarInput(env, rawAvatar);
        await env.DB.batch([
          env.DB.prepare('UPDATE users SET avatar = ? WHERE username_lower = ?').bind(
            finalAvatar,
            lower
          ),
          env.DB.prepare('UPDATE chats SET avatar = ? WHERE author = ?').bind(
            finalAvatar,
            existing.username
          ),
          env.DB.prepare('UPDATE notifications SET avatar = ? WHERE actor = ?').bind(
            finalAvatar,
            existing.username
          ),
        ]);
      }

      if (!existing.password_hash && password) {
        const newHash = await hashSecret(password);
        await env.DB.prepare('UPDATE users SET password_hash = ? WHERE username_lower = ?')
          .bind(newHash, lower)
          .run();
      }

      const token = await createSession(env, existing.username, false);
      await addAuditLog(env, `LOGIN @${existing.username}`);
      const cookie = buildCookieHeader(
        request,
        SESSION_COOKIE_NAME,
        token,
        Math.floor(SESSION_TTL_MS / 1000)
      );

      return jsonResponse(
        {
          token,
          created: false,
          user: { username: existing.username, avatar: finalAvatar, bio: existing.bio },
          users: await getAllPublicUsersMap(env),
        },
        200,
        { 'Set-Cookie': cookie }
      );
    } catch (err) {
      return jsonResponse(
        { error: err instanceof Error ? err.message : 'Unable to create or log into profile.' },
        errorStatus(err, 400)
      );
    }
  }

  if (path === '/api/auth/logout' && method === 'POST') {
    const session = await getSessionFromRequest(request, env, false);
    if (session) {
      await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?')
        .bind(session.tokenHash)
        .run();
    }
    const clearUserCookie = buildCookieHeader(request, SESSION_COOKIE_NAME, '', 0);
    return jsonResponse({ ok: true }, 200, { 'Set-Cookie': clearUserCookie });
  }

  if (path === '/api/profile/me' && method === 'PATCH') {
    const auth = await requireUser(request, env);
    if ('error' in auth) return auth.error;

    try {
      const body = await readJsonBody(request);
      const lower = auth.session.username.toLowerCase();
      const user = await env.DB.prepare('SELECT * FROM users WHERE username_lower = ?')
        .bind(lower)
        .first<Record<string, any>>();
      if (!user) {
        return jsonResponse({ error: 'Profile not found.' }, 404);
      }

      let nextAvatar = user.avatar as string;
      let nextBio = user.bio as string;

      if (typeof body.avatar === 'string' && body.avatar.trim()) {
        nextAvatar = await sanitizeAvatarInput(env, body.avatar);
      }
      if (typeof body.bio === 'string') {
        nextBio = body.bio.trim().slice(0, 160);
      }

      const stmts = [
        env.DB.prepare('UPDATE users SET avatar = ?, bio = ? WHERE username_lower = ?').bind(
          nextAvatar,
          nextBio,
          lower
        ),
      ];
      if (nextAvatar !== user.avatar) {
        stmts.push(
          env.DB.prepare('UPDATE chats SET avatar = ? WHERE author = ?').bind(
            nextAvatar,
            user.username
          ),
          env.DB.prepare('UPDATE notifications SET avatar = ? WHERE actor = ?').bind(
            nextAvatar,
            user.username
          )
        );
      }
      await env.DB.batch(stmts);

      return jsonResponse({
        user: { username: user.username, avatar: nextAvatar, bio: nextBio },
        users: await getAllPublicUsersMap(env),
      });
    } catch (err) {
      return jsonResponse(
        { error: err instanceof Error ? err.message : 'Could not update profile.' },
        errorStatus(err, 400)
      );
    }
  }

  // Publish uploaded video (authenticated user owns the video)
  if (path === '/api/videos' && method === 'POST') {
    const auth = await requireUser(request, env);
    if ('error' in auth) return auth.error;

    try {
      const body = await readJsonBody(request);
      const title = typeof body.title === 'string' ? body.title.trim().slice(0, 36) : '';
      const cat = Number(body.cat ?? 0);
      const dur = Math.min(60, Math.max(1, Math.round(Number(body.dur ?? 60))));
      const aspectRatio = body.aspectRatio === '16:9' ? '16:9' : '9:16';
      const videoUrl = typeof body.videoUrl === 'string' ? body.videoUrl.trim() : '';
      const thumbDataUrl = typeof body.thumbDataUrl === 'string' ? body.thumbDataUrl : '';

      if (!title) {
        return jsonResponse({ error: 'Add a short funny title + emoji.' }, 400);
      }
      if (!videoUrl.startsWith('/uploads/')) {
        return jsonResponse({ error: 'Upload a valid video file first.' }, 400);
      }
      const safeVideoName = videoUrl.slice('/uploads/'.length);
      if (!/^[a-zA-Z0-9._-]+$/.test(safeVideoName)) {
        return jsonResponse({ error: 'Invalid uploaded video reference.' }, 400);
      }

      let kvVideoMeta: UploadMetadata | null = null;
      const retryDelays = [0, 250, 600];
      for (const delay of retryDelays) {
        if (delay > 0) {
          await new Promise((r) => setTimeout(r, delay));
        }
        try {
          const kvCheck = await env.UPLOADS_KV.getWithMetadata<UploadMetadata>(
            `uploads/${safeVideoName}`,
            'stream'
          );
          if (kvCheck.value) {
            await kvCheck.value.cancel().catch(() => {});
            kvVideoMeta = kvCheck.metadata;
            break;
          }
        } catch (err) {
          throw toKvLimitError(err, 'read');
        }
      }
      if (!kvVideoMeta || !kvVideoMeta.contentType?.startsWith('video/')) {
        return jsonResponse({ error: 'Uploaded video file not found or invalid type.' }, 400);
      }
      if (typeof kvVideoMeta.size === 'number' && kvVideoMeta.size > MAX_VIDEO_BYTES) {
        return jsonResponse({ error: 'Video must be 10 MB or smaller.' }, 413);
      }

      const thumbPath = thumbDataUrl.startsWith('data:image/')
        ? await saveDataUrlImageToKV(env, thumbDataUrl)
        : null;

      const user = await env.DB.prepare('SELECT username, avatar FROM users WHERE username_lower = ?')
        .bind(auth.session.username.toLowerCase())
        .first<{ username: string; avatar: string }>();
      if (!user) {
        return jsonResponse({ error: 'User profile not found.' }, 404);
      }

      const info = await env.DB.prepare(
        'INSERT INTO videos (owner, title, cat, dur, aspect_ratio, thumb_path, video_path, views, shares, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, ?)'
      )
        .bind(
          user.username,
          title,
          Number.isFinite(cat) ? cat : 0,
          dur,
          aspectRatio,
          thumbPath,
          videoUrl,
          new Date().toISOString()
        )
        .run();

      const videoId = Number(info.meta.last_row_id);
      const notifId = rid('N');
      const notifText = `dropped a new video: "${title}" (followers notified)`;
      await env.DB.prepare(
        'INSERT INTO notifications (id, actor, avatar, text, video_id, is_read, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)'
      )
        .bind(notifId, user.username, user.avatar, notifText, videoId, 'now')
        .run();
      await addAuditLog(env, `UPLOAD VIDEO #${videoId} by @${user.username}`);

      return jsonResponse(
        {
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
        },
        201
      );
    } catch (err) {
      return jsonResponse(
        { error: err instanceof Error ? err.message : 'Failed to publish video.' },
        errorStatus(err, 400)
      );
    }
  }

  // Video engagement routes
  const viewMatch = path.match(/^\/api\/videos\/(\d+)\/view$/);
  if (viewMatch && method === 'POST') {
    const videoId = Number(viewMatch[1]);
    await env.DB.prepare(
      'INSERT INTO video_stats (video_id, extra_views, extra_shares) VALUES (?, 1, 0) ON CONFLICT(video_id) DO UPDATE SET extra_views = extra_views + 1'
    )
      .bind(videoId)
      .run();
    return jsonResponse({ ok: true });
  }

  const shareMatch = path.match(/^\/api\/videos\/(\d+)\/share$/);
  if (shareMatch && method === 'POST') {
    const videoId = Number(shareMatch[1]);
    await env.DB.prepare(
      'INSERT INTO video_stats (video_id, extra_views, extra_shares) VALUES (?, 0, 1) ON CONFLICT(video_id) DO UPDATE SET extra_shares = extra_shares + 1'
    )
      .bind(videoId)
      .run();
    return jsonResponse({ ok: true });
  }

  const likeMatch = path.match(/^\/api\/videos\/(\d+)\/like$/);
  if (likeMatch && method === 'POST') {
    const videoId = Number(likeMatch[1]);
    const session = await getSessionFromRequest(request, env, false);
    const actorId = getActorId(request, session);

    const existing = await env.DB.prepare(
      'SELECT 1 FROM video_likes WHERE actor_id = ? AND video_id = ?'
    )
      .bind(actorId, videoId)
      .first();

    let liked = false;
    if (existing) {
      await env.DB.prepare('DELETE FROM video_likes WHERE actor_id = ? AND video_id = ?')
        .bind(actorId, videoId)
        .run();
    } else {
      await env.DB.prepare(
        'INSERT OR IGNORE INTO video_likes (actor_id, video_id, created_at) VALUES (?, ?, ?)'
      )
        .bind(actorId, videoId, new Date().toISOString())
        .run();
      liked = true;
    }

    const cntRow = await env.DB.prepare('SELECT COUNT(*) as cnt FROM video_likes WHERE video_id = ?')
      .bind(videoId)
      .first<{ cnt: number }>();
    return jsonResponse({ liked, extraLikes: cntRow?.cnt || 0 });
  }

  const bookmarkMatch = path.match(/^\/api\/videos\/(\d+)\/bookmark$/);
  if (bookmarkMatch && method === 'POST') {
    const videoId = Number(bookmarkMatch[1]);
    const session = await getSessionFromRequest(request, env, false);
    const actorId = getActorId(request, session);

    const existing = await env.DB.prepare(
      'SELECT 1 FROM video_bookmarks WHERE actor_id = ? AND video_id = ?'
    )
      .bind(actorId, videoId)
      .first();

    let saved = false;
    if (existing) {
      await env.DB.prepare('DELETE FROM video_bookmarks WHERE actor_id = ? AND video_id = ?')
        .bind(actorId, videoId)
        .run();
    } else {
      await env.DB.prepare(
        'INSERT OR IGNORE INTO video_bookmarks (actor_id, video_id, created_at) VALUES (?, ?, ?)'
      )
        .bind(actorId, videoId, new Date().toISOString())
        .run();
      saved = true;
    }
    return jsonResponse({ saved });
  }

  if (path === '/api/follows/toggle' && method === 'POST') {
    const body = await readJsonBody(request);
    const creatorKey = typeof body.creatorKey === 'string' ? body.creatorKey.trim() : '';
    if (!creatorKey || creatorKey.length > 64) {
      return jsonResponse({ error: 'Invalid creator key.' }, 400);
    }
    const session = await getSessionFromRequest(request, env, false);
    const actorId = getActorId(request, session);
    if (session && session.username !== '__admin__' && creatorKey === `me:${session.username}`) {
      return jsonResponse({ error: 'Cannot follow yourself.' }, 400);
    }

    const existing = await env.DB.prepare(
      'SELECT 1 FROM follows WHERE actor_id = ? AND creator_key = ?'
    )
      .bind(actorId, creatorKey)
      .first();

    let following = false;
    if (existing) {
      await env.DB.prepare('DELETE FROM follows WHERE actor_id = ? AND creator_key = ?')
        .bind(actorId, creatorKey)
        .run();
    } else {
      await env.DB.prepare(
        'INSERT OR IGNORE INTO follows (actor_id, creator_key, created_at) VALUES (?, ?, ?)'
      )
        .bind(actorId, creatorKey, new Date().toISOString())
        .run();
      following = true;
    }
    return jsonResponse({ following });
  }

  const chatPostMatch = path.match(/^\/api\/videos\/(\d+)\/chats$/);
  if (chatPostMatch && method === 'POST') {
    const videoId = Number(chatPostMatch[1]);
    const body = await readJsonBody(request);
    const text = typeof body.text === 'string' ? body.text.trim().slice(0, 140) : '';
    if (!text) {
      return jsonResponse({ error: 'Reply text cannot be empty.' }, 400);
    }
    const parentId = typeof body.parentId === 'string' ? body.parentId.trim() : null;
    const seedMessages = Array.isArray(body.seedMessages) ? body.seedMessages : [];

    const session = await getSessionFromRequest(request, env, false);
    let author = 'Guest';
    let avatar = '😎';
    let verified = 0;

    if (session && session.username !== '__admin__') {
      const u = await env.DB.prepare('SELECT username, avatar FROM users WHERE username_lower = ?')
        .bind(session.username.toLowerCase())
        .first<{ username: string; avatar: string }>();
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

    const existingCount = await env.DB.prepare('SELECT COUNT(*) as cnt FROM chats WHERE video_id = ?')
      .bind(videoId)
      .first<{ cnt: number }>();

    const stmts: D1PreparedStatement[] = [];
    if ((existingCount?.cnt || 0) === 0 && seedMessages.length > 0) {
      for (const m of seedMessages.slice(0, 10)) {
        if (m && typeof m.id === 'string' && typeof m.text === 'string') {
          stmts.push(
            env.DB.prepare(
              'INSERT OR IGNORE INTO chats (id, video_id, parent_id, author, avatar, verified, text, created_at, likes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
            ).bind(
              m.id,
              videoId,
              typeof m.parentId === 'string' ? m.parentId : null,
              String(m.author || 'User').slice(0, 32),
              String(m.avatar || '🙂').slice(0, 200),
              m.verified ? 1 : 0,
              String(m.text).slice(0, 140),
              String(m.createdAt || '5m').slice(0, 16),
              Number(m.likes || 0)
            )
          );
        }
      }
    }

    stmts.push(
      env.DB.prepare(
        'INSERT INTO chats (id, video_id, parent_id, author, avatar, verified, text, created_at, likes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)'
      ).bind(newMsg.id, videoId, parentId, author, avatar, verified, text, newMsg.createdAt)
    );
    await env.DB.batch(stmts);

    return jsonResponse({ message: newMsg }, 201);
  }

  const chatLikeMatch = path.match(/^\/api\/chats\/([^/]+)\/like$/);
  if (chatLikeMatch && method === 'POST') {
    const messageId = decodeURIComponent(chatLikeMatch[1]).trim();
    if (!messageId) {
      return jsonResponse({ error: 'Invalid message ID.' }, 400);
    }
    const session = await getSessionFromRequest(request, env, false);
    const actorId = getActorId(request, session);

    const existing = await env.DB.prepare(
      'SELECT 1 FROM chat_likes WHERE actor_id = ? AND message_id = ?'
    )
      .bind(actorId, messageId)
      .first();

    let liked = false;
    if (existing) {
      await env.DB.prepare('DELETE FROM chat_likes WHERE actor_id = ? AND message_id = ?')
        .bind(actorId, messageId)
        .run();
    } else {
      await env.DB.prepare('INSERT OR IGNORE INTO chat_likes (actor_id, message_id) VALUES (?, ?)')
        .bind(actorId, messageId)
        .run();
      liked = true;
    }
    return jsonResponse({ liked });
  }

  // Notifications
  if (path === '/api/notifications/read' && method === 'POST') {
    await env.DB.prepare('UPDATE notifications SET is_read = 1 WHERE is_read = 0').run();
    return jsonResponse({ ok: true });
  }

  if (path === '/api/notifications/simulate-drop' && method === 'POST') {
    try {
      const body = await readJsonBody(request);
      const actor = typeof body.actor === 'string' ? body.actor.trim().slice(0, 32) : '';
      const avatar = await sanitizeAvatarInput(env, typeof body.avatar === 'string' ? body.avatar : '😹');
      const title = typeof body.title === 'string' ? body.title.trim().slice(0, 60) : '';
      const videoId = Number(body.videoId || 1);
      if (!actor || !title) {
        return jsonResponse({ error: 'Missing actor or video title.' }, 400);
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
      await env.DB.prepare(
        'INSERT INTO notifications (id, actor, avatar, text, video_id, is_read, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)'
      )
        .bind(notif.id, notif.actor, notif.avatar, notif.text, videoId, notif.time)
        .run();
      return jsonResponse({ notification: notif }, 201);
    } catch (err) {
      return jsonResponse(
        { error: err instanceof Error ? err.message : 'Unable to create notification.' },
        errorStatus(err, 400)
      );
    }
  }

  // Ad Orders, STK Push, Till Claim
  if (path === '/api/orders' && method === 'POST') {
    try {
      const body = await readJsonBody(request);
      const adv = typeof body.adv === 'string' ? body.adv.trim().slice(0, 40) : '';
      const text = typeof body.text === 'string' ? body.text.trim().slice(0, 120) : '';
      const rawImg = typeof body.img === 'string' ? body.img.trim() : '';
      const amt = Number(body.amt || 500);
      const phone = typeof body.phone === 'string' ? body.phone.replace(/\s/g, '') : '';
      const owner = typeof body.owner === 'string' ? body.owner.trim().slice(0, 64) : '';
      const vt = typeof body.vt === 'string' ? body.vt.trim().slice(0, 60) : '';

      if (!adv || !text || !PACKAGES[amt] || !PHONE_RE.test(phone) || !owner) {
        return jsonResponse({ error: 'Invalid ad order details.' }, 400);
      }

      // Verify owner references a built-in creator or an existing user
      const isSeedCreator = /^u[0-5]$/.test(owner);
      if (!isSeedCreator) {
        if (!owner.startsWith('me:')) {
          return jsonResponse({ error: 'Invalid creator host.' }, 400);
        }
        const hostName = owner.slice(3).toLowerCase();
        const hostExists = await env.DB.prepare('SELECT 1 FROM users WHERE username_lower = ?')
          .bind(hostName)
          .first();
        if (!hostExists) {
          return jsonResponse({ error: 'Target creator profile does not exist.' }, 400);
        }
      }

      let img = '';
      if (rawImg.startsWith('data:image/')) {
        img = await saveDataUrlImageToKV(env, rawImg);
      } else if (rawImg.startsWith('/uploads/') && /^\/uploads\/[a-zA-Z0-9._-]+$/.test(rawImg)) {
        img = rawImg;
      }

      const session = await getSessionFromRequest(request, env, false);
      const buyerActor = getActorId(request, session);
      const pkg = PACKAGES[amt];
      const id = rid('MC-');

      await env.DB.prepare(
        "INSERT INTO ad_orders (id, adv, text, img, amt, phone, owner, buyer_actor, vt, st, receipt, co, left_imp, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'awaiting_payment', NULL, NULL, ?, ?)"
      )
        .bind(id, adv, text, img, amt, phone, owner, buyerActor, vt, pkg.imp, new Date().toISOString())
        .run();
      await addAuditLog(env, `POST /orders -> ${id} (awaiting_payment)`);

      return jsonResponse(
        {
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
        },
        201
      );
    } catch (err) {
      return jsonResponse(
        { error: err instanceof Error ? err.message : 'Order failed.' },
        errorStatus(err, 400)
      );
    }
  }

  const stkMatch = path.match(/^\/api\/orders\/([^/]+)\/stk$/);
  if (stkMatch && method === 'POST') {
    const orderId = decodeURIComponent(stkMatch[1]).trim();
    const order = await env.DB.prepare('SELECT * FROM ad_orders WHERE id = ?')
      .bind(orderId)
      .first<Record<string, any>>();
    if (!order) {
      return jsonResponse({ error: 'Order not found.' }, 404);
    }
    const session = await getSessionFromRequest(request, env, false);
    const actorId = getActorId(request, session);
    if (order.buyer_actor && order.buyer_actor !== actorId) {
      return jsonResponse({ error: 'You can only manage your own ad order.' }, 403);
    }

    const co = rid('ws_CO_');
    await env.DB.prepare('UPDATE ad_orders SET co = ? WHERE id = ?').bind(co, orderId).run();
    await addAuditLog(env, `POST /mpesa/stkpush ${co} to ${order.phone}`);
    return jsonResponse({ co });
  }

  const stkCallbackMatch = path.match(/^\/api\/orders\/([^/]+)\/stk-callback$/);
  if (stkCallbackMatch && method === 'POST') {
    const orderId = decodeURIComponent(stkCallbackMatch[1]).trim();
    const body = await readJsonBody(request);
    const resultCode = Number(body.resultCode ?? 0);
    const order = await env.DB.prepare('SELECT * FROM ad_orders WHERE id = ?')
      .bind(orderId)
      .first<Record<string, any>>();
    if (!order) {
      return jsonResponse({ error: 'Order not found.' }, 404);
    }
    const session = await getSessionFromRequest(request, env, false);
    const actorId = getActorId(request, session);
    if (order.buyer_actor && order.buyer_actor !== actorId) {
      return jsonResponse({ error: 'You can only complete your own ad order.' }, 403);
    }

    if (resultCode !== 0) {
      await addAuditLog(env, `POST /mpesa/callback ResultCode=${resultCode}`);
      return jsonResponse({
        ok: false,
        error: resultCode === 2001 ? 'Wrong M-Pesa PIN. Try again.' : 'Payment cancelled.',
      });
    }

    const receipt = rid('MP');
    await addAuditLog(env, 'POST /mpesa/callback ResultCode=0');
    await collect100ToAdmin(env, orderId, receipt);
    await deduct50AndCreditHost(env, orderId);
    return jsonResponse({ ok: true, receipt });
  }

  const tillMatch = path.match(/^\/api\/orders\/([^/]+)\/till$/);
  if (tillMatch && method === 'POST') {
    const orderId = decodeURIComponent(tillMatch[1]).trim();
    const body = await readJsonBody(request);
    const code = typeof body.code === 'string' ? body.code.trim().toUpperCase() : '';
    if (!/^[A-Z0-9]{8,12}$/.test(code)) {
      return jsonResponse({ error: 'Enter the 8-12 character M-Pesa code.' }, 400);
    }
    const order = await env.DB.prepare('SELECT * FROM ad_orders WHERE id = ?')
      .bind(orderId)
      .first<Record<string, any>>();
    if (!order) {
      return jsonResponse({ error: 'Order not found.' }, 404);
    }
    const session = await getSessionFromRequest(request, env, false);
    const actorId = getActorId(request, session);
    if (order.buyer_actor && order.buyer_actor !== actorId) {
      return jsonResponse({ error: 'You can only submit payment for your own order.' }, 403);
    }
    if (order.st === 'paid' || order.st === 'collected_100') {
      return jsonResponse({ error: 'Order is already paid.' }, 409);
    }

    const dup = await env.DB.prepare('SELECT id FROM ad_orders WHERE receipt = ?').bind(code).first();
    if (dup) {
      return jsonResponse({ error: 'That code was already used.' }, 409);
    }

    await env.DB.prepare("UPDATE ad_orders SET receipt = ?, st = 'pending_review' WHERE id = ?")
      .bind(code, orderId)
      .run();
    await addAuditLog(env, `POST /orders/${orderId}/till ${code} (pending_review)`);
    return jsonResponse({ ok: true });
  }

  const adEventMatch = path.match(/^\/api\/ads\/([^/]+)\/event$/);
  if (adEventMatch && method === 'POST') {
    const orderId = decodeURIComponent(adEventMatch[1]).trim();
    if (orderId && orderId !== 'default') {
      await env.DB.prepare(
        'UPDATE ads SET imp = imp + 1, left_imp = MAX(0, left_imp - 1) WHERE order_id = ?'
      )
        .bind(orderId)
        .run();
    }
    return jsonResponse({ ok: true });
  }

  // Host withdrawal (authenticated user withdraws ONLY from own wallet)
  if (path === '/api/wallets/withdraw' && method === 'POST') {
    const auth = await requireUser(request, env);
    if ('error' in auth) return auth.error;

    const body = await readJsonBody(request);
    const amount = Math.floor(Number(body.amount || 0));
    const phone = typeof body.phone === 'string' ? body.phone.replace(/\s/g, '') : '';
    if (!(amount >= 100)) {
      return jsonResponse({ error: 'Minimum withdrawal is KES 100.' }, 400);
    }
    if (!PHONE_RE.test(phone)) {
      return jsonResponse({ error: 'Enter a valid M-Pesa number.' }, 400);
    }

    const walletKey = `me:${auth.session.username}`;
    const upd = await env.DB.prepare(
      'UPDATE wallets SET balance = balance - ? WHERE wallet_key = ? AND balance >= ?'
    )
      .bind(amount, walletKey, amount)
      .run();

    if (!upd.meta.changes) {
      return jsonResponse({ error: 'Insufficient balance.' }, 400);
    }

    const txId = rid('TX');
    await env.DB.prepare(
      'INSERT INTO wallet_tx (id, wallet_key, type, amount, ref, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    )
      .bind(txId, walletKey, 'withdrawal', -amount, phone, 'processing', new Date().toISOString())
      .run();
    await addAuditLog(env, `POST /wallet/withdraw ${txId} (${walletKey}) KES ${amount}`);
    scheduleB2cSettlement(ctx, env, txId);
    return jsonResponse({ ok: true, txId });
  }

  // Admin PIN Setup / Claim & Unlock
  if (path === '/api/admin/status' && method === 'GET') {
    const envPin = (env.ADMIN_PIN || '').trim();
    const [claimedRow, adminSession] = await Promise.all([
      env.DB.prepare("SELECT value FROM app_config WHERE key = 'admin_pin_hash'").first<{
        value: string;
      }>(),
      getSessionFromRequest(request, env, true),
    ]);
    return jsonResponse({
      configured: Boolean(envPin),
      claimed: Boolean(claimedRow?.value),
      unlocked: Boolean(adminSession?.isAdmin),
    });
  }

  if (path === '/api/admin/claim' && method === 'POST') {
    const envPin = (env.ADMIN_PIN || '').trim();
    if (envPin) {
      return jsonResponse({ error: 'Admin passcode is configured by Worker secret.' }, 409);
    }
    const existing = await env.DB.prepare(
      "SELECT value FROM app_config WHERE key = 'admin_pin_hash'"
    ).first<{ value: string }>();
    if (existing?.value) {
      return jsonResponse({ error: 'Admin passcode has already been claimed.' }, 409);
    }

    const body = await readJsonBody(request);
    const pin = typeof body.pin === 'string' ? body.pin.trim() : '';
    if (pin.length < 4 || pin.length > 24) {
      return jsonResponse({ error: 'Choose an Admin passcode (4–24 characters).' }, 400);
    }

    const hash = await hashSecret(pin);
    const ins = await env.DB.prepare(
      "INSERT OR IGNORE INTO app_config (key, value) VALUES ('admin_pin_hash', ?)"
    )
      .bind(hash)
      .run();
    if (!ins.meta.changes) {
      return jsonResponse({ error: 'Admin passcode has already been claimed.' }, 409);
    }

    const adminToken = await createSession(env, '__admin__', true);
    await addAuditLog(env, 'ADMIN PASSCODE CLAIMED');
    const cookie = buildCookieHeader(
      request,
      ADMIN_COOKIE_NAME,
      adminToken,
      Math.floor(SESSION_TTL_MS / 1000)
    );
    return jsonResponse({ adminToken }, 201, { 'Set-Cookie': cookie });
  }

  if (path === '/api/admin/unlock' && method === 'POST') {
    const body = await readJsonBody(request);
    const pin = typeof body.pin === 'string' ? body.pin.trim() : '';
    if (!pin) {
      return jsonResponse({ error: 'Enter the Admin passcode.' }, 400);
    }

    const envPin = (env.ADMIN_PIN || '').trim();
    if (envPin) {
      const ok = await verifyConstantTimeString(pin, envPin);
      if (!ok) {
        return jsonResponse({ error: 'Wrong Admin passcode.' }, 401);
      }
      const adminToken = await createSession(env, '__admin__', true);
      const cookie = buildCookieHeader(
        request,
        ADMIN_COOKIE_NAME,
        adminToken,
        Math.floor(SESSION_TTL_MS / 1000)
      );
      return jsonResponse({ adminToken }, 200, { 'Set-Cookie': cookie });
    }

    const claimedRow = await env.DB.prepare(
      "SELECT value FROM app_config WHERE key = 'admin_pin_hash'"
    ).first<{ value: string }>();
    if (!claimedRow?.value) {
      return jsonResponse({ error: 'Claim an Admin passcode first.', needsClaim: true }, 400);
    }
    const ok = await verifySecret(pin, claimedRow.value);
    if (!ok) {
      return jsonResponse({ error: 'Wrong Admin passcode.' }, 401);
    }
    const adminToken = await createSession(env, '__admin__', true);
    const cookie = buildCookieHeader(
      request,
      ADMIN_COOKIE_NAME,
      adminToken,
      Math.floor(SESSION_TTL_MS / 1000)
    );
    return jsonResponse({ adminToken }, 200, { 'Set-Cookie': cookie });
  }

  if (path === '/api/admin/state' && method === 'GET') {
    const auth = await requireAdmin(request, env);
    if ('error' in auth) return auth.error;

    const [wRes, ordersRes, txRes, adsRes, logRes] = await Promise.all([
      env.DB.prepare('SELECT * FROM wallets').all<{ wallet_key: string; balance: number }>(),
      env.DB.prepare('SELECT * FROM ad_orders ORDER BY rowid ASC').all<Record<string, any>>(),
      env.DB.prepare('SELECT * FROM wallet_tx ORDER BY rowid ASC').all<Record<string, any>>(),
      env.DB.prepare('SELECT * FROM ads').all<Record<string, any>>(),
      env.DB.prepare('SELECT entry FROM audit_logs ORDER BY id ASC').all<{ entry: string }>(),
    ]);

    const wallets: Record<string, number> = {};
    for (const w of wRes.results) wallets[w.wallet_key] = w.balance;

    return jsonResponse({
      w: wallets,
      orders: ordersRes.results.map((o) => ({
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
      })),
      tx: txRes.results.map((t) => ({
        id: t.id,
        k: t.wallet_key,
        type: t.type,
        a: t.amount,
        ref: t.ref,
        st: t.status,
        d: t.created_at,
      })),
      ads: adsRes.results.map((a) => ({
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
      })),
      log: logRes.results.map((r) => r.entry),
    });
  }

  const adminDecideMatch = path.match(/^\/api\/admin\/orders\/([^/]+)\/decide$/);
  if (adminDecideMatch && method === 'POST') {
    const auth = await requireAdmin(request, env);
    if ('error' in auth) return auth.error;

    const orderId = decodeURIComponent(adminDecideMatch[1]).trim();
    const body = await readJsonBody(request);
    const approve = Boolean(body.approve);

    if (approve) {
      await collect100ToAdmin(env, orderId);
    } else {
      await env.DB.prepare("UPDATE ad_orders SET st = 'rejected' WHERE id = ?")
        .bind(orderId)
        .run();
      await addAuditLog(env, `REJECT ${orderId}`);
    }
    return jsonResponse({ ok: true });
  }

  const adminDeductMatch = path.match(/^\/api\/admin\/orders\/([^/]+)\/deduct-credit$/);
  if (adminDeductMatch && method === 'POST') {
    const auth = await requireAdmin(request, env);
    if ('error' in auth) return auth.error;

    const orderId = decodeURIComponent(adminDeductMatch[1]).trim();
    await deduct50AndCreditHost(env, orderId);
    return jsonResponse({ ok: true });
  }

  if (path === '/api/admin/commission/withdraw' && method === 'POST') {
    const auth = await requireAdmin(request, env);
    if ('error' in auth) return auth.error;

    const body = await readJsonBody(request);
    const amount = Math.floor(Number(body.amount || 0));
    const phone = typeof body.phone === 'string' ? body.phone.replace(/\s/g, '') : '';
    if (!(amount >= 100)) {
      return jsonResponse({ error: 'Minimum withdrawal is KES 100.' }, 400);
    }
    if (!PHONE_RE.test(phone)) {
      return jsonResponse({ error: 'Enter a valid M-Pesa number.' }, 400);
    }

    const upd = await env.DB.prepare(
      "UPDATE wallets SET balance = balance - ? WHERE wallet_key = 'commission_private' AND balance >= ?"
    )
      .bind(amount, amount)
      .run();
    if (!upd.meta.changes) {
      return jsonResponse({ error: 'Insufficient balance.' }, 400);
    }

    const txId = rid('TX');
    await env.DB.prepare(
      'INSERT INTO wallet_tx (id, wallet_key, type, amount, ref, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    )
      .bind(
        txId,
        'commission_private',
        'withdrawal',
        -amount,
        phone,
        'processing',
        new Date().toISOString()
      )
      .run();
    await addAuditLog(env, `POST /wallet/withdraw ${txId} (commission_private) KES ${amount}`);
    scheduleB2cSettlement(ctx, env, txId);
    return jsonResponse({ ok: true, txId });
  }

  return jsonResponse({ error: 'API route not found.' }, 404);
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname.startsWith('/api/')) {
      return handleApi(request, env, ctx);
    }

    if (url.pathname.startsWith('/uploads/') && (request.method === 'GET' || request.method === 'HEAD')) {
      const safeName = url.pathname.slice('/uploads/'.length);
      if (!safeName || !/^[a-zA-Z0-9._-]+$/.test(safeName)) {
        return new Response('Invalid file name', { status: 400 });
      }
      return serveKvObjectWithRange(request, env, `uploads/${safeName}`);
    }

    return env.ASSETS.fetch(request);
  },
};
