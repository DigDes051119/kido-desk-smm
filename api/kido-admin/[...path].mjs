import { createKidoAdminClient } from "../../server/kido-admin.mjs";

const kidoAdmin = createKidoAdminClient();

function setCors(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,PATCH,DELETE,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type,Authorization");
}

function getSegments(req) {
  if (Array.isArray(req.query?.path)) return req.query.path.filter(Boolean);
  if (typeof req.query?.path === "string" && req.query.path) {
    return req.query.path.split("/").filter(Boolean);
  }
  const cleanUrl = String(req.url || "").split("?")[0];
  const stripped = cleanUrl.replace(/^\/api\/kido-admin\/?/, "");
  return stripped.split("/").filter(Boolean);
}

async function readJsonBody(req) {
  if (req.body && typeof req.body === "object") return req.body;
  if (typeof req.body === "string" && req.body.trim()) {
    return JSON.parse(req.body);
  }
  return {};
}

export default async function handler(req, res) {
  setCors(res);
  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }

  const segments = getSegments(req);
  const route = segments.join("/");

  try {
    if (req.method === "GET" && route === "overview") {
      const data = await kidoAdmin.getOverview();
      return res.status(200).json(data);
    }

    if (req.method === "GET" && route === "funnel") {
      const data = await kidoAdmin.getFunnel();
      return res.status(200).json(data);
    }

    if (req.method === "POST" && route === "funnel/run") {
      const body = await readJsonBody(req);
      const result = await kidoAdmin.runFunnel(body);
      return res.status(result.status).json(result.data);
    }

    if (
      req.method === "PATCH" &&
      segments.length === 3 &&
      segments[0] === "users" &&
      segments[2] === "plan"
    ) {
      const body = await readJsonBody(req);
      const data = await kidoAdmin.setUserPlan(decodeURIComponent(segments[1]), body.plan);
      return res.status(200).json(data);
    }

    if (
      req.method === "PATCH" &&
      segments.length === 3 &&
      segments[0] === "users" &&
      segments[2] === "ban"
    ) {
      const body = await readJsonBody(req);
      const data = await kidoAdmin.setUserBan(
        decodeURIComponent(segments[1]),
        body.banned,
        body.reason
      );
      return res.status(200).json(data);
    }

    if (req.method === "DELETE" && segments.length === 2 && segments[0] === "users") {
      const data = await kidoAdmin.deleteUser(decodeURIComponent(segments[1]));
      return res.status(200).json(data);
    }

    return res.status(404).json({ error: "Маршрут Kido Admin не найден" });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return res.status(502).json({ error: message });
  }
}
