import { useEffect, useState } from "react";
import { RECENT_KEY, parseRecent, addRecent } from "@/data/recent-searches";

export function useRecentSearches() {
  const [entries, setEntries] = useState<string[]>([]);
  useEffect(() => {
    function refresh() {
      try {
        setEntries(parseRecent(localStorage.getItem(RECENT_KEY)));
      } catch {
        setEntries([]);
      }
    }
    refresh();
    window.addEventListener("storage", refresh);
    return () => window.removeEventListener("storage", refresh);
  }, []);
  function save(next: string[]) {
    setEntries(next);
    try {
      if (next.length) localStorage.setItem(RECENT_KEY, JSON.stringify(next));
      else localStorage.removeItem(RECENT_KEY);
    } catch {
      /* En memoria cuando el navegador bloquea el almacenamiento. */
    }
  }
  return {
    entries,
    remember: (label: string) => save(addRecent(entries, label)),
    remove: (label: string) => save(entries.filter((x) => x !== label)),
    clear: () => save([]),
  };
}

export function RecentSearches({
  recent,
  onRepeat,
}: {
  recent: ReturnType<typeof useRecentSearches>;
  onRepeat: (value: string) => void;
}) {
  if (!recent.entries.length) return null;
  return (
    <details className="text-ink-2 text-sm">
      <summary className="cursor-pointer font-bold">
        Búsquedas recientes
      </summary>
      <ul>
        {recent.entries.map((label) => (
          <li className="flex items-center justify-between gap-2" key={label}>
            <button
              type="button"
              className="press text-accent min-h-11 text-left font-semibold break-words"
              onClick={() => onRepeat(label)}
            >
              {label}
            </button>
            <button
              type="button"
              className="press min-h-11 shrink-0 text-xs"
              aria-label={"Eliminar búsqueda " + label}
              onClick={() => recent.remove(label)}
            >
              Eliminar
            </button>
          </li>
        ))}
      </ul>
      <button className="link-action" type="button" onClick={recent.clear}>
        Borrar historial
      </button>
    </details>
  );
}
