import "dotenv/config";
import bcrypt from "bcryptjs";
import compression from "compression";
import cookieParser from "cookie-parser";
import express, { type NextFunction, type Request, type Response } from "express";
import multer from "multer";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { z } from "zod";
import { db } from "./db.js";

const app = express();
const port = Number(process.env.PORT || 3001);
const isProduction = process.env.NODE_ENV === "production";
const visitorSalt = process.env.VISITOR_HASH_SALT || "fanlv-local-development-salt";
const publicCacheTtlMs = Math.max(100, Math.min(10_000, Number(process.env.PUBLIC_CACHE_TTL_MS) || 1_000));
const uploadsPath = resolve(process.env.UPLOADS_PATH || join(process.cwd(), "uploads"));
mkdirSync(uploadsPath, { recursive: true });

const trustProxy = process.env.TRUST_PROXY;
if (trustProxy === "true") {
  app.set("trust proxy", true);
} else if (trustProxy && /^\d+$/.test(trustProxy)) {
  app.set("trust proxy", Number(trustProxy));
} else if (isProduction) {
  app.set("trust proxy", 1);
}

app.disable("x-powered-by");
app.use(compression({ threshold: 1_024 }));
app.use(express.json({ limit: "256kb" }));
app.use(cookieParser());
app.use("/uploads", express.static(uploadsPath, { maxAge: "7d" }));

type RealmRow = {
  rank: number;
  major: string;
  minor: string | null;
  title: string;
  wins_to_next: number;
  theme: string;
  enabled: number;
};

type PersonRow = {
  id: string;
  name: string;
  avatar_url: string | null;
  realm_rank: number;
  win_progress: number;
  total_pills: number;
  cycle_pills: number;
  visible: number;
  created_at: string;
  updated_at: string;
};

type AuthedRequest = Request & { adminId?: string };

const upload = multer({
  storage: multer.diskStorage({
    destination: uploadsPath,
    filename: (_request, file, callback) => {
      const safeExtension = extname(file.originalname).toLowerCase() || ".jpg";
      callback(null, `${randomUUID()}${safeExtension}`);
    }
  }),
  limits: { fileSize: 3 * 1024 * 1024 },
  fileFilter: (_request, file, callback) => {
    callback(null, ["image/jpeg", "image/png", "image/webp"].includes(file.mimetype));
  }
});

const loginAttempts = new Map<string, { count: number; resetAt: number }>();
const feedAttempts = new Map<string, { count: number; resetAt: number }>();
const rateLimitCleanupTimer = setInterval(() => {
  const now = Date.now();
  for (const store of [loginAttempts, feedAttempts]) {
    for (const [key, value] of store) {
      if (value.resetAt <= now) store.delete(key);
    }
  }
}, 5 * 60_000);
rateLimitCleanupTimer.unref();

function hash(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

function getVisitorHash(request: Request) {
  const visitorId = request.header("x-visitor-id")?.trim();
  if (!visitorId || visitorId.length < 16 || visitorId.length > 128) {
    return null;
  }
  return hash(`${visitorSalt}:${visitorId}`);
}

function getRealm(rank: number) {
  return db
    .prepare("SELECT * FROM realm_stages WHERE rank = ? AND enabled = 1")
    .get(rank) as RealmRow | undefined;
}

function formatRealm(realm: RealmRow) {
  return realm.minor ? `${realm.major} · ${realm.minor}` : realm.major;
}

function serializePerson(row: PersonRow) {
  const realm = getRealm(row.realm_rank);
  if (!realm) throw new Error(`Missing realm rank ${row.realm_rank}`);

  const pillCount = Math.min(150, Math.max(row.total_pills, row.cycle_pills));
  const pillFull = pillCount >= 150;
  const nextMilestone = [30, 60, 90, 120, 150].find(
    (milestone) => milestone > pillCount
  ) || 150;
  const milestoneType = pillFull ? "已满" : nextMilestone === 150 ? "反噬" : "晋升";

  return {
    id: row.id,
    name: row.name,
    avatarUrl: row.avatar_url,
    realmRank: row.realm_rank,
    realm: {
      rank: realm.rank,
      major: realm.major,
      minor: realm.minor,
      label: formatRealm(realm),
      title: realm.title,
      theme: realm.theme,
      winsToNext: realm.wins_to_next
    },
    winProgress: row.win_progress,
    totalPills: pillCount,
    cyclePills: pillCount,
    pillFull,
    nextMilestone,
    pillsUntilMilestone: Math.max(0, nextMilestone - pillCount),
    milestoneType,
    visible: Boolean(row.visible),
    updatedAt: row.updated_at
  };
}

function listPeople(includeHidden = false) {
  const condition = includeHidden ? "deleted_at IS NULL" : "visible = 1 AND deleted_at IS NULL";
  const rows = db
    .prepare(`SELECT * FROM people WHERE ${condition} ORDER BY realm_rank DESC, created_at ASC`)
    .all() as PersonRow[];

  let previousRealm = -1;
  let previousPosition = 0;
  return rows.map((row, index) => {
    const person = serializePerson(row);
    const position = row.realm_rank === previousRealm ? previousPosition : index + 1;
    previousRealm = row.realm_rank;
    previousPosition = position;
    return { ...person, position };
  });
}

function eventPayload(row: Record<string, unknown>) {
  const fromRealm = getRealm(Number(row.from_rank));
  const toRealm = getRealm(Number(row.to_rank));
  return {
    id: String(row.id),
    personId: String(row.person_id),
    personName: String(row.person_name || ""),
    fromRank: Number(row.from_rank),
    toRank: Number(row.to_rank),
    eventType: String(row.event_type),
    source: String(row.source),
    note: row.note ? String(row.note) : null,
    happenedAt: String(row.happened_at),
    animationExpiresAt: row.animation_expires_at
      ? String(row.animation_expires_at)
      : null,
    fromRealm: fromRealm ? formatRealm(fromRealm) : "未知境界",
    toRealm: toRealm ? formatRealm(toRealm) : "未知境界",
    toTheme: toRealm?.theme || "qi"
  };
}

type PublicSharedState = {
  people: ReturnType<typeof listPeople>;
  recentEvents: ReturnType<typeof eventPayload>[];
  updatedAt: string;
};

let publicStateCache: { expiresAt: number; value: PublicSharedState } | null = null;
let realmListCache: { expiresAt: number; value: ReturnType<typeof serializeRealm>[] } | null = null;

function serializeRealm(realm: RealmRow) {
  return {
    rank: realm.rank,
    major: realm.major,
    minor: realm.minor,
    label: formatRealm(realm),
    title: realm.title,
    winsToNext: realm.wins_to_next,
    theme: realm.theme,
    enabled: Boolean(realm.enabled)
  };
}

function getPublicSharedState() {
  const now = Date.now();
  if (publicStateCache && publicStateCache.expiresAt > now) return publicStateCache.value;

  const events = db.prepare(`
    SELECT e.*, p.name AS person_name
    FROM realm_events e
    JOIN people p ON p.id = e.person_id
    WHERE e.animation_expires_at > ? AND p.deleted_at IS NULL
    ORDER BY e.happened_at ASC
  `).all(new Date(now).toISOString()) as Record<string, unknown>[];
  const value = {
    people: listPeople(false),
    recentEvents: events.map(eventPayload),
    updatedAt: new Date(now).toISOString()
  };
  publicStateCache = { expiresAt: now + publicCacheTtlMs, value };
  return value;
}

function getRealmList() {
  const now = Date.now();
  if (realmListCache && realmListCache.expiresAt > now) return realmListCache.value;
  const value = (db
    .prepare("SELECT * FROM realm_stages WHERE enabled = 1 ORDER BY rank ASC")
    .all() as RealmRow[]).map(serializeRealm);
  realmListCache = { expiresAt: now + publicCacheTtlMs, value };
  return value;
}

function invalidatePublicCache(includeRealms = false) {
  publicStateCache = null;
  if (includeRealms) realmListCache = null;
}

function insertRealmEvent(input: {
  personId: string;
  fromRank: number;
  toRank: number;
  eventType: string;
  source: string;
  note?: string | null;
  happenedAt?: string;
  animate?: boolean;
}) {
  const happenedAt = input.happenedAt || new Date().toISOString();
  const expiresAt = input.animate
    ? new Date(new Date(happenedAt).getTime() + 24 * 60 * 60 * 1000).toISOString()
    : null;
  const id = randomUUID();
  db.prepare(`
    INSERT INTO realm_events
      (id, person_id, from_rank, to_rank, event_type, source, note, happened_at, animation_expires_at)
    VALUES
      (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    input.personId,
    input.fromRank,
    input.toRank,
    input.eventType,
    input.source,
    input.note || null,
    happenedAt,
    expiresAt
  );
  return id;
}

function changeRealm(input: {
  personId: string;
  toRank: number;
  source: string;
  note?: string;
}) {
  const person = db
    .prepare("SELECT * FROM people WHERE id = ? AND deleted_at IS NULL")
    .get(input.personId) as PersonRow | undefined;
  if (!person) throw new Error("人物不存在");
  if (!getRealm(input.toRank)) throw new Error("目标境界不存在或未启用");
  if (person.realm_rank === input.toRank) return false;

  const now = new Date().toISOString();
  db.prepare(`
    UPDATE people
    SET realm_rank = ?, win_progress = 0, updated_at = ?
    WHERE id = ?
  `).run(input.toRank, now, input.personId);

  insertRealmEvent({
    personId: input.personId,
    fromRank: person.realm_rank,
    toRank: input.toRank,
    eventType: input.toRank > person.realm_rank ? "promotion" : "demotion",
    source: input.source,
    note: input.note,
    animate: true
  });
  return true;
}

function demotedRank(currentRank: number) {
  if (currentRank >= 30) return 29;
  if (currentRank >= 26) return 25;
  if (currentRank >= 22) return 21;
  if (currentRank >= 18) return 17;
  if (currentRank >= 14) return 13;
  return 1;
}

function applyPillToPerson(personId: string) {
  const person = db
    .prepare("SELECT * FROM people WHERE id = ? AND deleted_at IS NULL")
    .get(personId) as PersonRow | undefined;
  if (!person) throw new Error("人物不存在");

  const currentPills = Math.min(150, Math.max(person.total_pills, person.cycle_pills));
  if (currentPills >= 150) throw new Error(`${person.name}已被塞满，不可赐丹`);

  const reached = currentPills + 1;
  const totalPills = reached;
  const cyclePills = reached;
  let targetRank = person.realm_rank;
  let eventType: "promotion" | "demotion" | null = null;
  let note: string | null = null;

  if (reached === 150) {
    targetRank = demotedRank(person.realm_rank);
    eventType = targetRank < person.realm_rank ? "demotion" : null;
    note = eventType ? "丹满一百五十，丹力反噬" : "已至最低境界，丹力无处可泄";
  } else if ([30, 60, 90, 120].includes(reached)) {
    targetRank = Math.min(30, person.realm_rank + 1);
    eventType = targetRank > person.realm_rank ? "promotion" : null;
    note = eventType ? `合欢补阳丹累积至${reached}枚` : "已达万古驴仙，境界未再提升";
  }

  const now = new Date().toISOString();
  db.prepare(`
    UPDATE people
    SET total_pills = ?, cycle_pills = ?, realm_rank = ?,
        win_progress = CASE WHEN realm_rank <> ? THEN 0 ELSE win_progress END,
        updated_at = ?
    WHERE id = ?
  `).run(totalPills, cyclePills, targetRank, targetRank, now, personId);

  if (eventType) {
    insertRealmEvent({
      personId,
      fromRank: person.realm_rank,
      toRank: targetRank,
      eventType,
      source: "pill",
      note,
      animate: true
    });
  }

  return { eventType, targetRank, reached, note };
}

const applyFeed = db.transaction((visitorHash: string, personId: string, requestId: string) => {
  const existing = db
    .prepare("SELECT person_id FROM feed_records WHERE visitor_hash = ?")
    .get(visitorHash) as { person_id: string } | undefined;
  if (existing) {
    return { duplicate: true, fedPersonId: existing.person_id };
  }

  const person = db
    .prepare("SELECT id, name, total_pills, cycle_pills FROM people WHERE id = ? AND visible = 1 AND deleted_at IS NULL")
    .get(personId) as Pick<PersonRow, "id" | "name" | "total_pills" | "cycle_pills"> | undefined;
  if (!person) throw new Error("无法投喂该人物");
  if (Math.max(person.total_pills, person.cycle_pills) >= 150) {
    throw new Error(`${person.name}已被塞满，不可赐丹`);
  }

  db.prepare(`
    INSERT INTO feed_records (id, visitor_hash, person_id, request_id, created_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(randomUUID(), visitorHash, personId, requestId, new Date().toISOString());

  const result = applyPillToPerson(personId);
  return { duplicate: false, fedPersonId: personId, ...result };
});

function rateLimited(
  store: Map<string, { count: number; resetAt: number }>,
  key: string,
  max: number,
  windowMs: number
) {
  const now = Date.now();
  const current = store.get(key);
  if (!current || current.resetAt <= now) {
    store.set(key, { count: 1, resetAt: now + windowMs });
    return false;
  }
  current.count += 1;
  return current.count > max;
}

function auth(request: AuthedRequest, response: Response, next: NextFunction) {
  const token = request.cookies.fanlv_admin;
  if (!token) return response.status(401).json({ message: "请先登录" });
  const tokenHash = hash(token);
  const session = db.prepare(`
    SELECT admin_id FROM admin_sessions
    WHERE token_hash = ? AND expires_at > ?
  `).get(tokenHash, new Date().toISOString()) as { admin_id: string } | undefined;
  if (!session) return response.status(401).json({ message: "登录已失效" });
  request.adminId = session.admin_id;
  next();
}

app.get("/api/health", (_request, response) => {
  try {
    db.prepare("SELECT 1").get();
    response.json({ ok: true, time: new Date().toISOString() });
  } catch {
    response.status(503).json({ ok: false, time: new Date().toISOString() });
  }
});

app.get("/api/public", (request, response) => {
  const visitorHash = getVisitorHash(request);
  const feedRecord = visitorHash
    ? db.prepare("SELECT person_id FROM feed_records WHERE visitor_hash = ?").get(visitorHash) as
        | { person_id: string }
        | undefined
    : undefined;
  const sharedState = getPublicSharedState();

  response.setHeader("Cache-Control", "private, no-store");
  response.json({
    ...sharedState,
    fedPersonId: feedRecord?.person_id || null,
  });
});

app.get("/api/realms", (_request, response) => {
  response.setHeader("Cache-Control", "private, max-age=1");
  response.json(getRealmList());
});

app.get("/api/people/:id/events", (request, response) => {
  const person = db
    .prepare("SELECT id FROM people WHERE id = ? AND deleted_at IS NULL")
    .get(request.params.id);
  if (!person) return response.status(404).json({ message: "人物不存在" });
  const events = db.prepare(`
    SELECT e.*, p.name AS person_name
    FROM realm_events e
    JOIN people p ON p.id = e.person_id
    WHERE e.person_id = ?
    ORDER BY e.happened_at DESC
    LIMIT 100
  `).all(request.params.id) as Record<string, unknown>[];
  response.json(events.map(eventPayload));
});

app.post("/api/feed", (request, response) => {
  const ip = request.ip || "unknown";
  if (rateLimited(feedAttempts, ip, 15, 60_000)) {
    return response.status(429).json({ message: "灵气紊乱，请稍后再试" });
  }
  const visitorHash = getVisitorHash(request);
  if (!visitorHash) return response.status(400).json({ message: "访客标识无效" });

  const schema = z.object({
    personId: z.string().min(1).max(64),
    requestId: z.string().uuid()
  });
  const parsed = schema.safeParse(request.body);
  if (!parsed.success) return response.status(400).json({ message: "投喂请求无效" });

  try {
    const result = applyFeed(visitorHash, parsed.data.personId, parsed.data.requestId);
    if (result.duplicate) {
      return response.status(409).json({
        message: "你在此世的丹缘已经赠出",
        fedPersonId: result.fedPersonId
      });
    }
    invalidatePublicCache();
    response.json({
      message: "丹药已入炉，此缘不可更改",
      ...result,
      people: listPeople(false)
    });
  } catch (error) {
    response.status(400).json({ message: error instanceof Error ? error.message : "投喂失败" });
  }
});

app.post("/api/admin/login", async (request, response) => {
  const ip = request.ip || "unknown";
  if (rateLimited(loginAttempts, ip, 8, 10 * 60_000)) {
    return response.status(429).json({ message: "尝试次数过多，请稍后再试" });
  }
  const schema = z.object({ username: z.string().min(1), password: z.string().min(1) });
  const parsed = schema.safeParse(request.body);
  if (!parsed.success) return response.status(400).json({ message: "请输入账号和密码" });
  const admin = db
    .prepare("SELECT * FROM admin_users WHERE username = ?")
    .get(parsed.data.username) as { id: string; password_hash: string } | undefined;
  if (!admin || !(await bcrypt.compare(parsed.data.password, admin.password_hash))) {
    return response.status(401).json({ message: "账号或密码错误" });
  }

  const token = randomBytes(32).toString("base64url");
  const createdAt = new Date();
  const expiresAt = new Date(createdAt.getTime() + 7 * 24 * 60 * 60 * 1000);
  db.prepare(`
    INSERT INTO admin_sessions (token_hash, admin_id, created_at, expires_at)
    VALUES (?, ?, ?, ?)
  `).run(hash(token), admin.id, createdAt.toISOString(), expiresAt.toISOString());
  response.cookie("fanlv_admin", token, {
    httpOnly: true,
    sameSite: "lax",
    secure: isProduction,
    maxAge: 7 * 24 * 60 * 60 * 1000
  });
  response.json({ ok: true });
});

app.post("/api/admin/logout", auth, (request, response) => {
  const token = request.cookies.fanlv_admin;
  if (token) db.prepare("DELETE FROM admin_sessions WHERE token_hash = ?").run(hash(token));
  response.clearCookie("fanlv_admin");
  response.json({ ok: true });
});

app.get("/api/admin/me", auth, (request: AuthedRequest, response) => {
  const admin = db
    .prepare("SELECT username FROM admin_users WHERE id = ?")
    .get(request.adminId) as { username: string };
  response.json({ username: admin.username });
});

app.put("/api/admin/password", auth, async (request: AuthedRequest, response) => {
  const schema = z.object({
    currentPassword: z.string().min(1),
    newPassword: z.string().min(8).max(128)
  });
  const parsed = schema.safeParse(request.body);
  if (!parsed.success) {
    return response.status(400).json({ message: "新密码至少需要8位" });
  }
  const admin = db
    .prepare("SELECT password_hash FROM admin_users WHERE id = ?")
    .get(request.adminId) as { password_hash: string } | undefined;
  if (!admin || !(await bcrypt.compare(parsed.data.currentPassword, admin.password_hash))) {
    return response.status(401).json({ message: "当前密码错误" });
  }
  const now = new Date().toISOString();
  db.prepare("UPDATE admin_users SET password_hash = ?, updated_at = ? WHERE id = ?")
    .run(await bcrypt.hash(parsed.data.newPassword, 12), now, request.adminId);
  const currentToken = request.cookies.fanlv_admin;
  db.prepare("DELETE FROM admin_sessions WHERE admin_id = ? AND token_hash <> ?")
    .run(request.adminId, hash(currentToken));
  response.json({ ok: true });
});

app.get("/api/admin/dashboard", auth, (_request, response) => {
  const events = db.prepare(`
    SELECT e.*, p.name AS person_name
    FROM realm_events e
    JOIN people p ON p.id = e.person_id
    ORDER BY e.happened_at DESC
    LIMIT 100
  `).all() as Record<string, unknown>[];
  const feeds = db.prepare(`
    SELECT f.id, f.person_id, p.name AS person_name, f.created_at
    FROM feed_records f
    JOIN people p ON p.id = f.person_id
    ORDER BY f.created_at DESC
    LIMIT 100
  `).all();
  const realms = db.prepare("SELECT * FROM realm_stages ORDER BY rank ASC").all() as RealmRow[];
  response.json({
    people: listPeople(true),
    events: events.map(eventPayload),
    feeds,
    realms: realms.map((realm) => ({
      rank: realm.rank,
      major: realm.major,
      minor: realm.minor,
      label: formatRealm(realm),
      title: realm.title,
      winsToNext: realm.wins_to_next,
      theme: realm.theme,
      enabled: Boolean(realm.enabled)
    }))
  });
});

app.post("/api/admin/people", auth, (request, response) => {
  const schema = z.object({ name: z.string().trim().min(1).max(20), realmRank: z.number().int().min(1).max(30) });
  const parsed = schema.safeParse(request.body);
  if (!parsed.success) return response.status(400).json({ message: "人物信息无效" });
  const id = randomUUID();
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO people (id, name, realm_rank, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(id, parsed.data.name, parsed.data.realmRank, now, now);
  insertRealmEvent({
    personId: id,
    fromRank: parsed.data.realmRank,
    toRank: parsed.data.realmRank,
    eventType: "initialization",
    source: "admin",
    note: "人物入宗",
    animate: false
  });
  invalidatePublicCache();
  response.status(201).json({ people: listPeople(true) });
});

app.put("/api/admin/people/:id", auth, (request, response) => {
  const schema = z.object({
    name: z.string().trim().min(1).max(20),
    visible: z.boolean(),
    winProgress: z.number().int().min(0).max(99).optional()
  });
  const parsed = schema.safeParse(request.body);
  if (!parsed.success) return response.status(400).json({ message: "人物信息无效" });
  const result = db.prepare(`
    UPDATE people
    SET name = ?, visible = ?, win_progress = COALESCE(?, win_progress), updated_at = ?
    WHERE id = ? AND deleted_at IS NULL
  `).run(
    parsed.data.name,
    parsed.data.visible ? 1 : 0,
    parsed.data.winProgress ?? null,
    new Date().toISOString(),
    request.params.id
  );
  if (!result.changes) return response.status(404).json({ message: "人物不存在" });
  invalidatePublicCache();
  response.json({ people: listPeople(true) });
});

app.post("/api/admin/people/:id/avatar", auth, upload.single("avatar"), (request, response) => {
  if (!request.file) return response.status(400).json({ message: "请选择 JPG、PNG 或 WebP 图片" });
  const avatarUrl = `/uploads/${request.file.filename}`;
  const result = db.prepare(`
    UPDATE people SET avatar_url = ?, updated_at = ?
    WHERE id = ? AND deleted_at IS NULL
  `).run(avatarUrl, new Date().toISOString(), request.params.id);
  if (!result.changes) return response.status(404).json({ message: "人物不存在" });
  invalidatePublicCache();
  response.json({ avatarUrl, people: listPeople(true) });
});

app.delete("/api/admin/people/:id", auth, (request, response) => {
  const result = db.prepare(`
    UPDATE people SET visible = 0, deleted_at = ?, updated_at = ?
    WHERE id = ? AND deleted_at IS NULL
  `).run(new Date().toISOString(), new Date().toISOString(), request.params.id);
  if (!result.changes) return response.status(404).json({ message: "人物不存在" });
  invalidatePublicCache();
  response.json({ people: listPeople(true) });
});

app.post("/api/admin/people/:id/reset", auth, (request, response) => {
  try {
    const result = db.transaction(() => {
      const person = db
        .prepare("SELECT id, name, avatar_url FROM people WHERE id = ? AND deleted_at IS NULL")
        .get(request.params.id) as { id: string; name: string; avatar_url: string | null } | undefined;
      if (!person) throw new Error("人物不存在");

      db.prepare("DELETE FROM realm_events WHERE person_id = ?").run(person.id);
      const deletedFeeds = db.prepare("DELETE FROM feed_records WHERE person_id = ?").run(person.id).changes;
      db.prepare(`
        UPDATE people
        SET realm_rank = 1, win_progress = 0, total_pills = 0, cycle_pills = 0,
            visible = 1, updated_at = ?
        WHERE id = ?
      `).run(new Date().toISOString(), person.id);

      return { person, deletedFeeds };
    })();
    invalidatePublicCache();
    response.json({
      ok: true,
      preserved: { name: result.person.name, avatarUrl: result.person.avatar_url },
      releasedFeedRecords: result.deletedFeeds,
      people: listPeople(true)
    });
  } catch (error) {
    response.status(400).json({ message: error instanceof Error ? error.message : "重置失败" });
  }
});

app.post("/api/admin/people/:id/realm", auth, (request, response) => {
  const schema = z.object({ realmRank: z.number().int().min(1).max(30), note: z.string().max(120).optional() });
  const parsed = schema.safeParse(request.body);
  if (!parsed.success) return response.status(400).json({ message: "境界调整信息无效" });
  try {
    db.transaction(() => changeRealm({
      personId: String(request.params.id),
      toRank: parsed.data.realmRank,
      source: "admin",
      note: parsed.data.note || "管理员调整"
    }))();
    invalidatePublicCache();
    response.json({ people: listPeople(true) });
  } catch (error) {
    response.status(400).json({ message: error instanceof Error ? error.message : "调整失败" });
  }
});

app.post("/api/admin/people/:id/win", auth, (request, response) => {
  const schema = z.object({ note: z.string().max(120).optional() });
  const parsed = schema.safeParse(request.body);
  if (!parsed.success) return response.status(400).json({ message: "胜利说明无效" });
  try {
    const result = db.transaction(() => {
      const person = db
        .prepare("SELECT * FROM people WHERE id = ? AND deleted_at IS NULL")
        .get(request.params.id) as PersonRow | undefined;
      if (!person) throw new Error("人物不存在");
      const realm = getRealm(person.realm_rank);
      if (!realm) throw new Error("当前境界无效");
      if (realm.rank === 30) return { promoted: false, capped: true };

      const progress = person.win_progress + 1;
      if (progress >= realm.wins_to_next) {
        changeRealm({
          personId: person.id,
          toRank: person.realm_rank + 1,
          source: "game",
          note: parsed.data.note || "游戏获胜，修为精进"
        });
        return { promoted: true, capped: false };
      }

      db.prepare("UPDATE people SET win_progress = ?, updated_at = ? WHERE id = ?")
        .run(progress, new Date().toISOString(), person.id);
      return { promoted: false, capped: false };
    })();
    invalidatePublicCache();
    response.json({ ...result, people: listPeople(true) });
  } catch (error) {
    response.status(400).json({ message: error instanceof Error ? error.message : "记录失败" });
  }
});

app.delete("/api/admin/people/:id/win", auth, (request, response) => {
  try {
    const person = db
      .prepare("SELECT id, win_progress FROM people WHERE id = ? AND deleted_at IS NULL")
      .get(request.params.id) as { id: string; win_progress: number } | undefined;
    if (!person) return response.status(404).json({ message: "人物不存在" });
    if (person.win_progress <= 0) {
      return response.status(400).json({ message: "当前没有可去掉的胜场" });
    }

    db.prepare("UPDATE people SET win_progress = win_progress - 1, updated_at = ? WHERE id = ?")
      .run(new Date().toISOString(), person.id);
    invalidatePublicCache();
    response.json({ removed: true, people: listPeople(true) });
  } catch (error) {
    response.status(400).json({ message: error instanceof Error ? error.message : "去掉胜场失败" });
  }
});

app.post("/api/admin/people/:id/pills", auth, (request, response) => {
  const schema = z.object({ delta: z.number().int().min(-150).max(150), settle: z.boolean() });
  const parsed = schema.safeParse(request.body);
  if (!parsed.success) return response.status(400).json({ message: "丹药调整无效" });
  try {
    db.transaction(() => {
      const person = db
        .prepare("SELECT * FROM people WHERE id = ? AND deleted_at IS NULL")
        .get(request.params.id) as PersonRow | undefined;
      if (!person) throw new Error("人物不存在");
      if (parsed.data.delta > 0 && parsed.data.settle) {
        const currentPills = Math.max(person.total_pills, person.cycle_pills);
        if (currentPills + parsed.data.delta > 150) {
          throw new Error(`${person.name}的丹药已达上限`);
        }
        for (let index = 0; index < parsed.data.delta; index += 1) {
          applyPillToPerson(person.id);
        }
      } else {
        const currentPills = Math.max(person.total_pills, person.cycle_pills);
        const nextPills = Math.max(0, Math.min(150, currentPills + parsed.data.delta));
        db.prepare(`
          UPDATE people SET total_pills = ?, cycle_pills = ?, updated_at = ? WHERE id = ?
        `).run(nextPills, nextPills, new Date().toISOString(), person.id);
      }
    })();
    invalidatePublicCache();
    response.json({ people: listPeople(true) });
  } catch (error) {
    response.status(400).json({ message: error instanceof Error ? error.message : "调整失败" });
  }
});

app.put("/api/admin/realms/:rank", auth, (request, response) => {
  const rank = Number(request.params.rank);
  const schema = z.object({
    major: z.string().trim().min(1).max(20),
    minor: z.string().trim().max(20).nullable(),
    title: z.string().trim().min(1).max(20),
    winsToNext: z.number().int().min(0).max(20),
    theme: z.string().trim().min(1).max(24),
    enabled: z.boolean()
  });
  const parsed = schema.safeParse(request.body);
  if (!Number.isInteger(rank) || !parsed.success) {
    return response.status(400).json({ message: "境界配置无效" });
  }
  if (!parsed.data.enabled) {
    const inUse = db.prepare("SELECT id FROM people WHERE realm_rank = ? AND deleted_at IS NULL LIMIT 1").get(rank);
    if (inUse) return response.status(409).json({ message: "仍有人处于该境界，不能停用" });
  }
  const result = db.prepare(`
    UPDATE realm_stages
    SET major = ?, minor = ?, title = ?, wins_to_next = ?, theme = ?, enabled = ?
    WHERE rank = ?
  `).run(
    parsed.data.major,
    parsed.data.minor || null,
    parsed.data.title,
    parsed.data.winsToNext,
    parsed.data.theme,
    parsed.data.enabled ? 1 : 0,
    rank
  );
  if (!result.changes) return response.status(404).json({ message: "境界不存在" });
  invalidatePublicCache(true);
  response.json({ ok: true });
});

app.post("/api/admin/events", auth, (request, response) => {
  const schema = z.object({
    personId: z.string().min(1),
    fromRank: z.number().int().min(1).max(30),
    toRank: z.number().int().min(1).max(30),
    eventType: z.enum(["promotion", "demotion", "initialization"]),
    source: z.string().trim().min(1).max(30),
    note: z.string().max(120).optional(),
    happenedAt: z.string().datetime().optional()
  });
  const parsed = schema.safeParse(request.body);
  if (!parsed.success) return response.status(400).json({ message: "历史记录无效" });
  insertRealmEvent({ ...parsed.data, animate: false });
  invalidatePublicCache();
  response.status(201).json({ ok: true });
});

app.put("/api/admin/events/:id", auth, (request, response) => {
  const schema = z.object({ note: z.string().max(120).nullable(), happenedAt: z.string().datetime() });
  const parsed = schema.safeParse(request.body);
  if (!parsed.success) return response.status(400).json({ message: "历史记录无效" });
  const result = db.prepare(`
    UPDATE realm_events SET note = ?, happened_at = ? WHERE id = ?
  `).run(parsed.data.note, parsed.data.happenedAt, request.params.id);
  if (!result.changes) return response.status(404).json({ message: "记录不存在" });
  invalidatePublicCache();
  response.json({ ok: true });
});

app.delete("/api/admin/events/:id", auth, (request, response) => {
  const result = db.prepare("DELETE FROM realm_events WHERE id = ?").run(request.params.id);
  if (!result.changes) return response.status(404).json({ message: "记录不存在" });
  invalidatePublicCache();
  response.json({ ok: true });
});

app.delete("/api/admin/events", auth, (_request, response) => {
  const result = db.prepare("DELETE FROM realm_events").run();
  invalidatePublicCache();
  response.json({ ok: true, deletedCount: result.changes });
});

const distPath = join(process.cwd(), "dist");
if (existsSync(distPath)) {
  app.use(express.static(distPath, {
    maxAge: "7d",
    index: false,
    setHeaders: (response, filePath) => {
      const fileName = filePath.replace(/\\/g, "/").split("/").pop() || "";
      if (fileName === "index.html") {
        response.setHeader("Cache-Control", "no-cache");
      } else if (/-[A-Za-z0-9_-]{8,}\.(?:css|js)$/.test(fileName)) {
        response.setHeader("Cache-Control", "public, max-age=31536000, immutable");
      } else {
        response.setHeader("Cache-Control", "public, max-age=604800");
      }
    }
  }));
  app.use((request, response, next) => {
    if (request.path.startsWith("/api/")) return next();
    response.setHeader("Cache-Control", "no-cache");
    response.sendFile(join(distPath, "index.html"));
  });
}

app.use((error: unknown, _request: Request, response: Response, _next: NextFunction) => {
  if (error instanceof multer.MulterError) {
    return response.status(400).json({ message: "头像文件过大或上传失败" });
  }
  console.error(error);
  response.status(500).json({ message: "宗门阵法暂时失灵" });
});

const httpServer = app.listen(port, "0.0.0.0", () => {
  console.log(`Fanlv server listening on http://localhost:${port}`);
});

let shuttingDown = false;
function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`${signal} received, closing Fanlv server`);
  clearInterval(rateLimitCleanupTimer);
  httpServer.close(() => {
    db.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.once("SIGTERM", () => shutdown("SIGTERM"));
process.once("SIGINT", () => shutdown("SIGINT"));
