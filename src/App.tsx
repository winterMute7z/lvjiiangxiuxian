import {
  BookOpen,
  ChevronRight,
  CircleAlert,
  Clock3,
  Flame,
  History,
  Medal,
  Sparkles,
  X
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api, ApiError } from "./api";
import type { Person, PublicState, Realm, RealmEvent } from "./types";

const emptyState: PublicState = {
  people: [],
  fedPersonId: null,
  recentEvents: [],
  updatedAt: new Date().toISOString()
};

const realmSnapshotKey = "fanlv-realm-snapshot";

function readRealmSnapshot() {
  try {
    return JSON.parse(localStorage.getItem(realmSnapshotKey) || "{}") as Record<string, number>;
  } catch {
    return {};
  }
}

function writeRealmSnapshot(snapshot: Record<string, number>) {
  localStorage.setItem(realmSnapshotKey, JSON.stringify(snapshot));
}

function summarizeRealmChanges(
  people: Person[],
  realms: Realm[],
  snapshot: Record<string, number>
) {
  const realmByRank = new Map(realms.map((realm) => [realm.rank, realm]));
  const summaries: RealmEvent[] = [];
  const nextSnapshot = { ...snapshot };

  people.forEach((person) => {
    const previousRank = snapshot[person.id];
    if (typeof previousRank !== "number" || previousRank === person.realmRank) {
      nextSnapshot[person.id] = person.realmRank;
      return;
    }

    const previousRealm = realmByRank.get(previousRank);
    const stepCount = Math.abs(person.realmRank - previousRank);
    summaries.push({
      id: `summary-${person.id}-${previousRank}-${person.realmRank}`,
      personId: person.id,
      personName: person.name,
      fromRank: previousRank,
      toRank: person.realmRank,
      eventType: person.realmRank > previousRank ? "promotion" : "demotion",
      source: "snapshot",
      note: stepCount > 1 ? `自上次相见，境界已变动${stepCount}重` : null,
      happenedAt: person.updatedAt,
      animationExpiresAt: null,
      fromRealm: previousRealm?.label || `第${previousRank}重境界`,
      toRealm: person.realm.label,
      toTheme: person.realm.theme,
      isSummary: true
    });
  });

  writeRealmSnapshot(nextSnapshot);
  return summaries;
}

export function App() {
  const [state, setState] = useState<PublicState>(emptyState);
  const [realms, setRealms] = useState<Realm[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [selectedPerson, setSelectedPerson] = useState<Person | null>(null);
  const [showRealmGuide, setShowRealmGuide] = useState(false);
  const [eventQueue, setEventQueue] = useState<RealmEvent[]>([]);
  const [activeEvent, setActiveEvent] = useState<RealmEvent | null>(null);
  const [feedingId, setFeedingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setError(null);
      const [publicState, realmList] = await Promise.all([
        api<PublicState>("/api/public"),
        api<Realm[]>("/api/realms")
      ]);
      setState(publicState);
      setRealms(realmList);

      const snapshot = readRealmSnapshot();
      const firstVisit = Object.keys(snapshot).length === 0;
      if (firstVisit) {
        writeRealmSnapshot(Object.fromEntries(
          publicState.people.map((person) => [person.id, person.realmRank])
        ));
      } else {
        const summaries = summarizeRealmChanges(publicState.people, realmList, snapshot);
        setEventQueue(summaries.slice(1));
        setActiveEvent(summaries[0] || null);
      }
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "宗门卷宗加载失败");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 3400);
    return () => window.clearTimeout(timer);
  }, [toast]);

  function closeEvent() {
    if (activeEvent?.isSummary) {
      const snapshot = readRealmSnapshot();
      snapshot[activeEvent.personId] = activeEvent.toRank;
      writeRealmSnapshot(snapshot);
    }
    const [next, ...rest] = eventQueue;
    setActiveEvent(next || null);
    setEventQueue(rest);
  }

  async function feed(person: Person) {
    if (state.fedPersonId || feedingId || person.pillFull) return;
    setFeedingId(person.id);
    try {
      const result = await api<{
        message: string;
        fedPersonId: string;
        people: Person[];
        eventType?: string | null;
      }>("/api/feed", {
        method: "POST",
        body: JSON.stringify({ personId: person.id, requestId: crypto.randomUUID() })
      });
      setState((current) => ({
        ...current,
        people: result.people,
        fedPersonId: result.fedPersonId,
        updatedAt: new Date().toISOString()
      }));
      setToast(result.eventType ? `${person.name}境界有变，且看榜中风云` : result.message);
    } catch (feedError) {
      if (feedError instanceof ApiError && feedError.status === 409) {
        const fedPersonId = String(feedError.payload.fedPersonId || "");
        setState((current) => ({ ...current, fedPersonId }));
      }
      setToast(feedError instanceof Error ? feedError.message : "投喂未成");
    } finally {
      setFeedingId(null);
    }
  }

  const fedPerson = useMemo(
    () => state.people.find((person) => person.id === state.fedPersonId),
    [state.fedPersonId, state.people]
  );

  return (
    <main className="site-shell">
      <div className="mountain-backdrop" aria-hidden="true" />
      <header className="site-header">
        <div className="brand-mark" aria-hidden="true">凡驴</div>
        <div className="brand-copy">
          <p>驳世宗 · 境界录</p>
          <h1>凡驴修仙传</h1>
        </div>
      </header>

      <section className="ranking-intro" aria-labelledby="ranking-title">
        <div>
          <span className="section-kicker">三席问道</span>
          <h2 id="ranking-title">境界榜</h2>
        </div>
        <div className="updated-time">
          <Clock3 size={15} />
          <time>{formatDate(state.updatedAt)}</time>
        </div>
      </section>

      {error && (
        <div className="error-banner" role="alert">
          <CircleAlert size={18} />
          <span>{error}</span>
          <button onClick={() => void load()}>重试</button>
        </div>
      )}

      <section className="leaderboard" aria-busy={loading}>
        {loading
          ? [1, 2, 3].map((item) => <div className="cultivator-card skeleton" key={item} />)
          : state.people.map((person) => (
              <CultivatorCard
                key={person.id}
                person={person}
                fedPerson={fedPerson}
                feeding={feedingId === person.id}
                onFeed={() => void feed(person)}
                onHistory={() => setSelectedPerson(person)}
              />
            ))}
      </section>

      <section className="latest-section" aria-labelledby="latest-title">
        <div className="section-heading-row">
          <div>
            <span className="section-kicker">宗门纪事</span>
            <h2 id="latest-title">近日风云</h2>
          </div>
          <button className="text-button" onClick={() => setShowRealmGuide(true)}>
            <BookOpen size={17} />
            境界谱
          </button>
        </div>
        <div className="event-strip">
          {state.recentEvents.length ? (
            [...state.recentEvents].reverse().slice(0, 4).map((event) => (
              <button className="event-entry" key={event.id} onClick={() => setActiveEvent(event)}>
                <span className={`event-dot ${event.eventType}`} />
                <span>
                  <strong>{event.personName}</strong>
                  {event.eventType === "demotion" ? " 丹力反噬" : " 已然破境"}
                </span>
                <small>{event.toRealm}</small>
                <ChevronRight size={17} />
              </button>
            ))
          ) : (
            <div className="empty-history">
              <Flame size={20} />
              <span>山中无岁月，近日尚无破境之事</span>
            </div>
          )}
        </div>
      </section>

      <footer className="site-footer">
        <span>凡心未泯，驴道长存</span>
        <span className="seal-small">驳世宗</span>
      </footer>

      {toast && <div className="toast" role="status">{toast}</div>}
      {selectedPerson && (
        <TimelineModal person={selectedPerson} onClose={() => setSelectedPerson(null)} />
      )}
      {showRealmGuide && <RealmGuide realms={realms} onClose={() => setShowRealmGuide(false)} />}
      {activeEvent && <BreakthroughOverlay event={activeEvent} onClose={closeEvent} />}
    </main>
  );
}

function CultivatorCard({
  person,
  fedPerson,
  feeding,
  onFeed,
  onHistory
}: {
  person: Person;
  fedPerson?: Person;
  feeding: boolean;
  onFeed: () => void;
  onHistory: () => void;
}) {
  const pillFull = person.pillFull || person.totalPills >= 150;
  const disabled = Boolean(fedPerson) || feeding || pillFull;
  const isImmortal = person.realmRank === 30;
  const needsWinStreak = person.realm.winsToNext === 2;
  const seatLabel = ["首席", "次席", "末席"][person.position - 1] || `第 ${person.position} 席`;
  return (
    <article className={`cultivator-card theme-${person.realm.theme} rank-${person.position}${isImmortal ? " is-immortal" : ""}${needsWinStreak ? " has-win-progress" : ""}`}>
      <div className="rank-ribbon">
        <Medal size={17} />
        <span>{seatLabel}</span>
      </div>
      <div className="portrait-frame">
        {person.avatarUrl ? (
          <img src={person.avatarUrl} alt={`${person.name}头像`} />
        ) : (
          <span>{person.name.slice(0, 1)}</span>
        )}
      </div>
      <div className="person-title">
        <span>{person.realm.title}</span>
        <h3>{person.name}</h3>
      </div>
      <div className="realm-name">
        <span className="realm-line" />
        <strong>{person.realm.label}</strong>
        <span className="realm-line" />
      </div>
      {needsWinStreak && (
        <div className="win-breakthrough-progress" aria-label={`破境需二连胜，当前 ${person.winProgress} 胜`}>
          <div><span>破境需二连胜</span><strong>{person.winProgress}/2</strong></div>
          <div className="win-progress-track">
            <span style={{ width: `${(person.winProgress / 2) * 100}%` }} />
            <i />
          </div>
        </div>
      )}
      <div className="card-footer">
        {!isImmortal && (
          <>
            <div className="pill-ledger">
              <div className="pill-total">
                <span>合欢补阳丹</span>
                <strong>{person.totalPills}</strong>
                <small>枚</small>
              </div>
              <div className="progress-track" aria-label={`本轮丹药 ${person.cyclePills} / 150`}>
                <span style={{ width: `${(person.cyclePills / 150) * 100}%` }} />
                {[30, 60, 90, 120].map((milestone) => (
                  <i key={milestone} style={{ left: `${(milestone / 150) * 100}%` }} />
                ))}
              </div>
              <p>
                {pillFull ? "丹药已达上限" : <>距下次{person.milestoneType}尚差 <b>{person.pillsUntilMilestone}</b> 枚</>}
              </p>
            </div>
            <button className="feed-button" disabled={disabled} onClick={onFeed}>
              <Sparkles size={17} />
              {feeding
                ? "丹炉运转中"
                : pillFull
                  ? `${person.name}已被塞满，不可赐丹`
                : fedPerson
                    ? fedPerson.id === person.id
                      ? "此丹已赠予他"
                      : `丹缘已归${fedPerson.name}`
                    : "赐下一枚合欢补阳丹"}
            </button>
          </>
        )}
        <button className="history-button" onClick={onHistory}>
          <History size={16} />
          查看修炼历程
        </button>
      </div>
    </article>
  );
}

function TimelineModal({ person, onClose }: { person: Person; onClose: () => void }) {
  const [events, setEvents] = useState<RealmEvent[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api<RealmEvent[]>(`/api/people/${person.id}/events`)
      .then(setEvents)
      .finally(() => setLoading(false));
  }, [person.id]);

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={onClose}>
      <section className="modal-sheet timeline-sheet" role="dialog" aria-modal="true" aria-label={`${person.name}修炼历程`} onMouseDown={(event) => event.stopPropagation()}>
        <button className="icon-button modal-close" onClick={onClose} title="关闭" aria-label="关闭">
          <X size={19} />
        </button>
        <span className="section-kicker">修炼历程</span>
        <h2>{person.name}</h2>
        <p className="modal-realm">{person.realm.title} · {person.realm.label}</p>
        <div className="timeline">
          {loading ? (
            <div className="empty-history">卷宗展开中</div>
          ) : events.length ? (
            events.map((event) => (
              <article className="timeline-item" key={event.id}>
                <span className={`timeline-mark ${event.eventType}`} />
                <time>{formatDate(event.happenedAt, true)}</time>
                <strong>{event.eventType === "demotion" ? "境界跌落" : event.eventType === "initialization" ? "入宗建册" : "破境"}</strong>
                <p>{event.fromRealm === event.toRealm ? event.toRealm : `${event.fromRealm} → ${event.toRealm}`}</p>
                {event.note && <small>{event.note}</small>}
              </article>
            ))
          ) : (
            <div className="empty-history">尚无修炼记录</div>
          )}
        </div>
      </section>
    </div>
  );
}

function RealmGuide({ realms, onClose }: { realms: Realm[]; onClose: () => void }) {
  const groups = useMemo(() => {
    const result = new Map<string, Realm[]>();
    realms.forEach((realm) => result.set(realm.major, [...(result.get(realm.major) || []), realm]));
    return [...result.entries()];
  }, [realms]);

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={onClose}>
      <section className="modal-sheet realm-guide" role="dialog" aria-modal="true" aria-label="境界谱" onMouseDown={(event) => event.stopPropagation()}>
        <button className="icon-button modal-close" onClick={onClose} title="关闭" aria-label="关闭"><X size={19} /></button>
        <span className="section-kicker">驳世宗秘卷</span>
        <h2>境界谱</h2>
        <div className="realm-groups">
          {groups.map(([major, stages]) => (
            <div className={`realm-group theme-${stages[0].theme}`} key={major}>
              <span>{[...new Set(stages.map((stage) => stage.title))].join(" · ")}</span>
              <h3>{major}</h3>
              <p>{stages.map((stage) => stage.minor).filter(Boolean).join(" · ") || "至高唯一境"}</p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

function BreakthroughOverlay({ event, onClose }: { event: RealmEvent; onClose: () => void }) {
  const isDemotion = event.eventType === "demotion";
  return (
    <div
      className={`breakthrough-overlay theme-${event.toTheme} ${isDemotion ? "is-demotion" : "is-promotion"}`}
      role="dialog"
      aria-modal="true"
      aria-label="境界变动，点击任意位置关闭"
      tabIndex={0}
      onClick={onClose}
      onKeyDown={(keyboardEvent) => {
        if (["Enter", " ", "Escape"].includes(keyboardEvent.key)) onClose();
      }}
    >
      <div className="ink-cloud cloud-one" />
      <div className="ink-cloud cloud-two" />
      <div className="breakthrough-content">
        <span className="event-eyebrow">{isDemotion ? "丹力反噬" : "天地有感"}</span>
        <h2>{event.personName}</h2>
        <p>{isDemotion ? "灵台震荡，境界跌落" : "心关已破，再进一步"}</p>
        <strong>{event.toRealm}</strong>
        {event.note && <small>{event.note}</small>}
      </div>
    </div>
  );
}

function formatDate(value: string, detailed = false) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "时间未载";
  return new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    month: "2-digit",
    day: "2-digit",
    ...(detailed ? { year: "numeric", hour: "2-digit", minute: "2-digit" } : { hour: "2-digit", minute: "2-digit" })
  }).format(date);
}
