// Puppy Points — tiny zero-dependency server.
// Serves ./public and a JSON API backed by ./data/points.json.
// Env: PORT (default 3000), PUPPY_PIN (if set, required for every API call).

const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const PORT = Number(process.env.PORT) || 3000;
const PIN = process.env.PUPPY_PIN || "";
const PUBLIC = path.join(__dirname, "public");
const DATA_DIR = path.join(__dirname, "data");
const DATA_FILE = path.join(DATA_DIR, "points.json");
const ALLOWED = new Set([0.5, 1, 5, 10, 50, 69, 100].flatMap((n) => [n, -n]));
// custom ("?") points: any non-zero multiple of ½ up to this size
const CUSTOM_MAX = 10_000;
const customOk = (n) => Number.isInteger(n * 2) && n !== 0 && Math.abs(n) <= CUSTOM_MAX;

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".jpg": "image/jpeg",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
};

fs.mkdirSync(DATA_DIR, { recursive: true });

function load() {
  try {
    return JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
  } catch {
    return { entries: [] };
  }
}

function save(db) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = DATA_FILE + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
  fs.renameSync(tmp, DATA_FILE);
}

function send(res, status, body, type = "application/json; charset=utf-8") {
  res.writeHead(status, {
    "Content-Type": type,
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "no-store",
  });
  res.end(typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

function pinOk(req) {
  if (!PIN) return true;
  const given = Buffer.from(String(req.headers["x-puppy-pin"] || ""));
  const want = Buffer.from(PIN);
  return given.length === want.length && crypto.timingSafeEqual(given, want);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (c) => {
      raw += c;
      if (raw.length > 10_000) reject(new Error("too big"));
    });
    req.on("end", () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch (e) {
        reject(e);
      }
    });
  });
}

async function api(req, res, url) {
  if (!pinOk(req)) return send(res, 401, { error: "wrong pin" });
  const db = load();

  if (req.method === "GET" && url.pathname === "/api/entries") {
    return send(res, 200, db);
  }

  if (req.method === "POST" && url.pathname === "/api/entries") {
    const body = await readBody(req);
    const amount = Number(body.amount);
    const custom = body.custom === true;
    if (!(custom ? customOk(amount) : ALLOWED.has(amount))) return send(res, 400, { error: "bad amount" });
    const entry = {
      id: crypto.randomUUID(),
      amount,
      ...(custom && { custom }),
      note: String(body.note || "").slice(0, 140),
      at: new Date().toISOString(),
    };
    db.entries.push(entry);
    save(db);
    return send(res, 201, entry);
  }

  const del = url.pathname.match(/^\/api\/entries\/([\w-]+)$/);
  if (req.method === "DELETE" && del) {
    const before = db.entries.length;
    db.entries = db.entries.filter((e) => e.id !== del[1]);
    if (db.entries.length === before) return send(res, 404, { error: "not found" });
    save(db);
    return send(res, 200, { ok: true });
  }

  send(res, 404, { error: "not found" });
}

function serveStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname);
  if (rel === "/") rel = "/index.html";
  const file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC + path.sep)) return send(res, 403, "forbidden", "text/plain");
  fs.readFile(file, (err, buf) => {
    if (err) return send(res, 404, "not found", "text/plain");
    res.writeHead(200, {
      "Content-Type": TYPES[path.extname(file)] || "application/octet-stream",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": rel.startsWith("/img/") ? "public, max-age=604800" : "no-cache",
    });
    res.end(buf);
  });
}

http
  .createServer(async (req, res) => {
    const url = new URL(req.url, "http://localhost");
    try {
      if (url.pathname.startsWith("/api/")) return await api(req, res, url);
      if (req.method !== "GET" && req.method !== "HEAD") return send(res, 405, "method not allowed", "text/plain");
      serveStatic(req, res, url);
    } catch (e) {
      send(res, 400, { error: "bad request" });
    }
  })
  .listen(PORT, "127.0.0.1", () => console.log(`puppy points on http://127.0.0.1:${PORT}`));
