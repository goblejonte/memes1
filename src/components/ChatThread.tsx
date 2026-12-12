import { useState } from 'react';
import { Check, CornerDownRight, Heart, MessageCircle } from 'lucide-react';
import { buildDefaultChats, fmt, resolveCreator } from '../data/memes';
import { AppState, ChatMessage, VideoItem } from '../types';
import { AvatarDisplay } from './AvatarDisplay';

const CHAT_EMOJIS = ['😂', '🤣', '🔥', '💀', '😭'];

interface ChatThreadProps {
  video: VideoItem;
  state: AppState;
  onAddReply: (videoId: number, parentId: string | null, text: string) => void;
  onToggleChatLike: (messageId: string) => void;
  onProfile?: (creatorKey: string) => void;
}

interface ChatNodeProps {
  msg: ChatMessage;
  allMessages: ChatMessage[];
  creatorName: string;
  state: AppState;
  depth: number;
  replyTargetId: string | null;
  onSetReplyTarget: (id: string | null) => void;
  onSubmitNested: (parentId: string, text: string) => void;
  onToggleChatLike: (messageId: string) => void;
}

function ChatNode({
  msg,
  allMessages,
  creatorName,
  state,
  depth,
  replyTargetId,
  onSetReplyTarget,
  onSubmitNested,
  onToggleChatLike,
}: ChatNodeProps) {
  const [replyText, setReplyText] = useState('');
  const [collapsed, setCollapsed] = useState(false);

  const children = allMessages.filter((m) => m.parentId === msg.id);
  const hasChildren = children.length > 0;
  const isReplyingHere = replyTargetId === msg.id;
  const isLiked = state.chatLikes.includes(msg.id);
  const likeCount = msg.likes + (isLiked ? 1 : 0);
  const isCreator = msg.author === creatorName;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = replyText.trim();
    if (!clean) return;
    onSubmitNested(msg.id, clean);
    setReplyText('');
    onSetReplyTarget(null);
    setCollapsed(false);
  };

  return (
    <div className="relative">
      <div className="flex gap-2.5 pt-2.5">
        {/* Left Avatar + X/Twitter vertical thread connector line */}
        <div className="flex flex-col items-center shrink-0 w-8">
          <div
            className={`w-8 h-8 rounded-full flex items-center justify-center text-base bg-[#2a2d3d] border overflow-hidden ${
              isCreator ? 'border-[#7c3aed]' : 'border-[#2a2d3d]'
            }`}
          >
            <AvatarDisplay
              avatar={state.me && msg.author === state.me ? state.avatar || msg.avatar : msg.avatar}
              alt={msg.author}
            />
          </div>
          {(hasChildren && !collapsed) || isReplyingHere ? (
            <div className="w-[2px] flex-1 bg-[#2a2d3d] mt-1.5 min-h-[12px] rounded-full" />
          ) : null}
        </div>

        {/* Right Message Body */}
        <div className="flex-1 min-w-0 pb-1.5">
          <div className="flex items-center gap-1.5 flex-wrap text-[13px] leading-tight">
            <b className="text-white truncate max-w-[140px]">{msg.author}</b>
            {msg.verified && (
              <span className="inline-flex items-center justify-center w-3.5 h-3.5 rounded-full bg-[#3b82f6] shrink-0">
                <Check className="w-2 h-2 text-white stroke-[3]" />
              </span>
            )}
            <span className="text-[#a9adbb] text-xs">@{msg.author.toLowerCase()}</span>
            <span className="text-[#a9adbb] text-xs">· {msg.createdAt}</span>
            {isCreator && (
              <span className="text-[11px] text-[#a78bfa] font-semibold">· Creator</span>
            )}
          </div>

          <p className="text-[14px] text-white/95 mt-1 leading-snug break-words">
            {msg.text}
          </p>

          {/* X/Twitter Message Actions */}
          <div className="flex items-center gap-5 mt-1.5 text-xs text-[#a9adbb]">
            <button
              type="button"
              onClick={() => onSetReplyTarget(isReplyingHere ? null : msg.id)}
              className={`flex items-center gap-1 hover:text-white transition-colors ${
                isReplyingHere ? 'text-[#a78bfa]' : ''
              }`}
            >
              <MessageCircle className="w-3.5 h-3.5" />
              <span>Reply{children.length > 0 ? ` (${children.length})` : ''}</span>
            </button>

            <button
              type="button"
              onClick={() => onToggleChatLike(msg.id)}
              className="flex items-center gap-1 hover:text-white transition-colors tabular-nums"
            >
              <Heart
                className={`w-3.5 h-3.5 ${
                  isLiked ? 'fill-[#ef4444] text-[#ef4444]' : ''
                }`}
              />
              <span>{fmt(likeCount)}</span>
            </button>

            {hasChildren && (
              <button
                type="button"
                onClick={() => setCollapsed((c) => !c)}
                className="text-[#a78bfa] hover:underline ml-auto"
              >
                {collapsed ? `Show ${children.length} ${children.length === 1 ? 'reply' : 'replies'}` : 'Hide thread'}
              </button>
            )}
          </div>

          {/* Inline Nested Reply Composer */}
          {isReplyingHere && (
            <form onSubmit={handleSubmit} className="mt-2.5 bg-[#0b0d14] border border-[#2a2d3d] rounded-[12px] p-2">
              <div className="text-[11px] text-[#a9adbb] mb-1.5 flex items-center gap-1">
                <CornerDownRight className="w-3 h-3 text-[#7c3aed]" />
                <span>Replying to @{msg.author.toLowerCase()}</span>
              </div>
              <div className="flex gap-1.5">
                <input
                  autoFocus
                  value={replyText}
                  onChange={(e) => setReplyText(e.target.value)}
                  placeholder="Write a nested reply 😂"
                  maxLength={140}
                  className="flex-1 bg-[#171a26] border border-[#2a2d3d] rounded-[10px] text-white px-2.5 py-1.5 text-sm min-w-0"
                />
                <button
                  type="submit"
                  className="bg-[#7c3aed] text-white rounded-[10px] px-3 py-1.5 text-xs font-semibold shrink-0 hover:bg-[#6d28d9]"
                >
                  Reply
                </button>
              </div>
              <div className="flex items-center gap-1 mt-1.5">
                {CHAT_EMOJIS.map((em) => (
                  <button
                    key={em}
                    type="button"
                    onClick={() => setReplyText((p) => p + em)}
                    className="text-sm px-1.5 py-0.5 rounded bg-[#171a26] hover:bg-[#2a2d3d]"
                  >
                    {em}
                  </button>
                ))}
              </div>
            </form>
          )}
        </div>
      </div>

      {/* Recursive Nested Child Replies */}
      {hasChildren && !collapsed && (
        <div className={depth < 3 ? 'pl-4 border-l-0' : 'pl-2'}>
          {children.map((child) => (
            <ChatNode
              key={child.id}
              msg={child}
              allMessages={allMessages}
              creatorName={creatorName}
              state={state}
              depth={depth + 1}
              replyTargetId={replyTargetId}
              onSetReplyTarget={onSetReplyTarget}
              onSubmitNested={onSubmitNested}
              onToggleChatLike={onToggleChatLike}
            />
          ))}
        </div>
      )}
    </div>
  );
}

export function ChatThread({
  video,
  state,
  onAddReply,
  onToggleChatLike,
}: ChatThreadProps) {
  const [rootText, setRootText] = useState('');
  const [replyTargetId, setReplyTargetId] = useState<string | null>(null);
  const [sortBy, setSortBy] = useState<'top' | 'latest'>('top');

  const creator = resolveCreator(video.u, state);
  const messages = state.chats[video.id] || buildDefaultChats(video);

  const rootMessages = messages
    .filter((m) => m.parentId === null)
    .slice()
    .sort((a, b) => (sortBy === 'top' ? b.likes - a.likes : 0));

  const handleRootSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = rootText.trim();
    if (!clean) return;
    onAddReply(video.id, null, clean);
    setRootText('');
  };

  return (
    <div className="mt-2 bg-[#171a26] border border-[#2a2d3d] rounded-[14px] p-3">
      {/* Header & X/Twitter Sort Tabs */}
      <div className="flex items-center justify-between pb-2 border-b border-[#2a2d3d]">
        <span className="text-xs font-bold uppercase tracking-wide text-[#a9adbb]">
          Replies · {messages.length}
        </span>
        <div className="flex items-center gap-1 text-xs">
          <button
            type="button"
            onClick={() => setSortBy('top')}
            className={`px-2.5 py-1 rounded-[8px] font-semibold transition-colors ${
              sortBy === 'top' ? 'bg-[#7c3aed] text-white' : 'text-[#a9adbb] hover:text-white'
            }`}
          >
            Top
          </button>
          <button
            type="button"
            onClick={() => setSortBy('latest')}
            className={`px-2.5 py-1 rounded-[8px] font-semibold transition-colors ${
              sortBy === 'latest' ? 'bg-[#7c3aed] text-white' : 'text-[#a9adbb] hover:text-white'
            }`}
          >
            Latest
          </button>
        </div>
      </div>

      {/* Root Reply Composer (open to anyone) */}
      <form onSubmit={handleRootSubmit} className="mt-2.5 pb-2 border-b border-[#2a2d3d]">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-full border border-[#7c3aed] bg-[#2a2d3d] flex items-center justify-center text-base shrink-0 overflow-hidden">
            <AvatarDisplay avatar={state.me ? state.avatar || '🙂' : '😎'} alt={state.me || 'Guest'} />
          </div>
          <input
            value={rootText}
            onChange={(e) => setRootText(e.target.value)}
            placeholder={`Reply as @${(state.me || 'Guest').toLowerCase()} 😂`}
            maxLength={140}
            className="flex-1 bg-[#0b0d14] border border-[#2a2d3d] rounded-[10px] text-white px-3 py-2 text-sm min-w-0"
          />
          <button
            type="submit"
            className="bg-[#7c3aed] text-white rounded-[10px] px-3.5 py-2 text-xs font-semibold shrink-0 hover:bg-[#6d28d9]"
          >
            Reply
          </button>
        </div>
        <div className="flex items-center gap-1.5 mt-1.5 pl-10">
          {CHAT_EMOJIS.map((em) => (
            <button
              key={em}
              type="button"
              onClick={() => setRootText((p) => p + em)}
              className="text-sm px-2 py-0.5 rounded bg-[#0b0d14] border border-[#2a2d3d] hover:border-[#7c3aed]"
            >
              {em}
            </button>
          ))}
        </div>
      </form>

      {/* Nested Thread Tree */}
      <div className="divide-y divide-[#232738]">
        {rootMessages.map((msg) => (
          <ChatNode
            key={msg.id}
            msg={msg}
            allMessages={messages}
            creatorName={creator.name}
            state={state}
            depth={0}
            replyTargetId={replyTargetId}
            onSetReplyTarget={setReplyTargetId}
            onSubmitNested={(parentId, text) => onAddReply(video.id, parentId, text)}
            onToggleChatLike={onToggleChatLike}
          />
        ))}
      </div>
    </div>
  );
}
