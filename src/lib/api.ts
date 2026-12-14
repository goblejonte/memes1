import type {
  AdItem,
  AdOrder,
  AppNotification,
  ChatMessage,
  PublicUserProfile,
  VideoItem,
  WalletTx,
} from '../types';

let authToken: string | null = null;
let adminToken: string | null = null;

function getVisitorId(): string {
  try {
    let vid = localStorage.getItem('mc_vid');
    if (!vid) {
      vid = 'v_' + Math.random().toString(36).slice(2, 12);
      localStorage.setItem('mc_vid', vid);
    }
    return vid;
  } catch {
    return 'v_guest';
  }
}

export function setAuthToken(token: string | null) {
  authToken = token;
}

export function hasAuthToken(): boolean {
  return Boolean(authToken);
}

export function setAdminToken(token: string | null) {
  adminToken = token;
}

async function apiFetch<T>(
  url: string,
  options: RequestInit = {},
  useAdminToken = false
): Promise<T> {
  const headers = new Headers(options.headers || {});
  headers.set('x-visitor-id', getVisitorId());
  headers.set('X-Requested-With', 'fetch');
  const token = useAdminToken ? adminToken : authToken;
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  if (options.body && !(options.body instanceof File) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(url, { ...options, credentials: 'same-origin', headers });
  const contentType = res.headers.get('content-type') || '';
  if (res.ok && !contentType.includes('application/json')) {
    throw new Error('Backend API is not responding with JSON.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`) as Error & {
      needsPassword?: boolean;
      needsClaim?: boolean;
      status?: number;
    };
    err.needsPassword = Boolean(data.needsPassword);
    err.needsClaim = Boolean(data.needsClaim);
    err.status = res.status;
    throw err;
  }
  return data as T;
}

export interface BootstrapPayload {
  me: string | null;
  avatar: string;
  bio: string;
  users: Record<string, PublicUserProfile>;
  uploadedVideos: VideoItem[];
  extraViews: Record<number, number>;
  extraShares: Record<number, number>;
  extraLikes: Record<number, number>;
  f: string[];
  l: number[];
  saved: number[];
  chatLikes: string[];
  chats: Record<number, ChatMessage[]>;
  notifications: AppNotification[];
  ads: AdItem[];
  orders: AdOrder[];
  w: Record<string, number>;
  tx: WalletTx[];
}

export const api = {
  bootstrap: () => apiFetch<BootstrapPayload>('/api/bootstrap'),

  login: async (username: string, avatar: string, password?: string) => {
    const res = await apiFetch<{
      token: string;
      created: boolean;
      user: PublicUserProfile;
      users: Record<string, PublicUserProfile>;
    }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, avatar, password }),
    });
    authToken = res.token;
    return res;
  },

  logout: async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } finally {
      authToken = null;
    }
  },

  updateProfile: (payload: { avatar?: string; bio?: string }) =>
    apiFetch<{ user: PublicUserProfile; users: Record<string, PublicUserProfile> }>(
      '/api/profile/me',
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }
    ),

  uploadMediaFile: (
    file: File,
    options?: { signal?: AbortSignal; onProgress?: (progress: number) => void }
  ): Promise<string> => {
    if (file.size > 10 * 1024 * 1024) {
      return Promise.reject(new Error('Video must be 10 MB or smaller.'));
    }

    const signal = options?.signal;
    if (signal?.aborted) {
      return Promise.reject(new DOMException('Upload cancelled.', 'AbortError'));
    }

    return new Promise<string>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      let settled = false;
      let stallTimer: ReturnType<typeof setTimeout> | null = null;

      const clearTimers = () => {
        if (stallTimer) {
          clearTimeout(stallTimer);
          stallTimer = null;
        }
      };

      const cleanup = () => {
        clearTimers();
        signal?.removeEventListener('abort', onAbort);
      };

      const fail = (err: Error) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      };

      const resetStallTimer = () => {
        if (stallTimer) clearTimeout(stallTimer);
        stallTimer = setTimeout(() => {
          if (settled) return;
          xhr.abort();
          fail(new Error('Upload stalled for too long. Please check your connection and try again.'));
        }, 35_000);
      };

      const onAbort = () => {
        xhr.abort();
        fail(new DOMException('Upload cancelled.', 'AbortError'));
      };

      signal?.addEventListener('abort', onAbort, { once: true });

      xhr.open('POST', '/api/media/upload', true);
      xhr.withCredentials = true;
      xhr.timeout = 90_000;
      xhr.setRequestHeader('Content-Type', file.type || 'video/mp4');
      xhr.setRequestHeader('x-visitor-id', getVisitorId());
      xhr.setRequestHeader('X-Requested-With', 'fetch');
      if (authToken) {
        xhr.setRequestHeader('Authorization', `Bearer ${authToken}`);
      }

      resetStallTimer();

      xhr.upload.onprogress = (ev) => {
        resetStallTimer();
        if (ev.lengthComputable && ev.total > 0) {
          options?.onProgress?.(Math.min(1, Math.max(0, ev.loaded / ev.total)));
        }
      };

      xhr.ontimeout = () => {
        fail(new Error('Video upload timed out. Please check your connection and try again.'));
      };

      xhr.onload = () => {
        if (settled) return;
        let data: { url?: string; error?: string } = {};
        try {
          data = JSON.parse(xhr.responseText || '{}');
        } catch {
          data = {};
        }
        if (xhr.status >= 200 && xhr.status < 300 && data.url) {
          settled = true;
          cleanup();
          options?.onProgress?.(1);
          resolve(data.url);
        } else if (xhr.status === 401) {
          fail(new Error(data.error || 'Please log in again before uploading.'));
        } else if (xhr.status === 413) {
          fail(new Error(data.error || 'Video must be 10 MB or smaller.'));
        } else {
          fail(new Error(data.error || `Media upload failed (${xhr.status || 'network error'}).`));
        }
      };

      xhr.onerror = () => {
        fail(new Error('Network error while uploading media.'));
      };

      xhr.onabort = () => {
        fail(new DOMException('Upload cancelled.', 'AbortError'));
      };

      xhr.send(file);
    });
  },

  publishVideo: async (
    payload: {
      title: string;
      cat: number;
      dur: number;
      aspectRatio: '9:16' | '16:9';
      videoUrl: string;
      thumbDataUrl?: string;
    },
    signal?: AbortSignal
  ) => {
    const controller = new AbortController();
    let timedOut = false;

    const onExternalAbort = () => controller.abort();
    if (signal?.aborted) {
      throw new DOMException('Upload cancelled.', 'AbortError');
    }
    signal?.addEventListener('abort', onExternalAbort, { once: true });

    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 30_000);

    try {
      return await apiFetch<{ video: VideoItem; notification: AppNotification }>('/api/videos', {
        method: 'POST',
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
    } catch (err) {
      if (timedOut && !signal?.aborted) {
        throw new Error('Publishing video timed out. Please try again.');
      }
      throw err;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onExternalAbort);
    }
  },

  recordView: (videoId: number) =>
    apiFetch<{ ok: boolean }>(`/api/videos/${videoId}/view`, { method: 'POST' }),

  recordShare: (videoId: number) =>
    apiFetch<{ ok: boolean }>(`/api/videos/${videoId}/share`, { method: 'POST' }),

  toggleLike: (videoId: number) =>
    apiFetch<{ liked: boolean; extraLikes: number }>(`/api/videos/${videoId}/like`, {
      method: 'POST',
    }),

  toggleBookmark: (videoId: number) =>
    apiFetch<{ saved: boolean }>(`/api/videos/${videoId}/bookmark`, {
      method: 'POST',
    }),

  toggleFollow: (creatorKey: string) =>
    apiFetch<{ following: boolean }>('/api/follows/toggle', {
      method: 'POST',
      body: JSON.stringify({ creatorKey }),
    }),

  addChatReply: (
    videoId: number,
    parentId: string | null,
    text: string,
    seedMessages: ChatMessage[]
  ) =>
    apiFetch<{ message: ChatMessage }>(`/api/videos/${videoId}/chats`, {
      method: 'POST',
      body: JSON.stringify({ parentId, text, seedMessages }),
    }),

  toggleChatLike: (messageId: string) =>
    apiFetch<{ liked: boolean }>(`/api/chats/${encodeURIComponent(messageId)}/like`, {
      method: 'POST',
    }),

  markNotificationsRead: () =>
    apiFetch<{ ok: boolean }>('/api/notifications/read', { method: 'POST' }),

  simulateDrop: (actor: string, avatar: string, title: string, videoId: number) =>
    apiFetch<{ notification: AppNotification }>('/api/notifications/simulate-drop', {
      method: 'POST',
      body: JSON.stringify({ actor, avatar, title, videoId }),
    }),

  createOrder: (payload: {
    adv: string;
    text: string;
    img: string;
    amt: number;
    phone: string;
    owner: string;
    vt: string;
  }) =>
    apiFetch<{ order: AdOrder }>('/api/orders', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  startStk: (orderId: string) =>
    apiFetch<{ co: string }>(`/api/orders/${encodeURIComponent(orderId)}/stk`, {
      method: 'POST',
    }),

  stkCallback: (orderId: string, resultCode: number) =>
    apiFetch<{ ok: boolean; receipt?: string; error?: string }>(
      `/api/orders/${encodeURIComponent(orderId)}/stk-callback`,
      {
        method: 'POST',
        body: JSON.stringify({ resultCode }),
      }
    ),

  submitTill: (orderId: string, code: string) =>
    apiFetch<{ ok: boolean }>(`/api/orders/${encodeURIComponent(orderId)}/till`, {
      method: 'POST',
      body: JSON.stringify({ code }),
    }),

  recordAdEvent: (orderId: string) =>
    apiFetch<{ ok: boolean }>(`/api/ads/${encodeURIComponent(orderId)}/event`, {
      method: 'POST',
    }),

  withdrawWallet: (amount: number, phone: string) =>
    apiFetch<{ ok: boolean; txId: string }>('/api/wallets/withdraw', {
      method: 'POST',
      body: JSON.stringify({ amount, phone }),
    }),

  adminStatus: () =>
    apiFetch<{ configured: boolean; claimed: boolean; unlocked?: boolean }>('/api/admin/status'),

  adminClaim: async (pin: string) => {
    const res = await apiFetch<{ adminToken: string }>('/api/admin/claim', {
      method: 'POST',
      body: JSON.stringify({ pin }),
    });
    adminToken = res.adminToken;
    return res;
  },

  adminUnlock: async (pin: string) => {
    const res = await apiFetch<{ adminToken: string }>('/api/admin/unlock', {
      method: 'POST',
      body: JSON.stringify({ pin }),
    });
    adminToken = res.adminToken;
    return res;
  },

  adminState: () =>
    apiFetch<{
      w: Record<string, number>;
      orders: AdOrder[];
      tx: WalletTx[];
      ads: AdItem[];
      log: string[];
    }>('/api/admin/state', {}, true),

  adminDecide: (orderId: string, approve: boolean) =>
    apiFetch<{ ok: boolean }>(
      `/api/admin/orders/${encodeURIComponent(orderId)}/decide`,
      {
        method: 'POST',
        body: JSON.stringify({ approve }),
      },
      true
    ),

  adminDeductCredit: (orderId: string) =>
    apiFetch<{ ok: boolean }>(
      `/api/admin/orders/${encodeURIComponent(orderId)}/deduct-credit`,
      { method: 'POST' },
      true
    ),

  adminWithdrawCommission: (amount: number, phone: string) =>
    apiFetch<{ ok: boolean; txId: string }>(
      '/api/admin/commission/withdraw',
      {
        method: 'POST',
        body: JSON.stringify({ amount, phone }),
      },
      true
    ),
};
