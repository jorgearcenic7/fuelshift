import type { ReactNode } from "react";
import type { Category, Health, Source, Status, Suggestion } from "../contract";
import { FEEDBACK_CATEGORY_LABELS } from "../../../src/domain/feedback";
import type { Load } from "./api";

export const statusLabels: Record<Status, string> = {
  nueva: "Nueva",
  en_revision: "En revisión",
  corregida: "Corregida",
  denegada: "Denegada",
};
export const categoryLabels: Record<Category, string> =
  FEEDBACK_CATEGORY_LABELS;
const healthLabels: Record<Health, string> = {
  operativo: "Operativo",
  preflight: "CORS verificado",
  degradado: "Degradado",
  error: "Error",
  desconocido: "Desconocido",
};
const integer = new Intl.NumberFormat("es-ES", { maximumFractionDigits: 0 });
const decimal = new Intl.NumberFormat("es-ES", { maximumFractionDigits: 2 });
const when = new Intl.DateTimeFormat("es-ES", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Europe/Madrid",
});
export const number = (n: number) => integer.format(n);
export const fraction = (n: number) => decimal.format(n);
export function dateTime(value: number | string | null) {
  if (value === null) return "Sin fecha disponible";
  const date = new Date(value);
  return Number.isFinite(date.getTime())
    ? when.format(date)
    : "Sin fecha disponible";
}
export function Time({ value }: { value: number | string | null }) {
  const date = value === null ? null : new Date(value);
  return date && Number.isFinite(date.getTime()) ? (
    <time dateTime={date.toISOString()} title="Hora de Madrid">
      {dateTime(value)}
    </time>
  ) : (
    <span>Sin fecha disponible</span>
  );
}

const paths = {
  shield: "M12 3 4 6v5c0 5 3 8 8 10 5-2 8-5 8-10V6l-8-3Z M9 12l2 2 4-4",
  resumen: "M3 3h7v8H3z M14 3h7v5h-7z M3 15h7v6H3z M14 12h7v9h-7z",
  sugerencias: "M4 4h16v13H9l-5 4z M8 8h8 M8 12h5",
  analitica: "M3 3v18h18 M7 16v-4 M12 16V6 M17 16V9",
  sistema: "M4 4h16v6H4z M4 14h16v6H4z M7 7h1 M7 17h1",
  sun: "M12 2v2 M12 20v2 M2 12h2 M20 12h2 M5 5l1.5 1.5 M17.5 17.5L19 19 M19 5l-1.5 1.5 M6.5 17.5L5 19 M16.5 12a4.5 4.5 0 1 1-9 0 4.5 4.5 0 1 1 9 0z",
  moon: "M20.5 14.5A8.5 8.5 0 0 1 9.5 3.5a8.6 8.6 0 1 0 11 11z",
  logout: "M10 4H4v16h6 M9 12h12 M16 7l5 5-5 5",
  arrow: "M5 12h14 M13 6l6 6-6 6",
  back: "M19 12H5 M11 6l-6 6 6 6",
  refresh:
    "M20 5v5h-5 M4 19v-5h5 M19.7 9a8 8 0 0 0-13.4-3.1 M4.3 15a8 8 0 0 0 13.4 3.1",
  external: "M13 4h7v7 M20 4l-10 10 M10 5H5v14h14v-5",
  search: "M16.5 10a6.5 6.5 0 1 1-13 0 6.5 6.5 0 1 1 13 0z M15 15l6 6",
  fuel: "M4 20V4h10v16 M2 20h14 M6 7h6v5H6z M14 8l3 2v6a2 2 0 1 0 4 0v-5l-3-4",
  charge: "M13 2l-8 12h6l-1 8 9-13h-7z",
  clock: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0z M12 7v5l3 2",
};
type IconName = keyof typeof paths;
export function Icon({ name }: { name: IconName }) {
  return (
    <svg
      className="icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d={paths[name]} />
    </svg>
  );
}
export function Badge({ value }: { value: Status | Health }) {
  return (
    <span className={`badge badge-${value}`}>
      <i aria-hidden="true" />
      {value in statusLabels
        ? statusLabels[value as Status]
        : healthLabels[value as Health]}
    </span>
  );
}

export function Pending() {
  return (
    <p className="notice" role="status">
      Cargando…
    </p>
  );
}
export function Problem({
  children,
  retry,
}: {
  children: ReactNode;
  retry?: () => void;
}) {
  return (
    <div className="notice problem" role="alert">
      <p>{children}</p>
      {retry && (
        <button className="text-action" type="button" onClick={retry}>
          Volver a intentar
        </button>
      )}
    </div>
  );
}
export function Empty({ children }: { children: ReactNode }) {
  return <p className="notice empty">{children}</p>;
}
export function Loaded<T>({
  load,
  children,
  retry,
}: {
  load: Load<T>;
  children: (data: T) => ReactNode;
  retry?: () => void;
}) {
  if (load.state === "loading") return <Pending />;
  if (load.state === "error")
    return <Problem retry={retry}>{load.message}</Problem>;
  return <>{children(load.data)}</>;
}
export function Available<T>({
  source,
  children,
}: {
  source: Source<T>;
  children: (data: T) => ReactNode;
}) {
  return source.ok ? (
    <>{children(source.data)}</>
  ) : (
    <p className="notice unavailable">{source.reason}</p>
  );
}
export function Heading({
  title,
  children,
}: {
  title: string;
  children?: ReactNode;
}) {
  return (
    <header className="page-head">
      <h1 id="page-title" tabIndex={-1}>
        {title}
      </h1>
      {children}
    </header>
  );
}
export function Refresh({ action }: { action: () => void }) {
  return (
    <button className="button secondary" onClick={action} type="button">
      <Icon name="refresh" />
      Actualizar
    </button>
  );
}
export function Panel({
  title,
  children,
  action,
  className = "",
}: {
  title: string;
  children: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <section className={`panel ${className}`} aria-label={title}>
      <div className="panel-heading">
        <h2>{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}
export function More({
  href,
  children,
}: {
  href: string;
  children: ReactNode;
}) {
  return (
    <a className="more" href={href}>
      {children}
      <Icon name="arrow" />
    </a>
  );
}
export function External({
  url,
  children,
}: {
  url: string;
  children: ReactNode;
}) {
  let link: URL;
  try {
    link = new URL(url);
  } catch {
    return null;
  }
  if (link.protocol !== "https:" || link.username || link.password) return null;
  return (
    <a className="more" href={link.href} rel="noreferrer" target="_blank">
      {children}
      <Icon name="external" />
      <span className="sr-only"> (se abre en otra pestaña)</span>
    </a>
  );
}
export function SuggestionLink({ item }: { item: Suggestion }) {
  return (
    <a
      className="suggestion-link"
      href={`#sugerencias/${encodeURIComponent(item.id)}`}
    >
      <div className="flex items-center justify-between gap-3">
        <strong>{categoryLabels[item.category]}</strong>
        <Badge value={item.status} />
      </div>
      <span className="excerpt">{item.excerpt}</span>
      <span className="metadata">
        <Time value={item.createdAt} />
      </span>
    </a>
  );
}
