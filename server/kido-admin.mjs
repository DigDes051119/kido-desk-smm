import { createClient } from "@supabase/supabase-js";

const DEFAULT_SITE_URL = "https://kido-desk.com.kg";
const DEFAULT_ADMIN_USERNAME = "digdes_051119";
const DEFAULT_ADMIN_PASSWORD = "051119_Dk_051119_Dk";
const DEFAULT_KIDO_SUPABASE_URL = "https://jviuszguhthelxwvkzkd.supabase.co";
const DEFAULT_KIDO_SUPABASE_ANON_KEY =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imp2aXVzemd1aHRoZWx4d3ZremtkIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY3NTIxOTEsImV4cCI6MjExMjMyODE5MX0.ww6eGSgYxuYhxh0Z385lfC-3eI6STMcVSXaWMumvJmY";
const DEFAULT_ADMIN_DB_SECRET = "kido_adm_051119_Dk_sec";

const BISHKEK_OFFSET_MS = 6 * 60 * 60 * 1000;
const VALID_PLANS = new Set(["free", "pro", "max"]);

function toBishkekDateKey(date) {
  const ms = typeof date === "string" ? Date.parse(date) : date.getTime();
  return new Date(ms + BISHKEK_OFFSET_MS).toISOString().slice(0, 10);
}

function formatDayLabel(dateKey) {
  const [, month, day] = dateKey.split("-");
  return `${day}.${month}`;
}

export function buildKidoOverviewFromRows(usersRaw, visitsRaw, listingsRaw, totalViews = 0) {
  const users = Array.isArray(usersRaw) ? usersRaw : [];
  const visits = Array.isArray(visitsRaw) ? visitsRaw : [];
  const listings = Array.isArray(listingsRaw) ? listingsRaw : [];

  const cityCounts = new Map();
  for (const u of users) {
    const c = u.city?.trim() || "Не указан";
    cityCounts.set(c, (cityCounts.get(c) ?? 0) + 1);
  }
  for (const l of listings) {
    if (l.location?.trim()) {
      const c = l.location.trim();
      cityCounts.set(c, (cityCounts.get(c) ?? 0) + 1);
    }
  }
  const citiesBreakdown = Array.from(cityCounts.entries())
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 6);

  const catCounts = new Map();
  for (const l of listings) {
    const catName = Array.isArray(l.category) ? l.category[0]?.name : l.category?.name;
    const label = catName || "Другое";
    catCounts.set(label, (catCounts.get(label) ?? 0) + 1);
  }
  const categoriesBreakdown = Array.from(catCounts.entries())
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 6);

  const dailyActivity = [];
  for (let i = 6; i >= 0; i--) {
    const key = toBishkekDateKey(new Date(Date.now() - i * 24 * 60 * 60 * 1000));
    dailyActivity.push({
      label: formatDayLabel(key),
      users: users.filter((u) => toBishkekDateKey(u.created_at) === key).length,
      listings: listings.filter((l) => toBishkekDateKey(l.created_at) === key).length,
    });
  }

  const countBy = (key, unique = true) => {
    const map = new Map();
    for (const v of visits) {
      const k = v[key] || (key === "referrer" ? "Прямой заход" : "—");
      if (unique) {
        const s = map.get(k) ?? new Set();
        s.add(v.visitor_id);
        map.set(k, s);
      } else {
        map.set(k, (map.get(k) ?? 0) + 1);
      }
    }
    return Array.from(map.entries())
      .map(([name, val]) => ({ name, count: typeof val === "number" ? val : val.size }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 6);
  };

  const todayKey = toBishkekDateKey(new Date());
  const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
  const uniq = (arr) => new Set(arr.map((v) => v.visitor_id)).size;

  const dailyVisits = [];
  for (let i = 6; i >= 0; i--) {
    const key = toBishkekDateKey(new Date(Date.now() - i * 24 * 60 * 60 * 1000));
    const dayVisits = visits.filter((v) => toBishkekDateKey(v.created_at) === key);
    dailyVisits.push({
      label: formatDayLabel(key),
      visitors: uniq(dayVisits),
      views: dayVisits.length,
    });
  }

  const traffic = {
    visitorsToday: uniq(visits.filter((v) => toBishkekDateKey(v.created_at) === todayKey)),
    visitors7d: uniq(visits.filter((v) => new Date(v.created_at).getTime() >= weekAgo)),
    visitors30d: uniq(visits),
    pageviews30d: visits.length,
    devices: countBy("device"),
    os: countBy("os"),
    browsers: countBy("browser"),
    topPages: countBy("path", false),
    referrers: countBy("referrer"),
    dailyVisits,
  };

  const analytics = {
    traffic,
    totalUsers: users.length,
    freeUsers: users.filter((u) => !u.plan || u.plan === "free").length,
    proUsers: users.filter((u) => u.plan === "pro").length,
    maxUsers: users.filter((u) => u.plan === "max").length,
    totalListings: listings.length,
    activeListings: listings.filter((l) => l.status === "active").length,
    draftListings: listings.filter((l) => l.status === "draft").length,
    archivedListings: listings.filter((l) => l.status === "archived").length,
    adsCount: listings.filter((l) => l.type === "ad").length,
    servicesCount: listings.filter((l) => l.type === "service").length,
    totalViews,
    citiesBreakdown,
    categoriesBreakdown,
    dailyActivity,
  };

  return { analytics, users };
}

export function createKidoAdminClient(options = {}) {
  const siteUrl = (options.siteUrl || process.env.KIDO_ADMIN_SITE_URL || DEFAULT_SITE_URL).replace(/\/+$/, "");
  const username = options.username || process.env.KIDO_ADMIN_USERNAME || DEFAULT_ADMIN_USERNAME;
  const password = options.password || process.env.KIDO_ADMIN_PASSWORD || DEFAULT_ADMIN_PASSWORD;
  const supabaseUrl = options.supabaseUrl || process.env.KIDO_SUPABASE_URL || DEFAULT_KIDO_SUPABASE_URL;
  const supabaseAnonKey = options.supabaseAnonKey || process.env.KIDO_SUPABASE_ANON_KEY || DEFAULT_KIDO_SUPABASE_ANON_KEY;
  const adminDbSecret = options.adminDbSecret || process.env.KIDO_ADMIN_DB_SECRET || DEFAULT_ADMIN_DB_SECRET;

  const supabase = createClient(supabaseUrl, supabaseAnonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  let cachedCookie = null;

  async function login() {
    const res = await fetch(`${siteUrl}/api/admin/login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: siteUrl,
        Referer: `${siteUrl}/admin`,
      },
      body: JSON.stringify({ username, password }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      throw new Error(`Ошибка входа в Kido Admin (${res.status})`);
    }
    const rawCookie = res.headers.get("set-cookie");
    if (!rawCookie) {
      throw new Error("Kido Admin не вернул cookie сессии");
    }
    cachedCookie = rawCookie.split(";")[0];
    return cachedCookie;
  }

  async function siteFetch(pathname, init = {}, retried = false) {
    const cookie = cachedCookie || (await login());
    const headers = {
      Origin: siteUrl,
      Referer: `${siteUrl}/admin`,
      ...(init.headers || {}),
      Cookie: cookie,
    };
    const res = await fetch(`${siteUrl}${pathname}`, {
      ...init,
      headers,
      signal: init.signal || AbortSignal.timeout(15_000),
    });
    if (res.status === 401 && !retried) {
      cachedCookie = null;
      return siteFetch(pathname, init, true);
    }
    return res;
  }

  async function getOverview() {
    try {
      const res = await siteFetch("/api/admin/overview", { method: "GET" });
      if (res.ok) {
        return await res.json();
      }
    } catch {
      // Fallback to direct Kido Desk Supabase RPCs below
    }

    const since30 = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
    const [usersRes, visitsRes, listingsRes, viewsRes] = await Promise.all([
      supabase.rpc("admin_get_users", { p_secret: adminDbSecret }),
      supabase.rpc("admin_get_visits", { p_secret: adminDbSecret, p_since: since30 }),
      supabase
        .from("listings")
        .select("id, type, status, location, created_at, category:categories(name)"),
      supabase.from("listing_views").select("id", { count: "exact", head: true }),
    ]);

    if (usersRes.error || listingsRes.error) {
      throw new Error(
        usersRes.error?.message || listingsRes.error?.message || "Не удалось загрузить аналитику Kido Desk"
      );
    }

    const totalViews = viewsRes.error ? 0 : viewsRes.count ?? 0;
    return buildKidoOverviewFromRows(usersRes.data, visitsRes.data, listingsRes.data, totalViews);
  }

  async function getFunnel() {
    try {
      const res = await siteFetch("/api/admin/funnel", { method: "GET" });
      if (res.ok) {
        return await res.json();
      }
    } catch {
      // Fallback to direct Kido Desk Supabase RPC below
    }

    const { data, error } = await supabase.rpc("admin_get_funnel_overview", {
      p_secret: adminDbSecret,
    });
    if (error || !data) {
      throw new Error(error?.message || "Не удалось загрузить данные воронки");
    }

    return {
      funnel: data,
      channels: {
        pushConfigured: false,
        emailConfigured: false,
        telegramConfigured: false,
        telegramBotUsername: null,
      },
    };
  }

  async function runFunnel({ mode, title, body, url, segment } = {}) {
    const payload = {
      mode: mode === "digest" || mode === "push_broadcast" ? mode : "triggers",
      ...(title !== undefined ? { title } : {}),
      ...(body !== undefined ? { body } : {}),
      ...(url !== undefined ? { url } : {}),
      ...(segment !== undefined ? { segment } : {}),
    };

    const res = await siteFetch("/api/funnel/run", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-cron-secret": adminDbSecret,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(30_000),
    });

    const data = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
    return { status: res.status, data };
  }

  async function setUserPlan(userId, plan) {
    if (!userId || typeof userId !== "string") {
      throw new Error("Некорректный ID пользователя");
    }
    if (!VALID_PLANS.has(plan)) {
      throw new Error("Некорректный тариф (free, pro или max)");
    }

    try {
      const res = await siteFetch(`/api/admin/users/${encodeURIComponent(userId)}/plan`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plan }),
      });
      if (res.ok) {
        return await res.json();
      }
    } catch {
      // Fallback to direct Kido Desk Supabase RPC below
    }

    const { data, error } = await supabase.rpc("admin_set_user_plan", {
      p_secret: adminDbSecret,
      p_user_id: userId,
      p_plan: plan,
    });
    if (error || !data || (Array.isArray(data) && data.length === 0)) {
      throw new Error(error?.message || "Не удалось обновить тариф пользователя");
    }

    return { user: Array.isArray(data) ? data[0] : data };
  }

  async function setUserBan(userId, banned, reason = "") {
    if (!userId || typeof userId !== "string") {
      throw new Error("Некорректный ID пользователя");
    }
    const isBanned = Boolean(banned);
    const cleanReason = isBanned ? String(reason || "").trim().slice(0, 500) : "";

    try {
      const res = await siteFetch(`/api/admin/users/${encodeURIComponent(userId)}/ban`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ banned: isBanned, reason: cleanReason || null }),
      });
      if (res.ok) {
        return await res.json();
      }
    } catch {
      // Fallback to direct Kido Desk Supabase RPC below
    }

    const { data, error } = await supabase.rpc("admin_set_user_ban", {
      p_secret: adminDbSecret,
      p_user_id: userId,
      p_banned: isBanned,
      p_reason: cleanReason || null,
    });
    if (error || !data || (Array.isArray(data) && data.length === 0)) {
      throw new Error(error?.message || "Не удалось обновить статус блокировки");
    }

    return { user: Array.isArray(data) ? data[0] : data };
  }

  async function deleteUser(userId) {
    if (!userId || typeof userId !== "string") {
      throw new Error("Некорректный ID пользователя");
    }

    try {
      const res = await siteFetch(`/api/admin/users/${encodeURIComponent(userId)}`, {
        method: "DELETE",
      });
      if (res.ok) {
        return await res.json();
      }
    } catch {
      // Fallback to direct Kido Desk Supabase RPC below
    }

    const { data, error } = await supabase.rpc("admin_delete_user", {
      p_secret: adminDbSecret,
      p_user_id: userId,
    });
    if (error) {
      throw new Error(error?.message || "Не удалось удалить пользователя");
    }
    if (!data) {
      throw new Error("Пользователь не найден");
    }

    return { deleted: true };
  }

  return {
    getOverview,
    getFunnel,
    runFunnel,
    setUserPlan,
    setUserBan,
    deleteUser,
  };
}
