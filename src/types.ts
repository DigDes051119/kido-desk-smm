export type Platform = "instagram" | "threads";
export type PostFormat = "post" | "reel" | "thread";
export type Audience = "parents" | "kids_shops" | "furniture_shops";
export type PostStatus =
  | "planned"
  | "needs_media"
  | "ready"
  | "published"
  | "paused_auth"
  | "failed";

export interface MediaItem {
  id: string;
  filename?: string;
  url: string;
  mimeType: string;
  source: "upload" | "web";
}

export interface PostMetrics {
  views: number;
  likes: number;
  comments: number;
  saves: number;
  clicks: number;
  follows: number;
  updatedAt: string | null;
}

export interface PostCard {
  id: string;
  platform: Platform;
  format: PostFormat;
  title: string;
  hook: string;
  caption: string;
  topic?: string;
  threadReply?: string;
  designBrief: string;
  audience: Audience;
  rubric: string;
  scheduledAt: string;
  reminderDaysBefore: 3 | 4;
  status: PostStatus;
  media: MediaItem[];
  publishedUrl: string | null;
  publishedAt: string | null;
  metrics: PostMetrics;
  createdAt: string;
  updatedAt: string;
}

export interface StudioNotification {
  id: string;
  type: "reminder_post" | "reminder_reel" | "auth_required" | "reply_approval" | "partner_reply";
  title: string;
  body: string;
  postId: string | null;
  platform: Platform | null;
  priority: "normal" | "high";
  dismissed: boolean;
  createdAt: string;
}

export interface ThreadsAccountStats {
  username: string;
  followers: number;
  postsAnalyzed: number;
  totalViews: number;
  totalLikes: number;
  totalComments: number;
  avgViews: number;
  topPostTitle: string;
  topPostViews: number;
  topPostUrl: string | null;
  syncedAt: string;
}

export interface AnalyticsSummary {
  totalPosts: number;
  byPlatform: Record<
    Platform,
    {
      total: number;
      published: number;
      ready: number;
      needsMedia: number;
      views: number;
      likes: number;
      comments: number;
      saves: number;
      clicks: number;
      follows: number;
    }
  >;
  rubrics: Array<{ rubric: string; posts: number; views: number; clicks: number; follows: number }>;
  audiences: Array<{ audience: string; posts: number; views: number; clicks: number }>;
  topPosts: PostCard[];
  recommendations: string[];
  accountStats?: ThreadsAccountStats | null;
  lastStatsSync: string | null;
}

export interface RepliedComment {
  id: string;
  postUrl: string;
  parentPostUrl?: string;
  author: string;
  commentText: string;
  replyText: string;
  repliedAt: string;
}

export interface PendingReply {
  id: string;
  postUrl: string;
  parentPostUrl: string;
  parentPostText?: string;
  author: string;
  commentText: string;
  suggestedReply: string;
  status: "pending" | "approved" | "rejected" | "failed";
  error?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PlaywrightStatus {
  busy: boolean;
  browserOpen?: {
    instagram: boolean;
    threads: boolean;
  };
  settings: {
    autoPublish: boolean;
    autoReply?: boolean;
    requireReplyApproval?: boolean;
    whatsappAutoReply?: boolean;
    replyIntervalMinutes?: number;
    maxRepliesPerHour?: number;
    maxRepliesPerPost?: number;
    deepseekModel?: string;
    hasDeepseekKey?: boolean;
    deepseekKeyMasked?: string;
    lastStatsSync: string | null;
    lastCommentCheck?: string | null;
  };
  playwrightState: {
    instagram: { status: string; lastCheckedAt: string | null; message: string };
    threads: {
      status: string;
      lastCheckedAt: string | null;
      message: string;
      accountStats?: ThreadsAccountStats | null;
    };
    logs: Array<{ id: string; level: string; message: string; at: string }>;
  };
  repliedComments?: RepliedComment[];
  pendingReplies?: PendingReply[];
}

export type KidoUserPlan = "free" | "pro" | "max";

export interface KidoAdminBucket {
  name: string;
  count: number;
}

export interface KidoTrafficStats {
  visitorsToday: number;
  visitors7d: number;
  visitors30d: number;
  pageviews30d: number;
  devices: KidoAdminBucket[];
  os: KidoAdminBucket[];
  browsers: KidoAdminBucket[];
  topPages: KidoAdminBucket[];
  referrers: KidoAdminBucket[];
  dailyVisits: Array<{ label: string; visitors: number; views: number }>;
}

export interface KidoAdminAnalytics {
  traffic?: KidoTrafficStats;
  totalUsers: number;
  freeUsers: number;
  proUsers: number;
  maxUsers: number;
  totalListings: number;
  activeListings: number;
  draftListings: number;
  archivedListings: number;
  adsCount: number;
  servicesCount: number;
  totalViews: number;
  citiesBreakdown: KidoAdminBucket[];
  categoriesBreakdown: KidoAdminBucket[];
  dailyActivity: Array<{ label: string; users: number; listings: number }>;
}

export interface KidoAdminUser {
  id: string;
  email: string;
  full_name: string | null;
  avatar_url: string | null;
  phone: string | null;
  city: string | null;
  plan: KidoUserPlan;
  ads_created_count?: number;
  services_created_count?: number;
  is_banned?: boolean;
  ban_reason?: string | null;
  banned_at?: string | null;
  created_at: string;
}

export interface KidoAdminOverviewResponse {
  analytics: KidoAdminAnalytics | null;
  users: KidoAdminUser[];
}

export interface KidoFunnelLog {
  id: number;
  channel: string;
  event_type: string;
  status: string;
  detail: string | null;
  created_at: string;
}

export interface KidoFunnelOverview {
  totalSubscribers: number;
  activeSubscribers: number;
  parentCount: number;
  businessCount: number;
  emailCount: number;
  telegramCount: number;
  dormantCount: number;
  unsubscribedCount: number;
  welcomeSentCount: number;
  pushActiveCount: number;
  pushStandaloneCount: number;
  pushParentCount: number;
  pushBusinessCount: number;
  recentLogs: KidoFunnelLog[];
}

export interface KidoFunnelChannels {
  pushConfigured: boolean;
  emailConfigured: boolean;
  telegramConfigured: boolean;
  telegramBotUsername: string | null;
}

export interface KidoAdminFunnelResponse {
  funnel: KidoFunnelOverview | null;
  channels: KidoFunnelChannels | null;
}

export interface KidoFunnelRunPayload {
  mode: "triggers" | "digest" | "push_broadcast";
  title?: string;
  body?: string;
  url?: string;
  segment?: "all" | "parent" | "business";
}

export type PartnerStatus =
  | "new"
  | "sent"
  | "replied"
  | "agreed"
  | "declined"
  | "invalid_number";

export interface PartnerMessage {
  id: string;
  direction: "out" | "in";
  text: string;
  at: string;
  by?: "akimkhan" | "ai" | "partner";
}

export interface PartnerPendingDraft {
  id: string;
  text: string;
  suggestedStatus?: "agreed" | "declined" | null;
  status?: "pending" | "approved" | "rejected";
  model?: string;
  createdAt: string;
  updatedAt?: string;
}

export interface PartnerManualSend {
  id: string;
  text: string;
  createdAt: string;
}

export interface PartnerStore {
  id: string;
  name: string;
  category: string;
  phone: string;
  displayPhone: string;
  websiteOrIg: string;
  status: PartnerStatus;
  initialPitch: string;
  pendingDraft?: PartnerPendingDraft | null;
  pendingManualSend?: PartnerManualSend | null;
  messages: PartnerMessage[];
  notes: string;
  lastContactedAt: string | null;
  lastIncomingAt: string | null;
  updatedAt: string;
}

export interface PartnersStateResponse {
  partners: PartnerStore[];
  whatsapp: {
    status: string;
    lastCheckedAt: string | null;
    message: string;
    qrDataUrl?: string | null;
    connectedPhone?: string | null;
    connectedName?: string | null;
  };
  browserOpen: boolean;
  busy: boolean;
  batchRunning: boolean;
  whatsappAutoReply: boolean;
}

export interface KidoFunnelRunResponse {
  mode?: string;
  targeted?: number;
  sent?: number;
  failed?: number;
  deactivated?: number;
  emailSent?: number;
  telegramSent?: number;
  pushSent?: number;
  dormantMarked?: number;
  error?: string;
}
