/** Orden alfabético español, equivalente a `a.localeCompare(b, "es")`. */
export const compareSpanish = new Intl.Collator("es").compare;

/**
 * Puesto alfabético de cada nombre distinto. Ordenar miles de instalaciones por
 * nombre compara textos cientos de miles de veces; con el puesto calculado una
 * vez, cada comparación es una resta. Dos nombres equivalentes lo comparten.
 */
function spanishRanks(names: Iterable<string>): ReadonlyMap<string, number> {
  const ranks = new Map<string, number>();
  let rank = 0;
  let previous: string | null = null;
  for (const name of [...new Set(names)].sort(compareSpanish)) {
    if (previous !== null && compareSpanish(previous, name) !== 0) rank += 1;
    ranks.set(name, rank);
    previous = name;
  }
  return ranks;
}

/**
 * Puestos de una lista de instalaciones, recordados mientras exista la lista:
 * filtrar o buscar sobre los mismos datos no vuelve a calcularlos.
 */
export function createRankCache<T>(nameOf: (item: T) => string) {
  const cache = new WeakMap<readonly T[], ReadonlyMap<string, number>>();
  return (items: readonly T[]): ((item: T) => number) => {
    let ranks = cache.get(items);
    if (!ranks) {
      ranks = spanishRanks(items.map(nameOf));
      cache.set(items, ranks);
    }
    const known = ranks;
    return (item) => known.get(nameOf(item)) ?? 0;
  };
}
