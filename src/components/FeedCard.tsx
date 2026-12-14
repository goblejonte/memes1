import { useState } from 'react';
import {
  BarChart2,
  Bookmark,
  Check,
  Clock,
  Forward,
  Heart,
  MessageCircle,
  Pause,
  Play,
  Plus,
  UserPlus,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { buildDefaultChats, CATS, fmt, mmss, resolveCreator } from '../data/memes';
import { playInteractionSound, triggerHapticFeedback } from '../lib/feedback';
import { AppState, VideoItem } from '../types';
import { AvatarDisplay } from './AvatarDisplay';
import { ChatThread } from './ChatThread';
import { MemeCanvas } from './MemeCanvas';

interface FeedCardProps {
  video: VideoItem;
  state: AppState;
  onPlay: (videoId: number) => void;
  onProfile: (creatorKey: string) => void;
  onFollow: (creatorKey: string) => void;
  onLike: (videoId: number) => void;
  onBookmark: (videoId: number) => void;
  onShare: (videoId: number) => void;
  onAdInfo: (videoId: number) => void;
  onAddReply: (videoId: number, parentId: string | null, text: string) => void;
  onToggleChatLike: (messageId: string) => void;
}

export function FeedCard({
  video,
  state,
  onPlay,
  onProfile,
  onFollow,
  onLike,
  onBookmark,
  onShare,
  onAdInfo,
  onAddReply,
  onToggleChatLike,
}: FeedCardProps) {
  const [inlinePlaying, setInlinePlaying] = useState(true);
  const [muted, setMuted] = useState(true);
  const [inlineProgress, setInlineProgress] = useState(0);
  const [chatOpen, setChatOpen] = useState(false);
  const [likePulseKey, setLikePulseKey] = useState(0);
  const [sharePulseKey, setSharePulseKey] = useState(0);
  const [savePulseKey, setSavePulseKey] = useState(0);

  const creator = resolveCreator(video.u, state);
  const isFollowing = state.f.includes(creator.key);
  const followerCount = creator.baseFollowers + (isFollowing ? 1 : 0);
  const isLiked = state.l.includes(video.id);
  const isSaved = state.saved.includes(video.id);
  const likeCount = video.likes + (isLiked ? 1 : 0);
  const categoryName = (CATS[video.c] && CATS[video.c].name) || 'TRENDING MEMES';
  const chatCount = (state.chats[video.id] || buildDefaultChats(video)).length;

  return (
    <article className="mb-1">
      <div className="font-bold text-[17px] mt-[14px] mb-[8px] uppercase tracking-tight">
        {categoryName}
      </div>

      <div
        role="button"
        tabIndex={0}
        onClick={() => onPlay(video.id)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onPlay(video.id);
          }
        }}
        className="relative rounded-[16px] overflow-hidden aspect-[16/7] cursor-pointer bg-[#222]"
      >
        <MemeCanvas
          video={video}
          autoPlay={inlinePlaying}
          muted={muted}
          onProgress={setInlineProgress}
        />

        <span className="absolute left-2 top-2 bg-black/65 rounded-[14px] px-[9px] py-[3px] text-[13px] font-semibold flex items-center gap-1.5 tabular-nums">
          <Clock className="w-3.5 h-3.5" />
          {mmss(video.dur)}
        </span>

        <span
          aria-hidden="true"
          className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-[46px] h-[46px] rounded-full bg-black/50 flex items-center justify-center opacity-85 hover:opacity-100 transition-opacity"
        >
          <span className="ml-1 border-l-[16px] border-l-white border-y-[10px] border-y-transparent" />
        </span>

        <button
          type="button"
          title={inlinePlaying ? 'Pause preview' : 'Play preview'}
          aria-label={inlinePlaying ? 'Pause preview' : 'Play preview'}
          onClick={(e) => {
            e.stopPropagation();
            setInlinePlaying((p) => !p);
          }}
          className="absolute left-2 bottom-2 w-[30px] h-[30px] rounded-full bg-black/65 flex items-center justify-center text-white hover:bg-black/85 transition-colors"
        >
          {inlinePlaying ? (
            <Pause className="w-3.5 h-3.5 fill-white" />
          ) : (
            <Play className="w-3.5 h-3.5 fill-white ml-0.5" />
          )}
        </button>

        <button
          type="button"
          title={muted ? 'Unmute video' : 'Mute video'}
          aria-label={muted ? 'Unmute video' : 'Mute video'}
          aria-pressed={!muted}
          onClick={(e) => {
            e.stopPropagation();
            setMuted((m) => !m);
          }}
          className="absolute right-2 bottom-2 w-[34px] h-[34px] rounded-full bg-black/70 backdrop-blur-sm border border-white/15 flex items-center justify-center text-white hover:bg-black/90 transition-colors"
        >
          {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
        </button>

        <button
          type="button"
          title="Advertise on this video"
          aria-label="Advertise on this video"
          onClick={(e) => {
            e.stopPropagation();
            onAdInfo(video.id);
          }}
          className="absolute right-2 top-2 w-[30px] h-[30px] rounded-full bg-black/65 flex items-center justify-center text-white hover:bg-black/85 transition-colors"
        >
          <Plus className="w-4 h-4 stroke-[2.5]" />
        </button>

        <div className="absolute inset-x-0 bottom-0 h-[3px] bg-white/15 pointer-events-none">
          <div
            className="h-full bg-[#7c3aed] transition-[width] duration-75"
            style={{ width: `${inlineProgress}%` }}
          />
        </div>
      </div>

      <div className="flex items-center gap-[10px] mt-[8px]">
        <button
          type="button"
          onClick={() => onProfile(creator.key)}
          className="relative w-[46px] h-[46px] rounded-full border-2 border-[#7c3aed] flex items-center justify-center text-[25px] bg-[#2a2d3d] shrink-0 cursor-pointer"
          aria-label={`View ${creator.name} profile`}
        >
          <div className="w-full h-full rounded-full overflow-hidden flex items-center justify-center">
            <AvatarDisplay avatar={creator.avatar} alt={creator.name} />
          </div>
          <span className="absolute -bottom-0.5 -right-0.5 w-4 h-4 rounded-full bg-[#3b82f6] flex items-center justify-center border border-[#0b0d14]">
            <Check className="w-2.5 h-2.5 text-white stroke-[3]" />
          </span>
        </button>

        <button
          type="button"
          onClick={() => onProfile(creator.key)}
          className="flex-1 min-w-0 text-left cursor-pointer"
        >
          <div className="flex items-center gap-1.5 font-bold text-[15px] leading-tight truncate">
            <span className="truncate">{creator.name}</span>
            <span className="inline-flex items-center justify-center w-4 h-4 rounded-full bg-[#3b82f6] shrink-0">
              <Check className="w-2.5 h-2.5 text-white stroke-[3]" />
            </span>
          </div>
          <div className="text-[13px] text-[#a9adbb] tabular-nums">
            {fmt(followerCount)} Followers
          </div>
        </button>

        {!creator.isMe && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onFollow(creator.key);
            }}
            className={`rounded-[12px] px-4 py-2.5 font-semibold whitespace-nowrap shrink-0 flex items-center gap-1.5 text-[15px] transition-colors ${
              isFollowing ? 'bg-[#2a2d3d] text-white' : 'bg-[#7c3aed] text-white hover:bg-[#6d28d9]'
            }`}
          >
            {!isFollowing && <UserPlus className="w-4 h-4" />}
            <span>{isFollowing ? 'Following' : 'Follow'}</span>
          </button>
        )}
      </div>

      <div className="font-semibold text-[18px] my-[8px] leading-snug">{video.t}</div>

      <div className="flex items-center gap-[22px] text-[#dddddd] pb-[12px] border-b border-[#1e2130] text-[15px] tabular-nums">
        <span className="flex items-center gap-[7px]">
          <BarChart2 className="w-5 h-5" />
          {fmt(video.views)}
        </span>

        <button
          type="button"
          onClick={() => {
            playInteractionSound(isLiked ? 'unlike' : 'like');
            triggerHapticFeedback(isLiked ? 10 : [12, 24, 16]);
            setLikePulseKey((k) => k + 1);
            onLike(video.id);
          }}
          className="relative flex items-center gap-[7px] hover:opacity-90 active:scale-90 transition-transform"
        >
          {likePulseKey > 0 && (
            <span
              key={`feed-ring-like-${likePulseKey}`}
              aria-hidden="true"
              className="haptic-ring pointer-events-none absolute -left-1 w-7 h-7 rounded-full border-2 border-[#ef4444]"
            />
          )}
          <Heart
            key={`feed-icon-like-${likePulseKey}`}
            className={`w-5 h-5 ${likePulseKey > 0 ? 'haptic-pop' : ''} ${
              isLiked ? 'fill-[#ef4444] text-[#ef4444]' : 'text-white'
            }`}
          />
          <span>{fmt(likeCount)}</span>
        </button>

        <button
          type="button"
          onClick={() => setChatOpen((o) => !o)}
          aria-expanded={chatOpen}
          className={`flex items-center gap-[7px] hover:opacity-90 transition-opacity ${
            chatOpen ? 'text-[#a78bfa]' : ''
          }`}
        >
          <MessageCircle className="w-5 h-5" />
          <span>{fmt(chatCount)}</span>
        </button>

        <button
          type="button"
          onClick={() => {
            playInteractionSound('share');
            triggerHapticFeedback(14);
            setSharePulseKey((k) => k + 1);
            onShare(video.id);
          }}
          className="relative flex items-center gap-[7px] hover:opacity-90 active:scale-90 transition-transform"
        >
          {sharePulseKey > 0 && (
            <span
              key={`feed-ring-share-${sharePulseKey}`}
              aria-hidden="true"
              className="haptic-ring pointer-events-none absolute -left-1 w-7 h-7 rounded-full border-2 border-[#a78bfa]"
            />
          )}
          <Forward
            key={`feed-icon-share-${sharePulseKey}`}
            className={`w-5 h-5 ${sharePulseKey > 0 ? 'haptic-pop text-[#a78bfa]' : ''}`}
          />
          <span>{fmt(video.shares)}</span>
        </button>

        <button
          type="button"
          onClick={() => {
            playInteractionSound(isSaved ? 'unsave' : 'save');
            triggerHapticFeedback(isSaved ? 10 : 16);
            setSavePulseKey((k) => k + 1);
            onBookmark(video.id);
          }}
          aria-pressed={isSaved}
          aria-label={isSaved ? 'Remove video from saved' : 'Save video to collection'}
          title={isSaved ? 'Saved' : 'Save video'}
          className="ml-auto relative flex items-center gap-1.5 hover:opacity-90 active:scale-90 transition-transform"
        >
          {savePulseKey > 0 && (
            <span
              key={`feed-ring-save-${savePulseKey}`}
              aria-hidden="true"
              className="haptic-ring pointer-events-none absolute -left-1 w-7 h-7 rounded-full border-2 border-[#facc15]"
            />
          )}
          <Bookmark
            key={`feed-icon-save-${savePulseKey}`}
            className={`w-5 h-5 ${savePulseKey > 0 ? 'haptic-pop' : ''} ${
              isSaved ? 'fill-[#facc15] text-[#facc15]' : 'text-white'
            }`}
          />
        </button>
      </div>

      {chatOpen && (
        <ChatThread
          video={video}
          state={state}
          onAddReply={onAddReply}
          onToggleChatLike={onToggleChatLike}
          onProfile={onProfile}
        />
      )}
    </article>
  );
}
