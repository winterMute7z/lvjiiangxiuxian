import Database from "better-sqlite3";
import bcrypt from "bcryptjs";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";

const dataPath = process.env.DATABASE_PATH || join(process.cwd(), "data", "fanlv.db");
mkdirSync(dirname(dataPath), { recursive: true });

export const db = new Database(dataPath);
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");
db.pragma("busy_timeout = 5000");

db.exec(`
  CREATE TABLE IF NOT EXISTS realm_stages (
    rank INTEGER PRIMARY KEY,
    major TEXT NOT NULL,
    minor TEXT,
    title TEXT NOT NULL,
    wins_to_next INTEGER NOT NULL DEFAULT 1,
    theme TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1
  );

  CREATE TABLE IF NOT EXISTS people (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    avatar_url TEXT,
    realm_rank INTEGER NOT NULL REFERENCES realm_stages(rank),
    win_progress INTEGER NOT NULL DEFAULT 0,
    total_pills INTEGER NOT NULL DEFAULT 0,
    cycle_pills INTEGER NOT NULL DEFAULT 0,
    visible INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT
  );

  CREATE TABLE IF NOT EXISTS realm_events (
    id TEXT PRIMARY KEY,
    person_id TEXT NOT NULL REFERENCES people(id),
    from_rank INTEGER NOT NULL,
    to_rank INTEGER NOT NULL,
    event_type TEXT NOT NULL,
    source TEXT NOT NULL,
    note TEXT,
    happened_at TEXT NOT NULL,
    animation_expires_at TEXT
  );

  CREATE TABLE IF NOT EXISTS feed_records (
    id TEXT PRIMARY KEY,
    visitor_hash TEXT NOT NULL UNIQUE,
    person_id TEXT NOT NULL REFERENCES people(id),
    request_id TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS admin_users (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS admin_sessions (
    token_hash TEXT PRIMARY KEY,
    admin_id TEXT NOT NULL REFERENCES admin_users(id),
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS schema_migrations (
    id TEXT PRIMARY KEY,
    applied_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_events_person_time
    ON realm_events(person_id, happened_at DESC);
  CREATE INDEX IF NOT EXISTS idx_events_animation
    ON realm_events(animation_expires_at);
  CREATE INDEX IF NOT EXISTS idx_people_visible_rank
    ON people(visible, realm_rank DESC);
`);

type RealmSeed = {
  rank: number;
  major: string;
  minor: string | null;
  title: string;
  winsToNext: number;
  theme: string;
};

const realmSeeds: RealmSeed[] = [];

for (let layer = 1; layer <= 13; layer += 1) {
  realmSeeds.push({
    rank: layer,
    major: "炼气期",
    minor: `${toChineseNumber(layer)}层`,
    title: layer <= 10 ? "宗门杂役" : "外门弟子",
    winsToNext: 1,
    theme: "qi"
  });
}

const advancedRealms = [
  ["筑基期", "内门弟子", "foundation"],
  ["结丹期", "宗门长老", "core"],
  ["元婴期", "太上长老", "soul"],
  ["化神期", "驳世宗宗主", "spirit"]
] as const;
const minors = ["初期", "中期", "后期", "大圆满"];

advancedRealms.forEach(([major, title, theme], majorIndex) => {
  minors.forEach((minor, minorIndex) => {
    realmSeeds.push({
      rank: 14 + majorIndex * 4 + minorIndex,
      major,
      minor,
      title,
      winsToNext: minor === "大圆满" ? 2 : 1,
      theme
    });
  });
});

realmSeeds.push({
  rank: 30,
  major: "万古驴仙",
  minor: null,
  title: "无欲无求",
  winsToNext: 0,
  theme: "immortal"
});

const insertRealm = db.prepare(`
  INSERT OR IGNORE INTO realm_stages
    (rank, major, minor, title, wins_to_next, theme)
  VALUES
    (@rank, @major, @minor, @title, @winsToNext, @theme)
`);

const seedRealms = db.transaction(() => {
  realmSeeds.forEach((realm) => insertRealm.run(realm));
});
seedRealms();

const winRuleMigrationId = "2026-08-05-great-perfection-two-wins";
const winRuleMigrated = db
  .prepare("SELECT id FROM schema_migrations WHERE id = ?")
  .get(winRuleMigrationId);

if (!winRuleMigrated) {
  db.transaction(() => {
    db.prepare(`
      UPDATE realm_stages
      SET wins_to_next = CASE
        WHEN rank = 30 THEN 0
        WHEN minor = '大圆满' THEN 2
        ELSE 1
      END
    `).run();
    db.prepare("UPDATE people SET win_progress = 0").run();
    db.prepare("INSERT INTO schema_migrations (id, applied_at) VALUES (?, ?)")
      .run(winRuleMigrationId, new Date().toISOString());
  })();
}

const pillCapMigrationId = "2026-08-05-single-pill-cycle-cap";
const pillCapMigrated = db
  .prepare("SELECT id FROM schema_migrations WHERE id = ?")
  .get(pillCapMigrationId);

if (!pillCapMigrated) {
  db.transaction(() => {
    db.prepare(`
      UPDATE people
      SET total_pills = MIN(150, MAX(total_pills, cycle_pills)),
          cycle_pills = MIN(150, MAX(total_pills, cycle_pills))
    `).run();
    db.prepare("INSERT INTO schema_migrations (id, applied_at) VALUES (?, ?)")
      .run(pillCapMigrationId, new Date().toISOString());
  })();
}

const now = new Date().toISOString();
const insertPerson = db.prepare(`
  INSERT OR IGNORE INTO people
    (id, name, realm_rank, created_at, updated_at)
  VALUES
    (?, ?, 1, ?, ?)
`);

insertPerson.run("dongzhu", "洞主", now, now);
insertPerson.run("kaige", "凯哥", now, now);
insertPerson.run("yangge", "杨哥", now, now);

const adminUsername = process.env.ADMIN_USERNAME || "admin";
const adminPassword = process.env.ADMIN_PASSWORD || "fanlv123";
const existingAdmin = db
  .prepare("SELECT id FROM admin_users WHERE username = ?")
  .get(adminUsername);

if (!existingAdmin) {
  db.prepare(`
    INSERT INTO admin_users
      (id, username, password_hash, created_at, updated_at)
    VALUES
      (?, ?, ?, ?, ?)
  `).run(
    crypto.randomUUID(),
    adminUsername,
    bcrypt.hashSync(adminPassword, 12),
    now,
    now
  );
}

function toChineseNumber(value: number) {
  const values: Record<number, string> = {
    1: "一",
    2: "二",
    3: "三",
    4: "四",
    5: "五",
    6: "六",
    7: "七",
    8: "八",
    9: "九",
    10: "十",
    11: "十一",
    12: "十二",
    13: "十三"
  };
  return values[value];
}
