import { useRef, useState } from 'react';
import { ArrowLeft, Bookmark, Camera, Check, Heart, Info, MoreVertical, Play, UserPlus, Wallet } from 'lucide-react';
import { fmt, parseCreatorKey, PHONE_REGEX, resolveCreator } from '../data/memes';
import { AppState, VideoItem } from '../types';
import { AvatarDisplay, processAvatarFile } from './AvatarDisplay';
import { VideoGrid } from './VideoGrid';

interface ProfileModalProps {
  creatorKey: string;
  initialTab?: 'videos' | 'likes' | 'saved' | 'about' | 'wallet';
  allVideos: VideoItem[];
  state: AppState;
  onClose: () => void;
  onPlay: (videoId: number) => void;
  onFollow: (creatorKey: string) => void;
  onWithdraw: (amount: number, phone: string) => Promise<{ ok: boolean; msg?: string }>;
  onOpenSettings?: () => void;
  onUpdateAvatar?: (newAvatar: string) => void;
}

const TX_LABELS: Record<string, string> = {
  ad_earning: '50% Ad host credit (from Admin Wallet)',
  commission: '50% Advert commission',
  admin_collect: 'Admin fee collected (100%)',
  admin_deduct: 'Admin 50% deduction',
  withdrawal: 'Withdrawal to M-Pesa',
  reversal: 'Withdrawal reversed',
};

export function ProfileModal({
  creatorKey,
  initialTab = 'videos',
  allVideos,
  state,
  onClose,
  onPlay,
  onFollow,
  onWithdraw,
  onOpenSettings,
  onUpdateAvatar,
}: ProfileModalProps) {
  const [tab, setTab] = useState<'videos' | 'likes' | 'saved' | 'about' | 'wallet'>(initialTab);
  const [withdrawAmount, setWithdrawAmount] = useState('');
  const [withdrawPhone, setWithdrawPhone] = useState('');
  const [withdrawMsg, setWithdrawMsg] = useState('');
  const [photoError, setPhotoError] = useState('');
  const photoInputRef = useRef<HTMLInputElement>(null);

  const handlePhotoChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !onUpdateAvatar) return;
    setPhotoError('');
    try {
      const dataUrl = await processAvatarFile(file);
      onUpdateAvatar(dataUrl);
    } catch (err) {
      setPhotoError(err instanceof Error ? err.message : 'Failed to load photo.');
    }
    e.target.value = '';
  };

  const parsed = parseCreatorKey(creatorKey);
  const creator = resolveCreator(parsed, state);
  const isFollowing = state.f.includes(creator.key);
  const followerCount = creator.baseFollowers + (isFollowing ? 1 : 0);
  const followingCount = creator.isMe ? state.f.length : 328;

  const creatorVideos = allVideos.filter((v) =>
    typeof parsed === 'number'
      ? v.u === parsed
      : String(v.uname || v.u).toLowerCase() === parsed.toLowerCase()
  );
  const likedVideos = allVideos.filter((v) => state.l.includes(v.id));
  const savedVideos = state.saved
    .map((id) => allVideos.find((v) => v.id === id))
    .filter((v): v is VideoItem => Boolean(v));

  const walletKey = 'me:' + state.me;
  const walletBalance = state.w[walletKey] || 0;
  const walletTx = state.tx.filter((x) => x.k === walletKey).slice().reverse();
  const totalEarned = walletTx
    .filter((x) => x.type === 'ad_earning')
    .reduce((a, x) => a + x.a, 0);
  const totalOut = walletTx
    .filter((x) => x.type === 'withdrawal' && x.st !== 'failed')
    .reduce((a, x) => a - x.a, 0);
  const totalPending = walletTx
    .filter((x) => x.st === 'processing')
    .reduce((a, x) => a - x.a, 0);

  const handleWithdrawSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedPhone = withdrawPhone.replace(/\s/g, '');
    if (!PHONE_REGEX.test(cleanedPhone)) {
      setWithdrawMsg('Enter a valid M-Pesa number.');
      return;
    }
    setWithdrawMsg('Requesting...');
    const res = await onWithdraw(Number(withdrawAmount), cleanedPhone);
    if (!res.ok) {
      setWithdrawMsg(res.msg || 'Withdrawal failed.');
      return;
    }
    setWithdrawAmount('');
    setWithdrawMsg('');
  };

  return (
    <div className="fixed inset-0 bg-black/85 z-20 flex justify-center overflow-auto">
      <div className="bg-[#0b0d14] w-full max-w-[520px] min-h-full p-[14px] relative">
        {/* Top Bar matching FunnyKing screenshot */}
        <div className="flex items-center justify-between py-2 mb-2">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onClose}
              aria-label="Back"
              className="p-1.5 -ml-1.5 rounded-full hover:bg-white/10"
            >
              <ArrowLeft className="w-6 h-6" />
            </button>
            <h2 className="text-[20px] font-bold truncate">{creator.name}</h2>
          </div>

          <button
            type="button"
            onClick={() => (creator.isMe && onOpenSettings ? onOpenSettings() : onClose())}
            aria-label="More options"
            className="p-1.5 rounded-full hover:bg-white/10"
          >
            <MoreVertical className="w-5 h-5" />
          </button>
        </div>

        {/* Profile Header */}
        <div className="flex items-center gap-3.5 py-2">
          <div className="relative w-[88px] h-[88px] text-[48px] rounded-full border-[3px] border-[#7c3aed] flex items-center justify-center bg-[#2a2d3d] shrink-0">
            <div className="w-full h-full rounded-full overflow-hidden flex items-center justify-center">
              <AvatarDisplay avatar={creator.avatar} alt={creator.name} />
            </div>
            {creator.isMe && onUpdateAvatar ? (
              <>
                <input
                  ref={photoInputRef}
                  type="file"
                  accept="image/*"
                  onChange={handlePhotoChange}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => photoInputRef.current?.click()}
                  aria-label="Upload or change profile photo"
                  className="absolute bottom-0 right-0 w-7 h-7 rounded-full bg-[#7c3aed] hover:bg-[#6d28d9] flex items-center justify-center border-2 border-[#0b0d14] cursor-pointer"
                >
                  <Camera className="w-3.5 h-3.5 text-white" />
                </button>
              </>
            ) : (
              <span className="absolute bottom-0 right-0 w-6 h-6 rounded-full bg-[#3b82f6] flex items-center justify-center border-2 border-[#0b0d14]">
                <Check className="w-3.5 h-3.5 text-white stroke-[3]" />
              </span>
            )}
          </div>

          <div className="flex-1 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <h3 className="text-[21px] font-bold m-0 truncate">{creator.name}</h3>
                <span className="inline-flex items-center justify-center w-4 h-4 rounded-full bg-[#3b82f6] shrink-0">
                  <Check className="w-2.5 h-2.5 text-white stroke-[3]" />
                </span>
              </div>

              {creator.isMe && onUpdateAvatar ? (
                <button
                  type="button"
                  onClick={() => photoInputRef.current?.click()}
                  className="bg-[#171a26] border border-[#2a2d3d] hover:border-[#7c3aed] rounded-[12px] px-3 py-1.5 text-xs font-semibold text-white whitespace-nowrap shrink-0 flex items-center gap-1.5"
                >
                  <Camera className="w-3.5 h-3.5 text-[#a78bfa]" />
                  <span>Change photo</span>
                </button>
              ) : (
                !creator.isMe && (
                  <button
                    type="button"
                    onClick={() => onFollow(creator.key)}
                    className={`rounded-[12px] px-4 py-2 font-semibold whitespace-nowrap shrink-0 flex items-center gap-1.5 text-sm ${
                      isFollowing ? 'bg-[#2a2d3d] text-white' : 'bg-[#7c3aed] text-white'
                    }`}
                  >
                    {!isFollowing && <UserPlus className="w-4 h-4" />}
                    <span>{isFollowing ? 'Following' : 'Follow'}</span>
                  </button>
                )
              )}
            </div>

            <div className="text-[#a9adbb] text-[14px] mt-1 tabular-nums">
              {fmt(followerCount)} Followers <span className="mx-1">·</span> {followingCount} Following
            </div>
            <p className="text-[14px] text-white/95 mt-1.5 leading-snug">{creator.bio}</p>
            {photoError && <p className="text-[#f87171] text-xs mt-1">{photoError}</p>}
          </div>
        </div>

        {/* Profile Tabs */}
        <div className="flex border-b border-[#222] mt-3">
          <button
            type="button"
            onClick={() => setTab('videos')}
            className={`flex-1 py-3 flex items-center justify-center gap-1.5 text-sm font-medium border-b-[3px] transition-colors ${
              tab === 'videos'
                ? 'text-white border-[#7c3aed]'
                : 'text-[#a9adbb] border-transparent'
            }`}
          >
            <Play className="w-4 h-4" />
            <span>Videos</span>
          </button>

          <button
            type="button"
            onClick={() => setTab('likes')}
            className={`flex-1 py-3 flex items-center justify-center gap-1.5 text-sm font-medium border-b-[3px] transition-colors ${
              tab === 'likes'
                ? 'text-white border-[#7c3aed]'
                : 'text-[#a9adbb] border-transparent'
            }`}
          >
            <Heart className="w-4 h-4" />
            <span>Likes</span>
          </button>

          {creator.isMe && (
            <button
              type="button"
              onClick={() => setTab('saved')}
              className={`flex-1 py-3 flex items-center justify-center gap-1.5 text-sm font-medium border-b-[3px] transition-colors ${
                tab === 'saved'
                  ? 'text-white border-[#7c3aed]'
                  : 'text-[#a9adbb] border-transparent'
              }`}
            >
              <Bookmark className="w-4 h-4" />
              <span>Saved</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setTab('about')}
            className={`flex-1 py-3 flex items-center justify-center gap-1.5 text-sm font-medium border-b-[3px] transition-colors ${
              tab === 'about'
                ? 'text-white border-[#7c3aed]'
                : 'text-[#a9adbb] border-transparent'
            }`}
          >
            <Info className="w-4 h-4" />
            <span>About</span>
          </button>

          {creator.isMe && (
            <button
              type="button"
              onClick={() => setTab('wallet')}
              className={`flex-1 py-3 flex items-center justify-center gap-1.5 text-sm font-medium border-b-[3px] transition-colors ${
                tab === 'wallet'
                  ? 'text-white border-[#7c3aed]'
                  : 'text-[#a9adbb] border-transparent'
              }`}
            >
              <Wallet className="w-4 h-4" />
              <span>Wallet</span>
            </button>
          )}
        </div>

        {/* Tab Body */}
        <div className="pb-8">
          {tab === 'videos' && (
            <VideoGrid videos={creatorVideos} state={state} onPlay={onPlay} />
          )}

          {tab === 'likes' && (
            <VideoGrid
              videos={likedVideos}
              state={state}
              onPlay={onPlay}
              emptyText="No liked videos yet."
            />
          )}

          {tab === 'saved' && creator.isMe && (
            <VideoGrid
              videos={savedVideos}
              state={state}
              onPlay={onPlay}
              emptyText="No saved videos yet. Tap the bookmark icon on any video to save it."
            />
          )}

          {tab === 'about' && (
            <div className="mt-4 space-y-2 text-[15px]">
              <p>{creator.bio}</p>
              <p className="text-[#a9adbb] text-sm tabular-nums">
                {creatorVideos.length} videos · {fmt(followerCount)} followers
              </p>
            </div>
          )}

          {tab === 'wallet' && creator.isMe && (
            <div className="mt-3">
              <div className="bg-[#171a26] rounded-[16px] p-4">
                <div className="text-[#a9adbb] text-sm">
                  🔒 Private wallet, only you can see this
                </div>
                <div className="text-[34px] font-extrabold mt-1 tabular-nums">
                  KES {walletBalance.toLocaleString()}
                </div>
                <small className="text-[#a9adbb] tabular-nums block mt-0.5">
                  Credited 50% from Admin Wallet (100% ad fee → 50% deducted → 50% to host)
                </small>
                <small className="text-[#a9adbb] tabular-nums block mt-1">
                  Earned {totalEarned.toLocaleString()} · Withdrawn {totalOut.toLocaleString()}
                  {totalPending > 0 ? ` · Processing ${totalPending.toLocaleString()}` : ''}
                </small>
              </div>

              <form onSubmit={handleWithdrawSubmit} className="mt-3 space-y-2">
                <input
                  type="number"
                  value={withdrawAmount}
                  onChange={(e) => setWithdrawAmount(e.target.value)}
                  placeholder="Amount (min KES 100)"
                  className="w-full bg-[#171a26] border border-[#2a2d3d] rounded-[12px] text-white p-3"
                />
                <input
                  type="text"
                  value={withdrawPhone}
                  onChange={(e) => setWithdrawPhone(e.target.value)}
                  placeholder="M-Pesa number, 07XXXXXXXX"
                  className="w-full bg-[#171a26] border border-[#2a2d3d] rounded-[12px] text-white p-3"
                />
                {withdrawMsg && <p className="text-[#a9adbb] text-sm">{withdrawMsg}</p>}
                <button
                  type="submit"
                  className="w-full bg-[#7c3aed] rounded-[12px] py-3 font-semibold hover:bg-[#6d28d9] transition-colors"
                >
                  Withdraw to M-Pesa
                </button>
              </form>

              <h4 className="font-bold mt-5 mb-2">Transactions</h4>
              {walletTx.length === 0 ? (
                <p className="text-[#a9adbb] text-sm">
                  No transactions yet. Book an ad on one of your own videos to test earnings.
                </p>
              ) : (
                <div className="divide-y divide-[#1e2130]">
                  {walletTx.map((tx) => (
                    <div key={tx.id} className="flex items-center gap-2.5 py-2.5">
                      <div className="flex-1 min-w-0">
                        <div className="font-medium text-sm">
                          {tx.type ? TX_LABELS[tx.type] : tx.t || 'Ad fee'}
                        </div>
                        <small className="text-[#a9adbb] text-xs">
                          {tx.d} · {tx.st || 'completed'}
                        </small>
                      </div>
                      <b
                        className={`tabular-nums text-sm ${
                          tx.a > 0 ? 'text-[#4ade80]' : 'text-[#f87171]'
                        }`}
                      >
                        {tx.a > 0 ? '+' : ''}
                        {tx.a}
                      </b>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
