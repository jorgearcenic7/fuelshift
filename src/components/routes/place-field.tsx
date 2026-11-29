import { useId, useRef, useState, type ReactNode } from "react";

import { CloseIcon, PinIcon, SearchIcon } from "@/components/map/icons";
import type { AddressSuggestion } from "@/data/road-routing/worker-client";
import { describeRefuelOutcome } from "@/domain/refuel/outcome";
import { RoutingError } from "@/domain/refuel/road-routing";
import { ROUTING_API_LIMITS } from "@/domain/refuel/routing-api";
import { placeLabel, type TripPlace } from "@/domain/routes/places";

// Campo compacto de salida o destino del planificador. Igual que en el panel
// del mapa, la consulta sale al pulsar «Buscar» o Intro, nunca al escribir:
// cada sugerencia gasta presupuesto del proveedor. La atribución de Geoapify
// acompaña a las sugerencias mientras se muestran.

type Phase =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "results"; suggestions: AddressSuggestion[] }
  | { status: "error"; message: string };

function errorMessage(error: unknown): string {
  if (error instanceof RoutingError) {
    if (error.kind === "invalid-request") return error.message;
    const notice = describeRefuelOutcome(
      { status: "error", error },
      "gasoline_95_e5",
      "detour",
    );
    if (notice) return notice.message;
  }
  return "No se ha podido buscar la dirección. Inténtalo más tarde.";
}

export function PlaceField({
  label,
  marker,
  value,
  onChange,
  search,
  disabled = false,
  action,
  onSuggestionsVisibleChange,
}: {
  /** Nombre accesible: «Salida» o «Destino». */
  label: string;
  /** Símbolo a la izquierda, igual que en el mapa. */
  marker: "origin" | "destination";
  value: TripPlace | null;
  onChange: (value: TripPlace | null) => void;
  /** `null` si el servicio de rutas está desactivado. */
  search: ((text: string) => Promise<AddressSuggestion[]>) | null;
  disabled?: boolean;
  /** Acción extra con el campo vacío (p. ej. «Usar mi ubicación»). */
  action?: ReactNode;
  /** Avisa de si hay sugerencias a la vista (la tarjeta muestra la atribución). */
  onSuggestionsVisibleChange?: (visible: boolean) => void;
}) {
  const id = useId();
  const [text, setText] = useState("");
  const [phase, setPhaseState] = useState<Phase>({ status: "idle" });
  function setPhase(next: Phase) {
    setPhaseState(next);
    onSuggestionsVisibleChange?.(next.status === "results");
  }
  const inputRef = useRef<HTMLInputElement>(null);
  const clearRef = useRef<HTMLButtonElement>(null);
  const unavailable = disabled || search === null;
  const { minLength, maxLength } = ROUTING_API_LIMITS.autocomplete;

  // Si el campo recibe un valor desde fuera (intercambio o traspaso), las
  // sugerencias abiertas dejan de tener sentido y se cierran.
  const [shownValue, setShownValue] = useState(value);
  if (shownValue !== value) {
    setShownValue(value);
    if (value && phase.status !== "idle") setPhase({ status: "idle" });
  }
  const canSearch = !unavailable && text.trim().length >= minLength;

  async function runSearch() {
    if (!search || !canSearch || phase.status === "loading") return;
    setPhase({ status: "loading" });
    try {
      const suggestions = await search(text);
      setPhase({ status: "results", suggestions });
    } catch (error) {
      if (error instanceof RoutingError && error.kind === "aborted") {
        setPhase({ status: "idle" });
        return;
      }
      setPhase({ status: "error", message: errorMessage(error) });
    }
  }

  function choose(suggestion: AddressSuggestion) {
    onChange({
      kind: "address",
      label: suggestion.label,
      location: suggestion.location,
    });
    setPhase({ status: "idle" });
    setText("");
    requestAnimationFrame(() => clearRef.current?.focus());
  }

  const dot = (
    <span
      aria-hidden="true"
      className={`place-dot place-dot-${marker} shrink-0`}
    />
  );

  if (value) {
    return (
      <div className="place-row">
        {dot}
        <span className="sr-only">{label}: </span>
        <span
          className="text-ink min-w-0 flex-1 truncate text-[0.9375rem] font-semibold"
          title={placeLabel(value)}
        >
          {placeLabel(value)}
        </span>
        <button
          ref={clearRef}
          type="button"
          className="place-icon-button press"
          onClick={() => {
            onChange(null);
            requestAnimationFrame(() => inputRef.current?.focus());
          }}
          aria-label={`Cambiar ${label.toLowerCase()}`}
        >
          <CloseIcon className="size-4" />
        </button>
      </div>
    );
  }

  const status =
    phase.status === "loading"
      ? "Buscando direcciones…"
      : phase.status === "error"
        ? phase.message
        : phase.status === "results"
          ? phase.suggestions.length === 0
            ? "Sin resultados en España. Prueba con otro texto."
            : `${phase.suggestions.length} sugerencias. Elige una.`
          : "";

  return (
    <div>
      <div className="place-row place-row-input">
        {dot}
        <label htmlFor={id} className="sr-only">
          {label}
        </label>
        <input
          ref={inputRef}
          id={id}
          type="search"
          enterKeyHint="search"
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            if (phase.status !== "loading") setPhase({ status: "idle" });
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              void runSearch();
            }
            if (event.key === "Escape" && phase.status === "results") {
              event.preventDefault();
              setPhase({ status: "idle" });
            }
          }}
          className="place-input"
          placeholder={marker === "origin" ? "Salida" : "Destino"}
          autoComplete="off"
          maxLength={maxLength}
          disabled={unavailable}
          aria-describedby={`${id}-status`}
        />
        {action}
        <button
          type="button"
          className="place-icon-button press"
          onClick={() => void runSearch()}
          disabled={!canSearch}
          aria-busy={phase.status === "loading"}
          aria-label={`Buscar ${label.toLowerCase()}`}
        >
          {phase.status === "loading" ? (
            <span className="border-accent size-4 animate-spin rounded-full border-2 border-t-transparent" />
          ) : (
            <SearchIcon className="size-[1.125rem]" />
          )}
        </button>
      </div>
      <p
        id={`${id}-status`}
        className={
          phase.status === "error"
            ? "px-3 pt-1 pb-1.5 text-[0.75rem] leading-4 font-bold text-rose-800"
            : "sr-only"
        }
        role="status"
        aria-live="polite"
      >
        {status}
      </p>
      {phase.status === "results" ? (
        <div className="place-suggestions">
          {phase.suggestions.length === 0 ? (
            <p className="text-muted px-3 py-2 text-[0.8125rem]">
              Sin resultados en España. Prueba con otro texto.
            </p>
          ) : (
            <ul aria-label={`Sugerencias para ${label.toLowerCase()}`}>
              {phase.suggestions.map((suggestion, index) => (
                <li
                  key={`${index}:${suggestion.location.latitude},${suggestion.location.longitude}`}
                >
                  <button
                    type="button"
                    className="station-row flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-[0.875rem]"
                    onClick={() => choose(suggestion)}
                  >
                    <PinIcon className="text-muted size-4 shrink-0" />
                    <span className="text-ink min-w-0 [overflow-wrap:anywhere]">
                      {suggestion.label}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="flex justify-end px-1">
            <button
              type="button"
              className="text-muted hover-fine:text-ink inline-flex min-h-9 items-center text-[0.75rem] font-bold"
              onClick={() => setPhase({ status: "idle" })}
            >
              Cerrar
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
