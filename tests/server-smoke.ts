import { existsSync, unlinkSync } from "node:fs";
import { join } from "node:path";

const databasePath = join(process.cwd(), "data", "integration-test.db");
for (const suffix of ["", "-shm", "-wal"]) {
  const file = `${databasePath}${suffix}`;
  if (existsSync(file)) unlinkSync(file);
}

process.env.PORT = "3002";
process.env.DATABASE_PATH = databasePath;
process.env.ADMIN_USERNAME = "admin";
process.env.ADMIN_PASSWORD = "fanlv123";
process.env.VISITOR_HASH_SALT = "integration-test-salt";

await import("../server/index.js");
const { db } = await import("../server/db.js");

await new Promise((resolve) => setTimeout(resolve, 300));

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const publicResponse = await fetch("http://localhost:3002/api/public", {
  headers: { "x-visitor-id": "test-visitor-0000000000001" }
});
const publicState = await publicResponse.json();
assert(publicResponse.ok, "公开数据接口失败");
assert(publicState.people.length === 3, "初始人物应为三人");

const realmsResponse = await fetch("http://localhost:3002/api/realms", {
  headers: { "x-visitor-id": "test-visitor-0000000000001" }
});
const realms = await realmsResponse.json();
assert(realms.length === 30, "境界应为三十级");
assert(realms.find((realm: { rank: number }) => realm.rank === 16)?.winsToNext === 1, "后期应一胜晋级");
assert(realms.find((realm: { rank: number }) => realm.rank === 17)?.winsToNext === 2, "大圆满应两胜晋级");

db.prepare("UPDATE people SET total_pills = 29, cycle_pills = 29 WHERE id = 'dongzhu'").run();

const feedBody = {
  personId: "dongzhu",
  requestId: crypto.randomUUID()
};
const feedResponse = await fetch("http://localhost:3002/api/feed", {
  method: "POST",
  headers: {
    "content-type": "application/json",
    "x-visitor-id": "test-visitor-0000000000001"
  },
  body: JSON.stringify(feedBody)
});
const feedResult = await feedResponse.json();
assert(feedResponse.ok, "首次投喂应成功");
const dongzhu = feedResult.people.find((person: { id: string }) => person.id === "dongzhu");
assert(dongzhu.realmRank === 2, "第30枚丹药应晋升一级");
assert(dongzhu.cyclePills === 30, "第30枚后本轮计数应为30");

const duplicateResponse = await fetch("http://localhost:3002/api/feed", {
  method: "POST",
  headers: {
    "content-type": "application/json",
    "x-visitor-id": "test-visitor-0000000000001"
  },
  body: JSON.stringify({ ...feedBody, requestId: crypto.randomUUID() })
});
assert(duplicateResponse.status === 409, "同一访客重复投喂应被拒绝");

db.prepare("UPDATE people SET realm_rank = 14, total_pills = 149, cycle_pills = 149 WHERE id = 'yangge'").run();
const backlashResponse = await fetch("http://localhost:3002/api/feed", {
  method: "POST",
  headers: {
    "content-type": "application/json",
    "x-visitor-id": "test-visitor-0000000000002"
  },
  body: JSON.stringify({ personId: "yangge", requestId: crypto.randomUUID() })
});
const backlashResult = await backlashResponse.json();
assert(backlashResponse.ok, "第150枚丹药应成功结算");
const yangge = backlashResult.people.find((person: { id: string }) => person.id === "yangge");
assert(yangge.realmRank === 13, "筑基期反噬应降至炼气十三层");
assert(yangge.totalPills === 150 && yangge.cyclePills === 150, "第150枚丹药后应保持满值");
assert(yangge.pillFull === true, "第150枚丹药后应标记为不可继续赐丹");

const fullFeedResponse = await fetch("http://localhost:3002/api/feed", {
  method: "POST",
  headers: {
    "content-type": "application/json",
    "x-visitor-id": "test-visitor-0000000000003"
  },
  body: JSON.stringify({ personId: "yangge", requestId: crypto.randomUUID() })
});
const fullFeedResult = await fullFeedResponse.json();
assert(fullFeedResponse.status === 400, "满150枚后新访客应无法继续投喂");
assert(String(fullFeedResult.message).includes("已被塞满"), "满丹拒绝应返回明确文案");

const loginResponse = await fetch("http://localhost:3002/api/admin/login", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ username: "admin", password: "fanlv123" })
});
assert(loginResponse.ok, "管理员登录应成功");
const cookie = loginResponse.headers.get("set-cookie")?.split(";")[0];
assert(cookie, "登录应返回会话 Cookie");

const cappedAdminPillResponse = await fetch("http://localhost:3002/api/admin/people/yangge/pills", {
  method: "POST",
  headers: { "content-type": "application/json", cookie },
  body: JSON.stringify({ delta: 1, settle: true })
});
assert(cappedAdminPillResponse.status === 400, "管理员也不能将丹药增加到150以上");

const winResponse = await fetch("http://localhost:3002/api/admin/people/kaige/win", {
  method: "POST",
  headers: { "content-type": "application/json", cookie },
  body: JSON.stringify({ note: "集成测试胜利" })
});
const winResult = await winResponse.json();
assert(winResponse.ok, "记录胜利应成功");
const kaige = winResult.people.find((person: { id: string }) => person.id === "kaige");
assert(kaige.realmRank === 2, "炼气期一胜应晋升一层");

db.prepare("UPDATE people SET realm_rank = 16, win_progress = 0 WHERE id = 'kaige'").run();
const firstLateWinResponse = await fetch("http://localhost:3002/api/admin/people/kaige/win", {
  method: "POST",
  headers: { "content-type": "application/json", cookie },
  body: JSON.stringify({ note: "后期第一胜" })
});
const firstLateWin = await firstLateWinResponse.json();
const kaigeAfterFirstLateWin = firstLateWin.people.find((person: { id: string }) => person.id === "kaige");
assert(kaigeAfterFirstLateWin.realmRank === 17, "后期一胜应晋升大圆满");
assert(kaigeAfterFirstLateWin.winProgress === 0, "晋升大圆满后进度应清零");

const firstGreatWinResponse = await fetch("http://localhost:3002/api/admin/people/kaige/win", {
  method: "POST",
  headers: { "content-type": "application/json", cookie },
  body: JSON.stringify({ note: "大圆满第一胜" })
});
const firstGreatWin = await firstGreatWinResponse.json();
const kaigeAfterFirstGreatWin = firstGreatWin.people.find((person: { id: string }) => person.id === "kaige");
assert(kaigeAfterFirstGreatWin.realmRank === 17, "大圆满第一胜不应进入下一大境界");
assert(kaigeAfterFirstGreatWin.winProgress === 1, "大圆满第一胜进度应为1/2");

const removeGreatWinResponse = await fetch("http://localhost:3002/api/admin/people/kaige/win", {
  method: "DELETE",
  headers: { cookie }
});
const removeGreatWinResult = await removeGreatWinResponse.json();
const kaigeAfterRemovedWin = removeGreatWinResult.people.find((person: { id: string }) => person.id === "kaige");
assert(removeGreatWinResponse.ok, "大圆满第一胜应可去掉");
assert(kaigeAfterRemovedWin.realmRank === 17 && kaigeAfterRemovedWin.winProgress === 0, "去掉一胜不应改变境界");

const restoreGreatWinResponse = await fetch("http://localhost:3002/api/admin/people/kaige/win", {
  method: "POST",
  headers: { "content-type": "application/json", cookie },
  body: JSON.stringify({ note: "大圆满重新记第一胜" })
});
const restoreGreatWinResult = await restoreGreatWinResponse.json();
const kaigeAfterRestoredWin = restoreGreatWinResult.people.find((person: { id: string }) => person.id === "kaige");
assert(restoreGreatWinResponse.ok && kaigeAfterRestoredWin.winProgress === 1, "去掉后应可重新记入第一胜");

const secondGreatWinResponse = await fetch("http://localhost:3002/api/admin/people/kaige/win", {
  method: "POST",
  headers: { "content-type": "application/json", cookie },
  body: JSON.stringify({ note: "大圆满第二胜" })
});
const secondGreatWin = await secondGreatWinResponse.json();
const kaigeAfterSecondGreatWin = secondGreatWin.people.find((person: { id: string }) => person.id === "kaige");
assert(kaigeAfterSecondGreatWin.realmRank === 18, "大圆满第二胜应进入下一大境界");
assert(kaigeAfterSecondGreatWin.winProgress === 0, "进入下一大境界后进度应清零");

const dashboardResponse = await fetch("http://localhost:3002/api/admin/dashboard", {
  headers: { cookie }
});
const dashboard = await dashboardResponse.json();
assert(dashboardResponse.ok, "后台卷宗应可读取");
assert(dashboard.events.length === 5, "所有真实境界变化都应生成历史");

db.prepare("UPDATE people SET avatar_url = '/uploads/keep-avatar.jpg', visible = 0, win_progress = 1 WHERE id = 'yangge'").run();
const resetResponse = await fetch("http://localhost:3002/api/admin/people/yangge/reset", {
  method: "POST",
  headers: { cookie }
});
const resetResult = await resetResponse.json();
assert(resetResponse.ok, "人物重置应成功");
const resetYangge = resetResult.people.find((person: { id: string }) => person.id === "yangge");
assert(resetYangge.name === "杨哥", "重置应保留姓名");
assert(resetYangge.avatarUrl === "/uploads/keep-avatar.jpg", "重置应保留头像");
assert(resetYangge.realmRank === 1, "重置后应回到炼气一层");
assert(resetYangge.winProgress === 0, "重置后胜场应清零");
assert(resetYangge.totalPills === 0 && resetYangge.cyclePills === 0, "重置后丹药应清零");
assert(resetYangge.visible === true, "重置后应恢复前台展示");

const refeedResponse = await fetch("http://localhost:3002/api/feed", {
  method: "POST",
  headers: {
    "content-type": "application/json",
    "x-visitor-id": "test-visitor-0000000000002"
  },
  body: JSON.stringify({ personId: "yangge", requestId: crypto.randomUUID() })
});
assert(refeedResponse.ok, "人物重置后原游客应可重新投喂");

const clearHistoryResponse = await fetch("http://localhost:3002/api/admin/events", {
  method: "DELETE",
  headers: { cookie }
});
const clearHistoryResult = await clearHistoryResponse.json();
assert(clearHistoryResponse.ok, "一键清空历史应成功");
assert(clearHistoryResult.deletedCount === 4, "重置单人后应清空其余四条历史");
const clearedDashboardResponse = await fetch("http://localhost:3002/api/admin/dashboard", { headers: { cookie } });
const clearedDashboard = await clearedDashboardResponse.json();
assert(clearedDashboard.events.length === 0, "一键清空后历史应为空");
assert(clearedDashboard.people.find((person: { id: string }) => person.id === "kaige").realmRank === 18, "清空历史不应改变当前境界");

const passwordResponse = await fetch("http://localhost:3002/api/admin/password", {
  method: "PUT",
  headers: { "content-type": "application/json", cookie },
  body: JSON.stringify({ currentPassword: "fanlv123", newPassword: "fanlv1234" })
});
assert(passwordResponse.ok, "管理员应能修改自己的密码");

console.log(JSON.stringify({
  publicPeople: publicState.people.length,
  realmCount: realms.length,
  pillMilestoneRank: dongzhu.realmRank,
  duplicateFeedStatus: duplicateResponse.status,
  backlashRank: yangge.realmRank,
  backlashCyclePills: yangge.cyclePills,
  pillCapRejected: fullFeedResponse.status === 400 && cappedAdminPillResponse.status === 400,
  winPromotionRank: kaige.realmRank,
  lateWinRank: kaigeAfterFirstLateWin.realmRank,
  greatFirstWinProgress: kaigeAfterFirstGreatWin.winProgress,
  greatRemovedWinProgress: kaigeAfterRemovedWin.winProgress,
  greatSecondWinRank: kaigeAfterSecondGreatWin.realmRank,
  eventCount: dashboard.events.length,
  resetPreservedIdentity: resetYangge.name === "杨哥" && Boolean(resetYangge.avatarUrl),
  resetReleasedFeed: refeedResponse.ok,
  clearedHistoryCount: clearHistoryResult.deletedCount,
  passwordChanged: passwordResponse.ok
}, null, 2));

db.close();
process.exit(0);
