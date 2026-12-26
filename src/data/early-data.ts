// Descargas que empiezan con el HTML, antes de que llegue el JavaScript.
//
// Sin esto, los datos no se piden hasta descargar, compilar e hidratar la
// aplicación (segundos en un móvil). El script en línea lanza las mismas
// peticiones que harán los adaptadores y deja cada promesa por URL; el adaptador
// la recoge una sola vez con `takeEarlyJson`. No valida nada: el contrato se
// comprueba donde siempre. Si una falla, el adaptador repite la petición normal
// y es él quien informa del error.

const STORE = "__fuelshiftDatos";

type EarlyStore = Record<string, Promise<unknown> | undefined>;

/**
 * Script en línea de la portada. Prioridad baja: los datos no deben quitar red a
 * los estilos ni al JavaScript. Rutas no lo usa: allí se puede empezar a
 * escribir antes de tener los precios, y adelantarlos retrasaba el buscador.
 */
export const EARLY_DATA_SCRIPT = `(function(){var s=window.${STORE}={},n=function(){},g=function(u){var p=s[u]=fetch(u,{cache:"no-cache",priority:"low"}).then(function(r){if(!r.ok)throw new Error(String(r.status));return r.json()});p.catch(n);return p};g("/data/miteco/manifest.json").then(function(m){m.provinces.forEach(function(p){if(/^provinces\\/\\d{2}\\.json$/.test(p.file))g("/data/miteco/"+p.file)})}).catch(n);g("/data/recarga/index.json")})()`;

/** Respuesta adelantada de una URL, o `null` si no hay o ya se recogió. */
export function takeEarlyJson(url: string): Promise<unknown> | null {
  // `globalThis` y no `window`: el Worker del planificador eléctrico también lee
  // estos datos, y el compilador da por hecho que `window` existe.
  const store = (globalThis as { [STORE]?: EarlyStore })[STORE];
  const pending = store?.[url];
  if (!store || !pending) return null;
  delete store[url];
  return pending;
}
