import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { createStore } from "../server/store.mjs";
import crypto from "node:crypto";

const store = createStore();
const server = new McpServer({
  name: "kido-desk-smm-studio",
  version: "1.0.0",
});

server.tool(
  "smm_list_posts",
  "List planned/published Instagram and Threads posts for Kido Desk",
  {
    platform: z.enum(["all", "instagram", "threads"]).default("all"),
    range: z.enum(["week", "month", "all"]).default("week"),
  },
  async ({ platform, range }) => {
    const state = store.readState();
    let posts = [...state.posts];
    if (platform !== "all") posts = posts.filter((p) => p.platform === platform);
    if (range === "week" || range === "month") {
      const start = Date.now() - 24 * 3600 * 1000;
      const end = start + (range === "week" ? 8 : 32) * 24 * 3600 * 1000;
      posts = posts.filter((p) => {
        const t = new Date(p.scheduledAt).getTime();
        return t >= start && t <= end;
      });
    }
    posts.sort((a, b) => new Date(a.scheduledAt).getTime() - new Date(b.scheduledAt).getTime());
    return {
      content: [{ type: "text", text: JSON.stringify(posts, null, 2) }],
    };
  }
);

server.tool(
  "smm_create_post",
  "Add a new planned post, Reel, or Threads text post to Kido Desk SMM Studio",
  {
    platform: z.enum(["instagram", "threads"]),
    format: z.enum(["post", "reel", "thread"]),
    title: z.string(),
    hook: z.string().default(""),
    caption: z.string(),
    designBrief: z.string().default(""),
    audience: z.enum(["parents", "kids_shops", "furniture_shops"]).default("parents"),
    rubric: z.string().default("Боли Бишкека"),
    scheduledAt: z.string().describe("ISO date-time, e.g. 2026-12-28T19:00:00+06:00"),
    imageUrl: z.string().url().optional(),
  },
  async (args) => {
    const now = new Date().toISOString();
    const media = args.imageUrl
      ? [{ id: `web-${Date.now()}`, url: args.imageUrl, mimeType: "image/jpeg", source: "web" }]
      : [];
    const post = {
      id: crypto.randomUUID(),
      platform: args.platform,
      format: args.platform === "threads" ? "thread" : args.format,
      title: args.title,
      hook: args.hook,
      caption: args.caption,
      designBrief: args.designBrief,
      audience: args.audience,
      rubric: args.rubric,
      scheduledAt: args.scheduledAt,
      reminderDaysBefore: args.format === "reel" ? 4 : 3,
      status: media.length > 0 ? "ready" : "needs_media",
      media,
      publishedUrl: null,
      publishedAt: null,
      metrics: { views: 0, likes: 0, comments: 0, saves: 0, clicks: 0, follows: 0, updatedAt: null },
      createdAt: now,
      updatedAt: now,
    };
    const state = store.readState();
    state.posts.push(post);
    store.writeState(state);
    return { content: [{ type: "text", text: JSON.stringify(post, null, 2) }] };
  }
);

server.tool(
  "smm_update_post",
  "Update a planned post/reel/thread card (title, caption, brief, schedule, status)",
  {
    id: z.string(),
    title: z.string().optional(),
    hook: z.string().optional(),
    caption: z.string().optional(),
    designBrief: z.string().optional(),
    rubric: z.string().optional(),
    scheduledAt: z.string().optional(),
    status: z.enum(["planned", "needs_media", "ready", "published", "paused_auth", "failed"]).optional(),
  },
  async ({ id, ...patch }) => {
    const state = store.readState();
    const post = state.posts.find((p) => p.id === id);
    if (!post) {
      return { content: [{ type: "text", text: JSON.stringify({ error: "Post not found" }) }] };
    }
    for (const [k, v] of Object.entries(patch)) {
      if (v !== undefined) post[k] = v;
    }
    post.updatedAt = new Date().toISOString();
    store.writeState(state);
    return { content: [{ type: "text", text: JSON.stringify(post, null, 2) }] };
  }
);

server.tool(
  "smm_delete_post",
  "Delete a post card from Kido Desk SMM Studio",
  { id: z.string() },
  async ({ id }) => {
    const state = store.readState();
    state.posts = state.posts.filter((p) => p.id !== id);
    store.writeState(state);
    return { content: [{ type: "text", text: JSON.stringify({ deleted: true, id }) }] };
  }
);

server.tool(
  "smm_get_analytics",
  "Get compact analytics summary and Senior SMM recommendations from past posts",
  {},
  async () => {
    return { content: [{ type: "text", text: JSON.stringify(store.buildAnalytics(), null, 2) }] };
  }
);

server.tool(
  "smm_get_notifications",
  "List active reminders (3-day post, 4-day Reels) and 2FA/re-login alerts",
  {},
  async () => {
    const state = store.readState();
    const active = state.notifications.filter((n) => !n.dismissed);
    return { content: [{ type: "text", text: JSON.stringify(active, null, 2) }] };
  }
);

server.tool(
  "wa_list_pending_drafts",
  "List DeepSeek WhatsApp partner reply drafts waiting for senior AI approval",
  {},
  async () => {
    const drafts = store
      .getPartners()
      .filter((p) => p.pendingDraft)
      .map((p) => ({
        partnerId: p.id,
        name: p.name,
        category: p.category,
        displayPhone: p.displayPhone,
        status: p.status,
        pendingDraft: p.pendingDraft,
        messages: (p.messages || []).slice(-10),
      }));
    return { content: [{ type: "text", text: JSON.stringify({ drafts }, null, 2) }] };
  }
);

server.tool(
  "wa_approve_draft",
  "Approve (and optionally edit) a pending DeepSeek WhatsApp draft and send it via local SMM Studio server",
  {
    partnerId: z.string(),
    text: z.string().optional(),
    status: z.enum(["new", "sent", "replied", "agreed", "declined", "invalid_number"]).optional(),
  },
  async ({ partnerId, text, status }) => {
    const port = Number(process.env.SMM_PORT || 4789);
    const res = await fetch(`http://127.0.0.1:${port}/api/partners/${encodeURIComponent(partnerId)}/approve-draft`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, status }),
    });
    const data = await res.json().catch(() => ({ ok: false, message: `HTTP ${res.status}` }));
    return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
  }
);

server.tool(
  "wa_reject_draft",
  "Reject and clear a pending DeepSeek WhatsApp draft via local SMM Studio server",
  {
    partnerId: z.string(),
  },
  async ({ partnerId }) => {
    const port = Number(process.env.SMM_PORT || 4789);
    const res = await fetch(`http://127.0.0.1:${port}/api/partners/${encodeURIComponent(partnerId)}/reject-draft`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
    });
    const data = await res.json().catch(() => ({ ok: false, message: `HTTP ${res.status}` }));
    return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
  }
);

const transport = new StdioServerTransport();
await server.connect(transport);
