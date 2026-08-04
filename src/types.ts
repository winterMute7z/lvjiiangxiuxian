export type Realm = {
  rank: number;
  major: string;
  minor: string | null;
  label: string;
  title: string;
  winsToNext: number;
  theme: string;
  enabled?: boolean;
};

export type Person = {
  id: string;
  name: string;
  avatarUrl: string | null;
  realmRank: number;
  realm: Realm;
  winProgress: number;
  totalPills: number;
  cyclePills: number;
  pillFull: boolean;
  nextMilestone: number;
  pillsUntilMilestone: number;
  milestoneType: string;
  visible: boolean;
  updatedAt: string;
  position: number;
};

export type RealmEvent = {
  id: string;
  personId: string;
  personName: string;
  fromRank: number;
  toRank: number;
  eventType: "promotion" | "demotion" | "initialization";
  source: string;
  note: string | null;
  happenedAt: string;
  animationExpiresAt: string | null;
  fromRealm: string;
  toRealm: string;
  toTheme: string;
  isSummary?: boolean;
};

export type PublicState = {
  people: Person[];
  fedPersonId: string | null;
  recentEvents: RealmEvent[];
  updatedAt: string;
};

export type FeedRecord = {
  id: string;
  person_id: string;
  person_name: string;
  created_at: string;
};

export type AdminDashboard = {
  people: Person[];
  events: RealmEvent[];
  feeds: FeedRecord[];
  realms: Realm[];
};
