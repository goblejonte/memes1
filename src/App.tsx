import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Bell, Search, Video } from 'lucide-react';
import { DisclaimerBanner } from './components/DisclaimerBanner';
import { FeedCard } from './components/FeedCard';
import {
  AdFormModal,
  AdminModal,
  AdminPinModal,
  AuthModal,
  MenuModal,
  NotifModal,
  PayScreenModal,
  SearchModal,
  SettingsModal,
  ShareModal,
  SimpleInfoModal,
  StkModal,
  UploadModal,
} from './components/Modals';
import { PlayerModal } from './components/PlayerModal';
import { ProfileModal } from './components/ProfileModal';
import {
  buildDefaultChats,
  FEED_CATEGORIES,
  FeedCategoryFilter,
  INITIAL_STATE,
  matchesFeedCategory,
  parseCreatorKey,
  resolveCreator,
  rid,
  SEED_VIDEOS,
} from './data/memes';
import { api, BootstrapPayload } from './lib/api';
import { AdOrder, AppState, ChatMessage, ModalState, VideoItem } from './types';

function shuffleArray<T>(arr: T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export default function App() {
  const [state, setState] = useState<AppState>(() => ({ ...INITIAL_STATE }));
  const [uploadedVideos, setUploadedVideos] = useState<VideoItem[]>([]);
  const [shareCounts, setShareCounts] = useState<Record<number, number>>({});
  const [viewCounts, setViewCounts] = useState<Record<number, number>>({});
  const [likeCounts, setLikeCounts] = useState<Record<number, number>>({});
  const [modal, setModal] = useState<ModalState>({ type: 'none' });
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [categoryFilter, setCategoryFilter] = useState<FeedCategoryFilter>('all');

  // Feed sequence IDs (featured 6 first matching the screenshots, then infinite shuffled batches)
  const [feedIds, setFeedIds] = useState<number[]>(() => [1, 4, 7, 10, 13, 16]);
  const endRef = useRef<HTMLDivElement>(null);

  const allVideos = useMemo(() => {
    const combined = [...uploadedVideos, ...SEED_VIDEOS];
    return combined.map((v) => ({
      ...v,
      views: v.views + (viewCounts[v.id] || 0),
      likes: v.likes + (likeCounts[v.id] || 0),
      shares: v.shares + (shareCounts[v.id] || 0),
    }));
  }, [uploadedVideos, viewCounts, likeCounts, shareCounts]);

  const videoMap = useMemo(() => {
    const map = new Map<number, VideoItem>();
    allVideos.forEach((v) => map.set(v.id, v));
    return map;
  }, [allVideos]);

  const displayedVideos = useMemo(() => {
    if (categoryFilter === 'all') {
      return feedIds
        .map((id) => videoMap.get(id))
        .filter((v): v is VideoItem => Boolean(v));
    }
    if (categoryFilter === 'saved') {
      return state.saved
        .map((id) => videoMap.get(id))
        .filter((v): v is VideoItem => Boolean(v));
    }
    return allVideos.filter((v) => matchesFeedCategory(v, categoryFilter));
  }, [allVideos, categoryFilter, feedIds, state.saved, videoMap]);

  const updateState = useCallback((updater: (prev: AppState) => AppState) => {
    setState((prev) => updater(prev));
  }, []);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
  }, []);

  const applyBootstrap = useCallback((boot: BootstrapPayload) => {
    setUploadedVideos(boot.uploadedVideos || []);
    setViewCounts(boot.extraViews || {});
    setShareCounts(boot.extraShares || {});

    const likedList = Array.isArray(boot.l) ? boot.l : [];
    const othersLikes: Record<number, number> = {};
    Object.entries(boot.extraLikes || {}).forEach(([idStr, total]) => {
      const id = Number(idStr);
      othersLikes[id] = Math.max(0, Number(total) - (likedList.includes(id) ? 1 : 0));
    });
    setLikeCounts(othersLikes);

    if (boot.uploadedVideos?.length) {
      setFeedIds((prev) => {
        const existing = new Set(prev);
        const newIds = boot.uploadedVideos.map((v) => v.id).filter((id) => !existing.has(id));
        return newIds.length ? [...newIds, ...prev] : prev;
      });
    }

    setState((prev) => ({
      ...prev,
      me: boot.me,
      avatar: boot.avatar || '🙂',
      bio: boot.bio || '',
      users: boot.users || {},
      f: boot.f || [],
      l: boot.l || [],
      saved: boot.saved || [],
      chatLikes: boot.chatLikes || [],
      chats: boot.chats || {},
      notifications: boot.notifications?.length ? boot.notifications : prev.notifications,
      ads: boot.ads || [],
      orders: boot.orders || [],
      w: {
        platform: prev.w.platform || 0,
        commission_private: prev.w.commission_private || 0,
        ...boot.w,
      },
      tx: boot.tx || [],
    }));
  }, []);

  const refreshBootstrap = useCallback(async () => {
    try {
      const boot = await api.bootstrap();
      applyBootstrap(boot);
    } catch {
      // keep current state if offline
    }
  }, [applyBootstrap]);

  useEffect(() => {
    void refreshBootstrap();
  }, [refreshBootstrap]);

  useEffect(() => {
    if (!toastMsg) return;
    const t = setTimeout(() => setToastMsg(null), 4000);
    return () => clearTimeout(t);
  }, [toastMsg]);

  // Append more feed items on scroll
  const loadMoreFeed = useCallback(() => {
    setFeedIds((prev) => {
      const lastFive = prev.slice(-5);
      const pool = allVideos
        .map((v) => v.id)
        .filter((id) => !lastFive.includes(id));
      const nextBatch = shuffleArray(pool).slice(0, 6);
      return [...prev, ...nextBatch];
    });
  }, [allVideos]);

  useEffect(() => {
    if (categoryFilter !== 'all') return;
    const el = endRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          loadMoreFeed();
        }
      },
      { rootMargin: '800px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [categoryFilter, loadMoreFeed]);

  // Poll briefly while a withdrawal is processing on the server
  useEffect(() => {
    const hasPending = state.tx.some((x) => x.st === 'processing');
    if (!hasPending) return;
    const timer = setTimeout(() => {
      void refreshBootstrap();
    }, 2800);
    return () => clearTimeout(timer);
  }, [refreshBootstrap, state.tx]);

  // Deep link support (#v12)
  useEffect(() => {
    const match = window.location.hash.match(/^#v(\d+)/);
    if (match) {
      const id = Number(match[1]);
      if (SEED_VIDEOS.some((v) => v.id === id)) {
        setModal({ type: 'play', videoId: id });
      }
    }
  }, []);

  const closeModal = () => {
    setModal({ type: 'none' });
    if (window.location.hash) {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }
  };

  const requireAuth = () => {
    if (state.me) return false;
    setModal({ type: 'auth' });
    return true;
  };

  const handlePlay = (videoId: number) => {
    window.location.hash = 'v' + videoId;
    if (!state.vw.includes(videoId)) {
      setViewCounts((prev) => ({ ...prev, [videoId]: (prev[videoId] || 0) + 1 }));
      updateState((prev) => ({
        ...prev,
        vw: prev.vw.includes(videoId) ? prev.vw : [...prev.vw, videoId],
      }));
      void api.recordView(videoId).catch(() => {});
    }
    setModal({ type: 'play', videoId });
  };

  const handleFollow = (creatorKey: string) => {
    if (state.me && creatorKey.toLowerCase() === ('me:' + state.me).toLowerCase()) return;
    const isAlreadyFollowing = state.f.includes(creatorKey);
    updateState((prev) => {
      const exists = prev.f.includes(creatorKey);
      return {
        ...prev,
        f: exists ? prev.f.filter((x) => x !== creatorKey) : [...prev.f, creatorKey],
      };
    });
    if (!isAlreadyFollowing) {
      const creator = resolveCreator(parseCreatorKey(creatorKey), state);
      showToast(`Following @${creator.name} — you'll get notified when they drop a new video 🔔`);
    }
    void api.toggleFollow(creatorKey).catch(() => {});
  };

  const handleLike = (videoId: number) => {
    updateState((prev) => {
      const exists = prev.l.includes(videoId);
      return {
        ...prev,
        l: exists ? prev.l.filter((x) => x !== videoId) : [...prev.l, videoId],
      };
    });
    void api
      .toggleLike(videoId)
      .then((res) => {
        setLikeCounts((prev) => ({
          ...prev,
          [videoId]: Math.max(0, res.extraLikes - (res.liked ? 1 : 0)),
        }));
      })
      .catch(() => {});
  };

  const handleBookmark = (videoId: number) => {
    const isAlreadySaved = state.saved.includes(videoId);
    updateState((prev) => {
      const exists = prev.saved.includes(videoId);
      return {
        ...prev,
        saved: exists ? prev.saved.filter((x) => x !== videoId) : [videoId, ...prev.saved],
      };
    });
    showToast(isAlreadySaved ? 'Removed from Saved collection' : 'Saved to your collection');
    void api.toggleBookmark(videoId).catch(() => {});
  };

  const handleAddReply = (videoId: number, parentId: string | null, text: string) => {
    const video = videoMap.get(videoId);
    const seedMessages = !state.chats[videoId] && video ? buildDefaultChats(video) : [];
    const tempId = rid('C');
    const optimisticMsg: ChatMessage = {
      id: tempId,
      videoId,
      parentId,
      author: state.me || 'Guest',
      avatar: state.me ? state.avatar || '🙂' : '😎',
      verified: Boolean(state.me),
      text,
      createdAt: 'now',
      likes: 0,
    };

    updateState((prev) => {
      const base = prev.chats[videoId] || seedMessages;
      return {
        ...prev,
        chats: {
          ...prev.chats,
          [videoId]: [...base, optimisticMsg],
        },
      };
    });

    void api
      .addChatReply(videoId, parentId, text, seedMessages)
      .then((res) => {
        updateState((prev) => ({
          ...prev,
          chats: {
            ...prev.chats,
            [videoId]: (prev.chats[videoId] || []).map((m) =>
              m.id === tempId ? res.message : m
            ),
          },
        }));
      })
      .catch(() => {});
  };

  const handleToggleChatLike = (messageId: string) => {
    updateState((prev) => {
      const exists = prev.chatLikes.includes(messageId);
      return {
        ...prev,
        chatLikes: exists
          ? prev.chatLikes.filter((x) => x !== messageId)
          : [...prev.chatLikes, messageId],
      };
    });
    void api.toggleChatLike(messageId).catch(() => {});
  };

  const handleSimulateFollowedDrop = () => {
    if (!state.f.length) return;
    const pickedKey = state.f[Math.floor(Math.random() * state.f.length)];
    const creator = resolveCreator(parseCreatorKey(pickedKey), state);
    const creatorVideos = allVideos.filter((v) => resolveCreator(v.u, state).key === pickedKey);
    const pool = creatorVideos.length ? creatorVideos : allVideos;
    const vid = pool[Math.floor(Math.random() * pool.length)];
    if (!vid) return;

    void api
      .simulateDrop(creator.name, creator.avatar, vid.t, vid.id)
      .then((res) => {
        updateState((prev) => ({
          ...prev,
          notifications: [...prev.notifications, res.notification],
        }));
        showToast(`🔔 @${creator.name} dropped a new video!`);
      })
      .catch(() => {});
  };

  const handleUpdateAvatar = async (newAvatar: string) => {
    try {
      const res = await api.updateProfile({ avatar: newAvatar });
      updateState((prev) => {
        const nextChats: Record<number, ChatMessage[]> = {};
        Object.entries(prev.chats).forEach(([vidId, msgs]) => {
          nextChats[Number(vidId)] = msgs.map((m) =>
            m.author === res.user.username ? { ...m, avatar: res.user.avatar } : m
          );
        });
        return {
          ...prev,
          avatar: res.user.avatar,
          users: res.users,
          chats: nextChats,
          notifications: prev.notifications.map((n) =>
            n.actor === res.user.username ? { ...n, avatar: res.user.avatar } : n
          ),
        };
      });
      showToast('Profile photo updated 📸');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to update photo.');
    }
  };

  const handleShare = (videoId: number) => {
    setShareCounts((prev) => ({ ...prev, [videoId]: (prev[videoId] || 0) + 1 }));
    void api.recordShare(videoId).catch(() => {});
    setModal({ type: 'share', videoId });
  };

  const handleNextVideo = (currentId: number) => {
    const current = videoMap.get(currentId);
    const others = allVideos.filter((v) => v.id !== currentId);
    const preferred = others.filter(
      (v) => (current && v.c === current.c) || state.f.includes(resolveCreator(v.u, state).key)
    );
    const pool = preferred.length ? preferred : others;
    if (pool.length) {
      const next = pool[Math.floor(Math.random() * pool.length)];
      handlePlay(next.id);
    }
  };

  const handleAdEvent = useCallback(
    (event: 'imp' | 'done' | 'skip', orderId?: string) => {
      if (event === 'imp' && orderId) {
        void api.recordAdEvent(orderId).catch(() => {});
      }
      updateState((prev) => {
        const nextAds = orderId
          ? prev.ads.map((a) =>
              a.orderId === orderId
                ? {
                    ...a,
                    imp: a.imp + 1,
                    left: a.left != null ? Math.max(0, a.left - 1) : a.left,
                  }
                : a
            )
          : prev.ads;

        return {
          ...prev,
          ads: nextAds,
          ad: {
            ...prev.ad,
            [event]: prev.ad[event] + 1,
          },
        };
      });
    },
    [updateState]
  );

  const handleCreateOrder = async (payload: {
    adv: string;
    text: string;
    img: string;
    amt: number;
    phone: string;
    owner: string;
    vt: string;
  }) => {
    const res = await api.createOrder(payload);
    updateState((prev) => ({
      ...prev,
      orders: [...prev.orders, res.order],
    }));
    setModal({ type: 'payscreen', orderId: res.order.id });
  };

  const handleStartStk = async (orderId: string) => {
    const res = await api.startStk(orderId);
    updateState((prev) => ({
      ...prev,
      orders: prev.orders.map((o) => (o.id === orderId ? { ...o, co: res.co } : o)),
    }));
    setModal({ type: 'stk', orderId });
  };

  const handleStkCallback = async (order: AdOrder, resultCode: number) => {
    const res = await api.stkCallback(order.id, resultCode);
    if (!res.ok) {
      setModal({
        type: 'payscreen',
        orderId: order.id,
        error: res.error || 'Payment failed.',
      });
      return;
    }
    await refreshBootstrap();
    setModal({ type: 'paid', orderId: order.id, receipt: res.receipt || rid('MP') });
  };

  const handleTillClaim = async (
    orderId: string,
    code: string
  ): Promise<{ ok: boolean; msg?: string }> => {
    try {
      await api.submitTill(orderId, code);
      await refreshBootstrap();
      setModal({ type: 'till_submitted' });
      return { ok: true };
    } catch (err) {
      return { ok: false, msg: err instanceof Error ? err.message : 'Submission failed.' };
    }
  };

  const refreshAdminState = async () => {
    const adminData = await api.adminState();
    updateState((prev) => ({
      ...prev,
      w: { ...prev.w, ...adminData.w },
      orders: adminData.orders,
      tx: adminData.tx,
      ads: adminData.ads,
      log: adminData.log,
    }));
  };

  const handleAdminDecide = async (orderId: string, approve: boolean) => {
    await api.adminDecide(orderId, approve);
    await refreshAdminState();
  };

  const handleAdminDeductAndCredit = async (orderId: string) => {
    await api.adminDeductCredit(orderId);
    await refreshAdminState();
    await refreshBootstrap();
    showToast('50% deducted from Admin Wallet and credited to host user.');
  };

  const handleWithdraw = async (
    amount: number,
    phone: string
  ): Promise<{ ok: boolean; msg?: string }> => {
    try {
      await api.withdrawWallet(amount, phone);
      await refreshBootstrap();
      showToast('Withdrawal requested. Processing...');
      return { ok: true };
    } catch (err) {
      return { ok: false, msg: err instanceof Error ? err.message : 'Withdrawal failed.' };
    }
  };

  const handleWithdrawCommission = async (
    amount: number,
    phone: string
  ): Promise<{ ok: boolean; msg?: string }> => {
    try {
      await api.adminWithdrawCommission(amount, phone);
      await refreshAdminState();
      showToast('Commission withdrawal requested. Processing...');
      return { ok: true };
    } catch (err) {
      return { ok: false, msg: err instanceof Error ? err.message : 'Withdrawal failed.' };
    }
  };

  const unreadCount = state.notifications.filter((x) => !x.read).length;

  return (
    <div className="min-h-screen bg-[#0b0d14] text-white flex justify-center">
      <div className="w-full max-w-[520px] px-[14px] pb-10">
        {/* Sticky Header */}
        <header className="sticky top-0 z-10 bg-[#0b0d14] flex items-center py-[10px] gap-[14px]">
          <div className="flex-1 flex items-center">
            <img
              src="/assets/aistudio/Screenshot_2026-12-10_130554_0f55bace.png"
              alt="MEMES.COM"
              referrerPolicy="no-referrer"
              className="h-[38px] w-auto object-contain block mix-blend-lighten"
            />
          </div>

          <button
            type="button"
            aria-label="Notifications"
            onClick={() => {
              updateState((prev) => ({
                ...prev,
                n: [0, 1, 2],
                notifications: prev.notifications.map((item) => ({ ...item, read: true })),
              }));
              void api.markNotificationsRead().catch(() => {});
              setModal({ type: 'notif' });
            }}
            className="w-[30px] h-[30px] relative flex items-center justify-center"
          >
            <Bell className="w-[26px] h-[26px] stroke-[2]" />
            {unreadCount > 0 && (
              <span className="absolute -top-[6px] -right-[8px] bg-[#ef4444] rounded-[9px] text-[12px] font-bold min-w-[18px] h-[18px] grid place-items-center px-1 tabular-nums">
                {unreadCount}
              </span>
            )}
          </button>

          <button
            type="button"
            aria-label="Search"
            onClick={() => setModal({ type: 'search' })}
            className="w-[30px] h-[30px] flex items-center justify-center"
          >
            <Search className="w-[26px] h-[26px] stroke-[2]" />
          </button>

          <button
            type="button"
            aria-label="Video menu"
            onClick={() => setModal({ type: 'menu' })}
            className="bg-[#7c3aed] rounded-[14px] w-[46px] h-[42px] grid place-items-center hover:bg-[#6d28d9] transition-colors"
          >
            <Video className="w-[24px] h-[24px] fill-white text-white" />
          </button>
        </header>

        {/* Infinite Feed */}
        <main>
          <nav
            aria-label="Filter videos by category"
            className="flex items-center gap-1 p-1 mt-1 mb-2 bg-[#171a26] border border-[#23263a] rounded-[14px] overflow-x-auto"
          >
            {FEED_CATEGORIES.map((cat) => {
              const active = categoryFilter === cat.id;
              const label =
                cat.id === 'saved' && state.saved.length > 0
                  ? `${cat.label} (${state.saved.length})`
                  : cat.label;
              return (
                <button
                  key={cat.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setCategoryFilter(cat.id)}
                  className={`flex-1 min-h-[40px] px-2.5 py-2 rounded-[10px] text-[13px] font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#7c3aed] text-white'
                      : 'text-[#a9adbb] hover:text-white hover:bg-white/5'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </nav>

          <DisclaimerBanner />

          {displayedVideos.length === 0 ? (
            <div className="mt-6 p-6 rounded-[16px] bg-[#171a26] border border-[#23263a] text-center">
              <p className="text-sm text-[#a9adbb] mb-3">
                {categoryFilter === 'saved'
                  ? 'No saved videos yet. Tap the bookmark icon on any video to save it to your collection.'
                  : 'No videos found in this category yet.'}
              </p>
              <button
                type="button"
                onClick={() => setCategoryFilter('all')}
                className="px-4 py-2 rounded-[10px] bg-[#7c3aed] text-white text-sm font-semibold hover:bg-[#6d28d9] transition-colors cursor-pointer"
              >
                Show All Videos
              </button>
            </div>
          ) : (
            displayedVideos.map((video, index) => (
              <FeedCard
                key={`${categoryFilter}-${video.id}-${index}`}
                video={video}
                state={state}
                onPlay={handlePlay}
                onProfile={(creatorKey) => setModal({ type: 'profile', creatorKey })}
                onFollow={handleFollow}
                onLike={handleLike}
                onBookmark={handleBookmark}
                onShare={handleShare}
                onAdInfo={(videoId) => setModal({ type: 'adform', videoId })}
                onAddReply={handleAddReply}
                onToggleChatLike={handleToggleChatLike}
              />
            ))
          )}
        </main>

        <div ref={endRef} className="h-[1px]" />
      </div>

      {/* Modals */}
      {modal.type === 'play' && videoMap.get(modal.videoId) && (
        <PlayerModal
          video={videoMap.get(modal.videoId)!}
          allVideos={allVideos}
          state={state}
          onClose={closeModal}
          onProfile={(creatorKey) => setModal({ type: 'profile', creatorKey })}
          onFollow={handleFollow}
          onLike={handleLike}
          onBookmark={handleBookmark}
          onShare={handleShare}
          onNext={handleNextVideo}
          onAdEvent={handleAdEvent}
          onAddReply={handleAddReply}
          onToggleChatLike={handleToggleChatLike}
        />
      )}

      {modal.type === 'profile' && (
        <ProfileModal
          creatorKey={modal.creatorKey}
          initialTab={modal.initialTab}
          allVideos={allVideos}
          state={state}
          onClose={closeModal}
          onPlay={handlePlay}
          onFollow={handleFollow}
          onWithdraw={handleWithdraw}
          onOpenSettings={() => setModal({ type: 'settings' })}
          onUpdateAvatar={handleUpdateAvatar}
        />
      )}

      {modal.type === 'share' && (
        <ShareModal videoId={modal.videoId} onClose={closeModal} />
      )}

      {modal.type === 'search' && (
        <SearchModal
          allVideos={allVideos}
          state={state}
          onClose={closeModal}
          onPlay={handlePlay}
          onProfile={(creatorKey) => setModal({ type: 'profile', creatorKey })}
        />
      )}

      {modal.type === 'notif' && (
        <NotifModal
          state={state}
          onClose={closeModal}
          onPlay={handlePlay}
          onSimulateFollowedDrop={handleSimulateFollowedDrop}
          onAuth={() => setModal({ type: 'auth' })}
          onMyProfile={() =>
            state.me
              ? setModal({ type: 'profile', creatorKey: 'me:' + state.me })
              : setModal({ type: 'auth' })
          }
          onLogout={() => {
            updateState((prev) => ({ ...prev, me: null, orders: [], tx: [] }));
            closeModal();
            void api
              .logout()
              .catch(() => {})
              .finally(() => {
                void refreshBootstrap();
              });
          }}
        />
      )}

      {modal.type === 'menu' && (
        <MenuModal
          state={state}
          onClose={closeModal}
          onAuth={() => setModal({ type: 'auth' })}
          onMyProfile={() =>
            state.me
              ? setModal({ type: 'profile', creatorKey: 'me:' + state.me })
              : setModal({ type: 'auth' })
          }
          onMyWallet={() =>
            state.me
              ? setModal({ type: 'profile', creatorKey: 'me:' + state.me, initialTab: 'wallet' })
              : setModal({ type: 'auth' })
          }
          onUpload={() => {
            if (!requireAuth()) setModal({ type: 'upload' });
          }}
          onSettings={() => {
            if (!requireAuth()) setModal({ type: 'settings' });
          }}
        />
      )}

      {modal.type === 'auth' && (
        <AuthModal
          onClose={closeModal}
          onLogin={async (username, avatar, password) => {
            const res = await api.login(username, avatar, password);
            await refreshBootstrap();
            closeModal();
            showToast(
              res.created
                ? `Welcome @${res.user.username}! Profile created 🎉`
                : `Welcome back @${res.user.username}! 🎉`
            );
          }}
        />
      )}

      {modal.type === 'upload' && state.me && (
        <UploadModal
          me={state.me}
          nextId={1000 + uploadedVideos.length}
          onClose={closeModal}
          onPublish={({ video, notification }) => {
            setUploadedVideos((prev) => [video, ...prev]);
            setFeedIds((prev) => [video.id, ...prev]);
            updateState((prev) => ({
              ...prev,
              notifications: [...prev.notifications, notification],
            }));
            closeModal();
            window.scrollTo({ top: 0, behavior: 'smooth' });
            showToast('Posted to public feed & followers notified 🔔');
          }}
        />
      )}

      {modal.type === 'settings' && (
        <SettingsModal
          avatar={state.avatar || '🙂'}
          bio={state.bio}
          onClose={closeModal}
          onUpdateAvatar={handleUpdateAvatar}
          onSaveBio={async (newBio) => {
            try {
              const res = await api.updateProfile({ bio: newBio });
              updateState((prev) => ({
                ...prev,
                bio: res.user.bio,
                users: res.users,
              }));
              closeModal();
              showToast('Bio saved ✓');
            } catch (err) {
              showToast(err instanceof Error ? err.message : 'Failed to save bio.');
            }
          }}
          onLogout={() => {
            updateState((prev) => ({ ...prev, me: null, orders: [], tx: [] }));
            closeModal();
            void api
              .logout()
              .catch(() => {})
              .finally(() => {
                void refreshBootstrap();
              });
          }}
          onOpenAdmin={() => setModal({ type: 'admin_pin' })}
        />
      )}

      {modal.type === 'adform' && videoMap.get(modal.videoId) && (
        <AdFormModal
          video={videoMap.get(modal.videoId)!}
          state={state}
          onClose={closeModal}
          onCreateOrder={handleCreateOrder}
        />
      )}

      {modal.type === 'payscreen' &&
        state.orders.find((o) => o.id === modal.orderId) && (
          <PayScreenModal
            order={state.orders.find((o) => o.id === modal.orderId)!}
            initialError={modal.error}
            onClose={closeModal}
            onStartStk={handleStartStk}
            onTillClaim={handleTillClaim}
          />
        )}

      {modal.type === 'stk' && state.orders.find((o) => o.id === modal.orderId) && (
        <StkModal
          order={state.orders.find((o) => o.id === modal.orderId)!}
          onClose={closeModal}
          onConfirm={(order, pin) => handleStkCallback(order, pin === '0000' ? 2001 : 0)}
          onCancel={(order) => handleStkCallback(order, 1032)}
        />
      )}

      {modal.type === 'admin_pin' && (
        <AdminPinModal
          onClose={closeModal}
          onUnlock={async () => {
            await refreshAdminState();
            setModal({ type: 'admin' });
          }}
        />
      )}

      {modal.type === 'admin' && (
        <AdminModal
          state={state}
          onClose={closeModal}
          onDecide={handleAdminDecide}
          onDeductAndCredit={handleAdminDeductAndCredit}
          onWithdrawCommission={handleWithdrawCommission}
        />
      )}

      {(modal.type === 'paid' || modal.type === 'till_submitted') && (
        <SimpleInfoModal modal={modal} onClose={closeModal} />
      )}

      {/* Toast */}
      {toastMsg && (
        <div className="fixed left-1/2 bottom-[30px] -translate-x-1/2 bg-[#6d28d9] px-[18px] py-3 rounded-[12px] z-50 max-w-[90%] text-center shadow-lg text-sm font-medium">
          {toastMsg}
        </div>
      )}
    </div>
  );
}
