import { CloseIcon } from "./icons";

// Filtros activos a la vista aunque el panel de filtros esté plegado: cada uno
// se quita por separado; «Limpiar filtros», en la cabecera, los quita todos.

export interface ActiveFilter {
  id: string;
  /** Texto visible: «Marca: REPSOL». */
  label: string;
}

export function ActiveFilters({
  filters,
  onClear,
}: {
  filters: readonly ActiveFilter[];
  onClear: (id: string) => void;
}) {
  if (filters.length === 0) return null;
  return (
    <div className="flex flex-col gap-1.5">
      <h3 id="active-filters-title" className="sr-only">
        Filtros activos
      </h3>
      <ul
        aria-labelledby="active-filters-title"
        className="flex min-w-0 flex-wrap gap-x-1.5"
      >
        {filters.map((filter) => (
          <li key={filter.id} className="max-w-full min-w-0">
            {/* Área táctil de 44 px; la pastilla visible es más baja. */}
            <button
              type="button"
              onClick={() => onClear(filter.id)}
              aria-label={`${filter.label}: quitar este filtro`}
              className="press group inline-flex min-h-11 max-w-full items-center"
            >
              <span className="bg-accent-soft text-accent-strong group-hover:bg-accent inline-flex max-w-full items-center gap-1.5 rounded-full py-1.5 pr-2 pl-3 text-[0.8125rem] font-bold transition-colors group-hover:text-white">
                <span className="min-w-0 truncate">{filter.label}</span>
                <CloseIcon className="size-3.5 shrink-0" />
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
