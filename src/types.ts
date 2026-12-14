export interface CategoryDef {
  name: string;
  emoji: string;
  gradient: [string, string];
  overlayText: string;
  titles: string[];
}

export interface CreatorDef {
  name: string;
  emoji: string;
  followers: number;
  bio: string;
}

export interface CreatorInfo {
  key: string;
  name: string;
  avatar: string;
  baseFollowers: number;
  bio: string;
  isMe: boolean;
}

export interface PublicUserProfile {
  username: string;
  avatar: string;
  bio: string;
}

export interface VideoItem {
  id: number;
  u: number | string;
  uname?: string;
  t: string;
  c: number;
  dur: number;
  views: number;
  likes: number;
  shares: number;
  text: string;
  aspectRatio?: '16:9' | '9:16';
  file?: boolean;
  url?: string;
  thumb?: string;
  description?: string;
}

export interface AdItem {
  orderId?: string;
  n: string;
  tag: string;
  e: string;
  img?: string;
  dur: number;
  skip: number;
  owner?: string;
  left?: number;
  imp: number;
}

export interface AdOrder {
  id: string;
  adv: string;
  text: string;
  img: string;
  amt: number;
  phone: string;
  owner: string;
  vt: string;
  st: 'awaiting_payment' | 'pending_review' | 'collected_100' | 'paid' | 'rejected';
  left: number;
  co?: string;
  receipt?: string;
}

export interface WalletTx {
  id: string;
  k: string;
  type:
    | 'ad_earning'
    | 'commission'
    | 'admin_collect'
    | 'admin_deduct'
    | 'withdrawal'
    | 'reversal';
  a: number;
  ref: string;
  st: 'completed' | 'processing' | 'failed';
  d: string;
  t?: string;
}

export interface ChatMessage {
  id: string;
  videoId: number;
  parentId: string | null;
  author: string;
  avatar: string;
  verified?: boolean;
  text: string;
  createdAt: string;
  likes: number;
}

export interface AppNotification {
  id: string;
  actor: string;
  avatar: string;
  text: string;
  videoId?: number;
  read: boolean;
  time: string;
}

export interface AppState {
  me: string | null;
  avatar?: string;
  bio: string;
  users?: Record<string, PublicUserProfile>;
  f: string[]; // followed creator keys
  l: number[]; // liked video ids
  saved: number[]; // bookmarked/saved video ids
  vw: number[]; // viewed video ids
  n: number[]; // legacy read notification indices
  notifications: AppNotification[];
  chats: Record<number, ChatMessage[]>;
  chatLikes: string[];
  ad: {
    imp: number;
    done: number;
    skip: number;
  };
  ads: AdItem[];
  orders: AdOrder[];
  w: Record<string, number>;
  tx: WalletTx[];
  log: string[];
}

export type ModalState =
  | { type: 'none' }
  | { type: 'play'; videoId: number }
  | { type: 'profile'; creatorKey: string; initialTab?: 'videos' | 'likes' | 'saved' | 'about' | 'wallet' }
  | { type: 'share'; videoId: number }
  | { type: 'search' }
  | { type: 'notif' }
  | { type: 'menu' }
  | { type: 'auth' }
  | { type: 'upload' }
  | { type: 'settings' }
  | { type: 'adform'; videoId: number }
  | { type: 'payscreen'; orderId: string; error?: string }
  | { type: 'stk'; orderId: string }
  | { type: 'paid'; orderId: string; receipt: string }
  | { type: 'till_submitted' }
  | { type: 'admin_pin' }
  | { type: 'admin' };
