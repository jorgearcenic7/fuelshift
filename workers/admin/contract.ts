export const statuses = [
  "nueva",
  "en_revision",
  "corregida",
  "denegada",
] as const;
export type Status = (typeof statuses)[number];
export type Category = "idea" | "data-error" | "other";
export type Period = "24h" | "7d" | "30d";
export interface Suggestion {
  id: string;
  createdAt: number;
  updatedAt: number;
  category: Category;
  status: Status;
  excerpt: string;
}
export interface SuggestionDetail extends Suggestion {
  message: string;
  notes: string;
  draft: string;
  reason: string;
  version: number;
  hasEmail: boolean;
  hasContext: boolean;
  images: number;
}
export interface Changes {
  status: Status;
  notes: string;
  draft: string;
  reason: string;
  version: number;
}
export interface Search {
  q?: string;
  status?: Status;
  category?: Category;
  sort?: "newest" | "oldest" | "updated";
  page?: number;
}
export interface Inbox {
  counts: Record<Status, number>;
  recent: Suggestion[];
}
export interface List {
  items: Suggestion[];
  total: number;
  page: number;
  pageSize: number;
}
export interface Ranked {
  label: string;
  value: number;
}
export type Source<T> = { ok: true; data: T } | { ok: false; reason: string };
export interface Traffic {
  visits: number;
  views: number;
  trend: { date: string; visits: number; views: number }[];
}
export interface Analytics {
  period: Period;
  checkedAt: string;
  traffic: Source<Traffic>;
  pages: Source<Ranked[]>;
  countries: Source<Ranked[]>;
  devices: Source<Ranked[]>;
  browsers: Source<Ranked[]>;
  referrers: Source<Ranked[]>;
  vitals: Source<{
    lcpMs: number | null;
    inpMs: number | null;
    cls: number | null;
  }>;
  /** País de cada visita según el colector propio, sin aceptación previa. */
  visitCountries: Source<Ranked[]>;
  events: Source<
    { event: string; page: string; detail: string; count: number }[]
  >;
}
export type Health =
  | "operativo"
  | "preflight"
  | "degradado"
  | "error"
  | "desconocido";
export interface Service {
  name: string;
  state: Health;
  detail: string;
  url: string;
}
export interface Dataset extends Service {
  retrievedAt: string | null;
  publishedAt: string | null;
  count: number | null;
}
export interface System {
  checkedAt: string;
  fuels: Dataset;
  charging: Dataset;
  release: Source<{
    commit: string;
    version: string | null;
    publishedAt: string;
  }>;
  services: Service[];
}
