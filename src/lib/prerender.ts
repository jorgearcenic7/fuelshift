// El navegador puede preparar una página antes de visitarla (reglas de
// especulación, components/layout/navigation-hints.tsx). Mientras tanto se
// ejecuta oculta: puede cargar datos, pero no contar como visita.

type PrerenderDocument = Document & { prerendering?: boolean };

export function isPrerendering(): boolean {
  return (
    typeof document !== "undefined" &&
    (document as PrerenderDocument).prerendering === true
  );
}

/** Ejecuta `callback` al mostrarse la página; ya, si se está viendo. */
export function onceVisited(callback: () => void): () => void {
  if (!isPrerendering()) {
    callback();
    return () => undefined;
  }
  document.addEventListener("prerenderingchange", callback, { once: true });
  return () => document.removeEventListener("prerenderingchange", callback);
}
