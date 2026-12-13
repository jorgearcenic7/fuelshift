import type { SearchSuggestion, SuggestionKind } from "@/domain/search";

import { BoltIcon, BuildingIcon, FuelPumpIcon, PinIcon } from "./icons";

// Coincidencias locales del buscador: municipios, provincias, marcas y
// operadores de los datos ya cargados. Se distinguen de las direcciones del
// servicio externo, que solo se consultan con Intro o «Buscar».

const KIND_LABELS: Record<SuggestionKind, string> = {
  municipality: "Municipio",
  province: "Provincia",
  brand: "Marca de gasolineras",
  operator: "Operador de recarga",
};

const KIND_ACTION: Record<SuggestionKind, string> = {
  municipality: "ver en el mapa",
  province: "ver en el mapa",
  brand: "filtrar por marca",
  operator: "filtrar por operador",
};

function KindIcon({ kind }: { kind: SuggestionKind }) {
  const className = "text-muted size-4 shrink-0";
  if (kind === "brand") return <FuelPumpIcon className={className} />;
  if (kind === "operator") return <BoltIcon className={className} />;
  if (kind === "province") return <BuildingIcon className={className} />;
  return <PinIcon className={className} />;
}

export function SearchSuggestions({
  suggestions,
  onChoose,
}: {
  suggestions: readonly SearchSuggestion[];
  onChoose: (suggestion: SearchSuggestion) => void;
}) {
  if (suggestions.length === 0) return null;
  return (
    <div className="-mt-1 flex flex-col gap-1">
      <h3
        id="local-suggestions-title"
        className="text-muted text-[0.75rem] font-bold"
      >
        Coincidencias en los datos de FuelShift
      </h3>
      <ul aria-labelledby="local-suggestions-title" className="-mx-2.5">
        {suggestions.map((suggestion) => (
          <li
            key={`${suggestion.kind}-${suggestion.label}-${suggestion.detail}`}
          >
            <button
              type="button"
              onClick={() => onChoose(suggestion)}
              className="station-row flex min-h-11 w-full items-center gap-2.5 rounded-xl px-2.5 py-1.5 text-left"
            >
              <KindIcon kind={suggestion.kind} />
              <span className="min-w-0 flex-1">
                <span className="text-ink block truncate text-[0.875rem] font-bold">
                  {suggestion.label}
                </span>
                <span className="text-muted block truncate text-[0.75rem]">
                  {KIND_LABELS[suggestion.kind]}
                  {suggestion.detail ? `, ${suggestion.detail}` : ""}
                  <span className="sr-only">
                    : {KIND_ACTION[suggestion.kind]}
                  </span>
                </span>
              </span>
              <span className="num text-muted shrink-0 text-[0.75rem] font-bold">
                {suggestion.count.toLocaleString("es-ES")}
                <span className="sr-only">
                  {suggestion.count === 1 ? " instalación" : " instalaciones"}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
