import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { statuses, type Period, type Status } from "../contract";
import { AnalyticsPage } from "./analytics";
import { PrivateEntry, publicSite } from "./entry";
import { InboxPage } from "./inbox";
import { Overview } from "./overview";
import { SystemPage } from "./system";
import { Icon } from "./view";

const sections = {
  resumen: "Resumen",
  sugerencias: "Sugerencias",
  analitica: "Analítica",
  sistema: "Sistema",
} as const;
type Section = keyof typeof sections;

function subscribe(callback: () => void) {
  window.addEventListener("hashchange", callback);
  return () => window.removeEventListener("hashchange", callback);
}

function route(hash: string) {
  const [path, query] = hash.slice(1).split("?");
  const [first, selected] = path.split("/");
  const section: Section = Object.hasOwn(sections, first)
    ? (first as Section)
    : "resumen";
  const params = new URLSearchParams(query);
  const state = params.get("estado");
  const period = params.get("periodo");
  return {
    section,
    id: section === "sugerencias" && selected ? selected : undefined,
    status: statuses.includes(state as Status) ? (state as Status) : undefined,
    period: period === "24h" || period === "30d" ? period : ("7d" as Period),
  };
}

function Admin() {
  const entry = window.location.pathname === "/acceso";
  const hash = useSyncExternalStore(subscribe, () => window.location.hash);
  const { section, id, status, period } = route(hash);
  const page = id ? "Detalle de la sugerencia" : sections[section];
  const lastView = useRef({ section, id });
  const [dark, setDark] = useState(
    () => window.matchMedia("(prefers-color-scheme: dark)").matches,
  );
  const [denied, setDenied] = useState(false);
  useEffect(() => {
    const revoke = () => setDenied(true);
    window.addEventListener("admin-access-denied", revoke);
    return () => window.removeEventListener("admin-access-denied", revoke);
  }, []);

  useEffect(() => {
    document.title = entry
      ? "Acceso privado · FuelShift"
      : `${page} · Administración de FuelShift`;
    if (lastView.current.section !== section || lastView.current.id !== id) {
      document.getElementById("page-title")?.focus({ preventScroll: true });
      window.scrollTo({ top: 0 });
    }
    lastView.current = { section, id };
  }, [page, section, id, entry]);

  if (entry)
    return (
      <div data-theme={dark ? "dark" : "light"}>
        <PrivateEntry />
      </div>
    );

  if (denied)
    return (
      <main className="session" data-theme={dark ? "dark" : "light"}>
        <h1>Acceso restringido</h1>
        <p>
          Vuelve a identificarte con la cuenta autorizada para consultar el
          panel.
        </p>
        <a className="button primary" href="/">
          Abrir la sesión
        </a>
        <a className="text-action" href={publicSite}>
          Volver a FuelShift
        </a>
      </main>
    );

  return (
    <div className="admin" data-theme={dark ? "dark" : "light"}>
      <a
        className="skip"
        href="#contenido"
        onClick={(event) => {
          event.preventDefault();
          document.getElementById("contenido")?.focus();
        }}
      >
        Saltar al contenido
      </a>
      <aside className="side">
        <div className="brand">
          <a href="#resumen" aria-label="FuelShift, resumen">
            <img
              src="/assets/logo.svg"
              alt="FuelShift"
              width="151"
              height="39"
            />
          </a>
          <span>Administración</span>
        </div>
        <nav className="navigation" aria-label="Secciones de administración">
          {(Object.keys(sections) as Section[]).map((name) => (
            <a
              key={name}
              href={`#${name}`}
              aria-current={section === name ? "page" : undefined}
            >
              <Icon name={name} />
              <span>{sections[name]}</span>
            </a>
          ))}
        </nav>
        <div className="account">
          <a
            href={publicSite}
            title="Volver a FuelShift"
            aria-label="Volver a FuelShift"
          >
            <Icon name="back" />
            <span>Volver a FuelShift</span>
          </a>
          <button
            type="button"
            onClick={() => setDark(!dark)}
            title={dark ? "Activar modo claro" : "Activar modo oscuro"}
            aria-label={dark ? "Activar modo claro" : "Activar modo oscuro"}
          >
            <Icon name={dark ? "sun" : "moon"} />
            <span>{dark ? "Modo claro" : "Modo oscuro"}</span>
          </button>
          <a
            href="/cdn-cgi/access/logout"
            title="Cerrar sesión"
            aria-label="Cerrar sesión"
          >
            <Icon name="logout" />
            <span>Cerrar sesión</span>
          </a>
        </div>
      </aside>
      <main id="contenido" tabIndex={-1} className="workspace">
        {section === "resumen" && <Overview />}
        {section === "sugerencias" && (
          <InboxPage
            key={status ?? "todos"}
            selected={id}
            initialStatus={status}
          />
        )}
        {section === "analitica" && <AnalyticsPage period={period} />}
        {section === "sistema" && <SystemPage />}
      </main>
    </div>
  );
}

const root = createRoot(document.getElementById("root")!);
root.render(<Admin />);
// Une la vuelta desde otra página a una comprobación nueva de Access.
window.addEventListener("pagehide", () => root.unmount(), { once: true });
window.addEventListener("pageshow", (event) => {
  if (event.persisted) window.location.reload();
});
