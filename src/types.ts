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
  type: "reminder_post" | "reminder_reel" | "auth_required";
  title: string;
  body: string;
  postId: string | null;
  platform: Platform | null;
  priority: "normal" | "high";
  dismissed: boolean;
  createdAt: string;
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

export interface PlaywrightStatus {
  busy: boolean;
  browserOpen?: {
    instagram: boolean;
    threads: boolean;
  };
  settings: {
    autoPublish: boolean;
    autoReply?: boolean;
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
    threads: { status: string; lastCheckedAt: string | null; message: string };
    logs: Array<{ id: string; level: string; message: string; at: string }>;
  };
  repliedComments?: RepliedComment[];
}
