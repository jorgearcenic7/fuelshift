import { useEffect, useState } from "react";
import { Icon } from "./view";

export const publicSite = "https://fuelshift.pages.dev/";

// La confirmación solo vive en este documento. Al volver a la pestaña se
// comprueba de nuevo y nunca se conserva una autorización en almacenamiento.
function useAccess() {
  const [state, setState] = useState<"checking" | "ready" | "denied">(
    "checking",
  );
  useEffect(() => {
    let active: AbortController | undefined;
    let expiry: number | undefined;
    const reset = () => {
      active?.abort();
      window.clearTimeout(expiry);
      setState(navigator.onLine ? "checking" : "denied");
    };
    const check = async () => {
      reset();
      if (document.hidden || !navigator.onLine) return;
      const controller = new AbortController();
      active = controller;
      const started = performance.now();
      const timeout = window.setTimeout(() => {
        controller.abort();
        setState("denied");
      }, 8000);
      try {
        const response = await fetch("/acceso", {
          method: "HEAD",
          credentials: "same-origin",
          mode: "same-origin",
          cache: "no-store",
          redirect: "error",
          referrerPolicy: "no-referrer",
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        const ttl = Number(response.headers.get("X-FuelShift-Session-Ttl"));
        const remaining = ttl * 1000 - (performance.now() - started);
        if (
          response.status !== 204 ||
          !Number.isSafeInteger(ttl) ||
          remaining <= 0
        ) {
          setState("denied");
          return;
        }
        setState("ready");
        expiry = window.setTimeout(
          () => setState("denied"),
          Math.min(remaining, 2147483647),
        );
      } catch {
        if (!controller.signal.aborted) setState("denied");
      } finally {
        window.clearTimeout(timeout);
      }
    };
    void check();
    document.addEventListener("visibilitychange", check);
    window.addEventListener("offline", reset);
    window.addEventListener("online", check);
    return () => {
      active?.abort();
      window.clearTimeout(expiry);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("offline", reset);
      window.removeEventListener("online", check);
    };
  }, []);
  return state;
}

export function PrivateEntry() {
  const access = useAccess();
  return (
    <main className="session entry">
      <a
        className="entry-brand"
        href={publicSite}
        aria-label="Volver a FuelShift"
      >
        <img src="/assets/logo.svg" alt="FuelShift" width="151" height="39" />
      </a>
      <h1>Acceso privado</h1>
      <nav aria-label="Navegación principal">
        <div className="entry-action">
          {access === "ready" ? (
            <a className="button primary" href="/">
              <Icon name="shield" /> Administración
            </a>
          ) : access === "checking" ? (
            <p role="status">Comprobando la sesión…</p>
          ) : (
            <div role="alert">
              <p>No se pudo verificar la sesión.</p>
              <a className="text-action" href="/acceso">
                Volver a identificarme
              </a>
            </div>
          )}
        </div>
        <div className="entry-links">
          <a href={publicSite}>Mapa</a>
          <a href={publicSite + "rutas/"}>Rutas</a>
          <a href={publicSite + "comparador/"}>Comparador</a>
          <a href={publicSite + "estadisticas/"}>Estadísticas</a>
        </div>
      </nav>
      <a className="text-action" href="/cdn-cgi/access/logout">
        <Icon name="logout" /> Cerrar sesión
      </a>
    </main>
  );
}
