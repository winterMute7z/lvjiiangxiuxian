import {
  ArrowLeft,
  BookMarked,
  Check,
  Eye,
  EyeOff,
  History,
  ImageUp,
  KeyRound,
  LogOut,
  Minus,
  Plus,
  RotateCcw,
  Save,
  Settings2,
  ShieldCheck,
  Sparkles,
  Trash2,
  Trophy,
  UsersRound,
  X
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api, ApiError } from "./api";
import type { AdminDashboard, Person, Realm, RealmEvent } from "./types";

type Tab = "people" | "history" | "realms";

export function AdminApp() {
  const [authenticated, setAuthenticated] = useState<boolean | null>(null);
  const [username, setUsername] = useState("");
  const [dashboard, setDashboard] = useState<AdminDashboard | null>(null);
  const [tab, setTab] = useState<Tab>("people");
  const [message, setMessage] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);

  const refresh = useCallback(async () => {
    const data = await api<AdminDashboard>("/api/admin/dashboard");
    setDashboard(data);
  }, []);

  useEffect(() => {
    api<{ username: string }>("/api/admin/me")
      .then((data) => {
        setUsername(data.username);
        setAuthenticated(true);
        return refresh();
      })
      .catch(() => setAuthenticated(false));
  }, [refresh]);

  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => setMessage(null), 3000);
    return () => window.clearTimeout(timer);
  }, [message]);

  if (authenticated === null) {
    return <div className="admin-loading">宗门阵法验明身份中</div>;
  }

  if (!authenticated) {
    return (
      <AdminLogin
        onSuccess={async (name) => {
          setUsername(name);
          setAuthenticated(true);
          await refresh();
        }}
      />
    );
  }

  async function logout() {
    await api("/api/admin/logout", { method: "POST" });
    setAuthenticated(false);
    setDashboard(null);
  }

  return (
    <main className="admin-shell">
      <header className="admin-header">
        <div className="admin-brand">
          <span className="admin-seal"><ShieldCheck size={20} /></span>
          <div>
            <p>凡驴修仙传</p>
            <h1>宗门内务</h1>
          </div>
        </div>
        <div className="admin-actions">
          <span className="admin-user">{username}</span>
          <button className="icon-button" onClick={() => setShowPassword(true)} title="修改密码" aria-label="修改密码"><KeyRound size={18} /></button>
          <a className="icon-button" href="/" title="返回境界榜" aria-label="返回境界榜"><ArrowLeft size={18} /></a>
          <button className="icon-button" onClick={() => void logout()} title="退出登录" aria-label="退出登录"><LogOut size={18} /></button>
        </div>
      </header>

      <nav className="admin-tabs" aria-label="后台栏目">
        <button className={tab === "people" ? "active" : ""} onClick={() => setTab("people")}><UsersRound size={17} />人物</button>
        <button className={tab === "history" ? "active" : ""} onClick={() => setTab("history")}><History size={17} />历史</button>
        <button className={tab === "realms" ? "active" : ""} onClick={() => setTab("realms")}><Settings2 size={17} />境界</button>
      </nav>

      <section className="admin-content">
        {!dashboard ? (
          <div className="admin-loading">卷宗调取中</div>
        ) : tab === "people" ? (
          <PeoplePanel dashboard={dashboard} refresh={refresh} notify={setMessage} />
        ) : tab === "history" ? (
          <HistoryPanel dashboard={dashboard} refresh={refresh} notify={setMessage} />
        ) : (
          <RealmsPanel dashboard={dashboard} refresh={refresh} notify={setMessage} />
        )}
      </section>
      {message && <div className="toast admin-toast">{message}</div>}
      {showPassword && <PasswordModal onClose={() => setShowPassword(false)} notify={setMessage} />}
    </main>
  );
}

function PasswordModal({ onClose, notify }: { onClose: () => void; notify: (message: string) => void }) {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (newPassword !== confirmPassword) {
      setError("两次输入的新密码不一致");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api("/api/admin/password", {
        method: "PUT",
        body: JSON.stringify({ currentPassword, newPassword })
      });
      notify("密码已更新，其他会话已退出");
      onClose();
    } catch (passwordError) {
      setError(passwordError instanceof Error ? passwordError.message : "密码修改失败");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={onClose}>
      <section className="modal-sheet password-sheet" role="dialog" aria-modal="true" aria-label="修改管理员密码" onMouseDown={(event) => event.stopPropagation()}>
        <button className="icon-button modal-close" onClick={onClose} title="关闭" aria-label="关闭"><X size={19} /></button>
        <span className="section-kicker">内务密令</span>
        <h2>修改密码</h2>
        <form onSubmit={submit}>
          <label><span>当前密码</span><input type="password" autoComplete="current-password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} required /></label>
          <label><span>新密码</span><input type="password" autoComplete="new-password" minLength={8} value={newPassword} onChange={(event) => setNewPassword(event.target.value)} required /></label>
          <label><span>确认新密码</span><input type="password" autoComplete="new-password" minLength={8} value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} required /></label>
          {error && <p className="form-error">{error}</p>}
          <button className="primary-admin-button" disabled={busy}><KeyRound size={17} />{busy ? "正在更新" : "更新密令"}</button>
        </form>
      </section>
    </div>
  );
}

function AdminLogin({ onSuccess }: { onSuccess: (username: string) => Promise<void> }) {
  const [username, setUsername] = useState("admin");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      await api("/api/admin/login", {
        method: "POST",
        body: JSON.stringify({ username, password })
      });
      await onSuccess(username);
    } catch (loginError) {
      setError(loginError instanceof Error ? loginError.message : "登录失败");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="login-shell">
      <a className="back-home" href="/"><ArrowLeft size={17} />返回境界榜</a>
      <section className="login-panel">
        <div className="login-seal">驳</div>
        <span className="section-kicker">宗门禁地</span>
        <h1>内务堂</h1>
        <form onSubmit={submit}>
          <label>
            <span>执事名号</span>
            <input autoComplete="username" value={username} onChange={(event) => setUsername(event.target.value)} />
          </label>
          <label>
            <span>通行密令</span>
            <input type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} />
          </label>
          {error && <p className="form-error">{error}</p>}
          <button className="primary-admin-button" disabled={submitting}>
            <ShieldCheck size={18} />
            {submitting ? "验明身份" : "进入内务堂"}
          </button>
        </form>
      </section>
    </main>
  );
}

function PeoplePanel({
  dashboard,
  refresh,
  notify
}: {
  dashboard: AdminDashboard;
  refresh: () => Promise<void>;
  notify: (message: string) => void;
}) {
  const [showAdd, setShowAdd] = useState(false);
  return (
    <>
      <div className="admin-section-head">
        <div><span>宗门名册</span><h2>人物管理</h2></div>
        <button className="admin-command" onClick={() => setShowAdd((value) => !value)}>
          {showAdd ? <X size={17} /> : <Plus size={17} />}{showAdd ? "取消" : "新增人物"}
        </button>
      </div>
      {showAdd && <AddPerson realms={dashboard.realms} refresh={refresh} notify={notify} />}
      <div className="admin-person-list">
        {dashboard.people.map((person) => (
          <PersonEditor key={person.id} person={person} realms={dashboard.realms} refresh={refresh} notify={notify} />
        ))}
      </div>
    </>
  );
}

function AddPerson({ realms, refresh, notify }: { realms: Realm[]; refresh: () => Promise<void>; notify: (message: string) => void }) {
  const [name, setName] = useState("");
  const [rank, setRank] = useState(1);
  async function add(event: React.FormEvent) {
    event.preventDefault();
    await api("/api/admin/people", { method: "POST", body: JSON.stringify({ name, realmRank: rank }) });
    setName("");
    await refresh();
    notify("人物已入宗");
  }
  return (
    <form className="add-person-bar" onSubmit={(event) => void add(event)}>
      <input placeholder="人物姓名" value={name} onChange={(event) => setName(event.target.value)} required />
      <select value={rank} onChange={(event) => setRank(Number(event.target.value))}>
        {realms.filter((realm) => realm.enabled !== false).map((realm) => <option value={realm.rank} key={realm.rank}>{realm.label}</option>)}
      </select>
      <button className="icon-button solid" title="确认新增" aria-label="确认新增"><Check size={18} /></button>
    </form>
  );
}

function PersonEditor({ person, realms, refresh, notify }: { person: Person; realms: Realm[]; refresh: () => Promise<void>; notify: (message: string) => void }) {
  const [name, setName] = useState(person.name);
  const [visible, setVisible] = useState(person.visible);
  const [realmRank, setRealmRank] = useState(person.realmRank);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setName(person.name);
    setVisible(person.visible);
    setRealmRank(person.realmRank);
  }, [person]);

  async function act(action: () => Promise<unknown>, success: string) {
    setBusy(true);
    try {
      await action();
      await refresh();
      notify(success);
    } catch (error) {
      notify(error instanceof Error ? error.message : "操作失败");
    } finally {
      setBusy(false);
    }
  }

  function uploadAvatar(file?: File) {
    if (!file) return;
    const form = new FormData();
    form.append("avatar", file);
    void act(() => api(`/api/admin/people/${person.id}/avatar`, { method: "POST", body: form }), "头像已更新");
  }

  return (
    <article className="person-editor">
      <div className="editor-identity">
        <div className="admin-avatar">
          {person.avatarUrl ? <img src={person.avatarUrl} alt="" /> : person.name.slice(0, 1)}
        </div>
        <div><span>第 {person.position} 席 · {person.realm.title}</span><strong>{person.realm.label}</strong></div>
      </div>
      <div className="editor-fields">
        <label><span>姓名</span><input value={name} onChange={(event) => setName(event.target.value)} /></label>
        <label><span>目标境界</span><select value={realmRank} onChange={(event) => setRealmRank(Number(event.target.value))}>{realms.filter((realm) => realm.enabled !== false).map((realm) => <option value={realm.rank} key={realm.rank}>{realm.label}</option>)}</select></label>
        <label className="visibility-toggle"><span>前台展示</span><button type="button" className={visible ? "on" : ""} onClick={() => setVisible((value) => !value)}>{visible ? <Eye size={17} /> : <EyeOff size={17} />}{visible ? "已展示" : "已隐藏"}</button></label>
      </div>
      <div className="editor-stats">
        <div><span>胜场进度</span><strong>{person.realm.winsToNext ? `${person.winProgress}/${person.realm.winsToNext}` : "圆满"}</strong></div>
        <div><span>丹药总量</span><strong>{person.totalPills}/150</strong></div>
        <div><span>丹槽状态</span><strong>{person.pillFull ? "已塞满" : "可赐丹"}</strong></div>
      </div>
      <div className="editor-actions">
        <button title="保存资料" disabled={busy} onClick={() => void act(() => api(`/api/admin/people/${person.id}`, { method: "PUT", body: JSON.stringify({ name, visible }) }), "人物资料已保存")}><Save size={17} />保存</button>
        <button title="应用目标境界" disabled={busy || realmRank === person.realmRank} onClick={() => void act(() => api(`/api/admin/people/${person.id}/realm`, { method: "POST", body: JSON.stringify({ realmRank, note: "管理员调整" }) }), "境界已调整")}><Sparkles size={17} />调境</button>
        <button title="记录一场胜利" disabled={busy} onClick={() => void act(() => api(`/api/admin/people/${person.id}/win`, { method: "POST", body: JSON.stringify({ note: "游戏获胜，修为精进" }) }), "胜利已记入卷宗")}><Trophy size={17} />记一胜</button>
        <button className="remove-win-button" title="去掉当前境界的一场胜利" disabled={busy || person.winProgress === 0} onClick={() => void act(() => api(`/api/admin/people/${person.id}/win`, { method: "DELETE" }), "已去掉一胜")}><Minus size={17} />去掉一胜</button>
        <button title="增加一枚丹药并结算" disabled={busy || person.pillFull} onClick={() => void act(() => api(`/api/admin/people/${person.id}/pills`, { method: "POST", body: JSON.stringify({ delta: 1, settle: true }) }), "丹药已增加")}><Plus size={17} />丹药</button>
        <button className="icon-only" title="扣除一枚丹药，不反向结算" disabled={busy || person.totalPills === 0} onClick={() => void act(() => api(`/api/admin/people/${person.id}/pills`, { method: "POST", body: JSON.stringify({ delta: -1, settle: false }) }), "丹药已扣除")}><Minus size={17} /></button>
        <label className="upload-button" title="上传头像"><ImageUp size={17} />头像<input type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => uploadAvatar(event.target.files?.[0])} /></label>
        <button className="reset-button" title="重置人物状态" disabled={busy} onClick={() => {
          if (window.confirm(`确认重置${person.name}？姓名和头像会保留，境界、胜场、丹药、历史和投喂记录将被清空。`)) {
            void act(() => api(`/api/admin/people/${person.id}/reset`, { method: "POST" }), "人物状态已重置");
          }
        }}><RotateCcw size={17} />重置</button>
        <button className="danger icon-only" title="删除人物" disabled={busy} onClick={() => {
          if (window.confirm(`确认将${person.name}移出前台名册？`)) void act(() => api(`/api/admin/people/${person.id}`, { method: "DELETE" }), "人物已移出名册");
        }}><Trash2 size={17} /></button>
      </div>
    </article>
  );
}

function HistoryPanel({ dashboard, refresh, notify }: { dashboard: AdminDashboard; refresh: () => Promise<void>; notify: (message: string) => void }) {
  const [filter, setFilter] = useState("all");
  const [clearing, setClearing] = useState(false);
  const events = useMemo(() => dashboard.events.filter((event) => filter === "all" || event.personId === filter), [dashboard.events, filter]);
  async function remove(event: RealmEvent) {
    if (!window.confirm("确认删除这条历史记录？人物当前境界不会改变。")) return;
    await api(`/api/admin/events/${event.id}`, { method: "DELETE" });
    await refresh();
    notify("历史记录已删除");
  }
  async function edit(event: RealmEvent) {
    const note = window.prompt("修改事件说明", event.note || "");
    if (note === null) return;
    await api(`/api/admin/events/${event.id}`, { method: "PUT", body: JSON.stringify({ note, happenedAt: event.happenedAt }) });
    await refresh();
    notify("历史记录已更新");
  }
  async function clearAll() {
    if (!window.confirm(`确认清空全部 ${dashboard.events.length} 条历史记录？人物当前境界和丹药不会改变。`)) return;
    setClearing(true);
    try {
      const result = await api<{ deletedCount: number }>("/api/admin/events", { method: "DELETE" });
      await refresh();
      notify(`已清空 ${result.deletedCount} 条历史记录`);
    } catch (error) {
      notify(error instanceof Error ? error.message : "清空失败");
    } finally {
      setClearing(false);
    }
  }
  return (
    <>
      <div className="admin-section-head">
        <div><span>境界留痕</span><h2>历史记录</h2></div>
        <div className="history-head-actions">
          <select value={filter} onChange={(event) => setFilter(event.target.value)}><option value="all">全部人物</option>{dashboard.people.map((person) => <option value={person.id} key={person.id}>{person.name}</option>)}</select>
          <button className="admin-command danger-command" disabled={clearing || dashboard.events.length === 0} onClick={() => void clearAll()}><Trash2 size={17} />{clearing ? "清空中" : "一键清空"}</button>
        </div>
      </div>
      <div className="admin-history-list">
        {events.map((event) => (
          <article className="admin-history-row" key={event.id}>
            <span className={`timeline-mark ${event.eventType}`} />
            <time>{formatAdminDate(event.happenedAt)}</time>
            <strong>{event.personName}</strong>
            <p>{event.fromRealm === event.toRealm ? event.toRealm : `${event.fromRealm} → ${event.toRealm}`}</p>
            <small>{event.note || "无说明"}</small>
            <div><button className="icon-button" title="编辑说明" onClick={() => void edit(event)}><BookMarked size={16} /></button><button className="icon-button danger" title="删除记录" onClick={() => void remove(event)}><Trash2 size={16} /></button></div>
          </article>
        ))}
        {!events.length && <div className="admin-empty">暂无历史记录</div>}
      </div>
    </>
  );
}

function RealmsPanel({ dashboard, refresh, notify }: { dashboard: AdminDashboard; refresh: () => Promise<void>; notify: (message: string) => void }) {
  return (
    <>
      <div className="admin-section-head"><div><span>三十重天</span><h2>境界配置</h2></div></div>
      <div className="realm-table-wrap">
        <table className="realm-table">
          <thead><tr><th>序</th><th>大境界</th><th>小境界</th><th>称号</th><th>晋升胜场</th><th>主题</th><th>启用</th><th /></tr></thead>
          <tbody>{dashboard.realms.map((realm) => <RealmEditorRow realm={realm} key={realm.rank} refresh={refresh} notify={notify} />)}</tbody>
        </table>
      </div>
    </>
  );
}

function RealmEditorRow({ realm, refresh, notify }: { realm: Realm; refresh: () => Promise<void>; notify: (message: string) => void }) {
  const [value, setValue] = useState(realm);
  useEffect(() => setValue(realm), [realm]);
  async function save() {
    try {
      await api(`/api/admin/realms/${realm.rank}`, { method: "PUT", body: JSON.stringify(value) });
      await refresh();
      notify(`${realm.label}配置已保存`);
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "保存失败");
    }
  }
  return (
    <tr>
      <td>{realm.rank}</td>
      <td><input value={value.major} onChange={(event) => setValue({ ...value, major: event.target.value })} /></td>
      <td><input value={value.minor || ""} onChange={(event) => setValue({ ...value, minor: event.target.value || null })} /></td>
      <td><input value={value.title} onChange={(event) => setValue({ ...value, title: event.target.value })} /></td>
      <td><input type="number" min="0" max="20" value={value.winsToNext} onChange={(event) => setValue({ ...value, winsToNext: Number(event.target.value) })} /></td>
      <td><input value={value.theme} onChange={(event) => setValue({ ...value, theme: event.target.value })} /></td>
      <td><input type="checkbox" checked={value.enabled !== false} onChange={(event) => setValue({ ...value, enabled: event.target.checked })} /></td>
      <td><button className="icon-button solid" title="保存境界" onClick={() => void save()}><Save size={16} /></button></td>
    </tr>
  );
}

function formatAdminDate(value: string) {
  return new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).format(new Date(value));
}
