import {
  useDeferredValue,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import {
  BuildingIcon,
  CloseIcon,
  PinIcon,
  SearchIcon,
} from "@/components/map/icons";
import type { AddressSuggestion } from "@/data/road-routing/worker-client";
import { describeRefuelOutcome } from "@/domain/refuel/outcome";
import { RoutingError } from "@/domain/refuel/road-routing";
import { ROUTING_API_LIMITS } from "@/domain/refuel/routing-api";
import {
  PLACE_SEARCH_POLICY,
  remoteQueryKey,
  localMatchOnEnter,
  searchLocalPlaces,
  wantsAutomaticRemote,
  type LocalPlace,
} from "@/domain/routes/place-search";
import { placeLabel, type TripPlace } from "@/domain/routes/places";

import type { PlaceAutocomplete } from "./use-place-autocomplete";

// Campo de salida o destino con autocompletado (patrón combobox de ARIA):
// - mientras se escribe, municipios de los datos oficiales ya cargados, sin
//   ninguna petición;
// - direcciones del servicio externo solo si lo local no resuelve el texto,
//   tras una pausa al escribir y con los límites de `usePlaceAutocomplete`;
//   Intro o el botón de buscar las piden siempre.
// Las respuestas que llegan tarde (de un texto anterior) se descartan.

type Remote =
  | { status: "idle" }
  | { status: "loading"; key: string }
  | { status: "results"; key: string; suggestions: AddressSuggestion[] }
  | { status: "error"; key: string; message: string };

type Option =
  | { kind: "local"; place: LocalPlace }
  | { kind: "remote"; suggestion: AddressSuggestion };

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
  places,
  autocomplete,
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
  /** Municipios locales; `null` mientras cargan los datos oficiales. */
  places: readonly LocalPlace[] | null;
  autocomplete: PlaceAutocomplete;
  disabled?: boolean;
  /** Acción extra con el campo vacío (p. ej. «Usar mi ubicación»). */
  action?: ReactNode;
  /** Avisa de si hay direcciones externas a la vista (atribución de Geoapify). */
  onSuggestionsVisibleChange?: (visible: boolean) => void;
}) {
  const id = useId();
  const listId = `${id}-list`;
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [remote, setRemote] = useState<Remote>({ status: "idle" });
  const inputRef = useRef<HTMLInputElement>(null);
  const clearRef = useRef<HTMLButtonElement>(null);
  const request = useRef(0);
  const { minLength, maxLength } = ROUTING_API_LIMITS.autocomplete;
  const unavailable = disabled;

  // Si el campo recibe un valor desde fuera (intercambio), se cierra.
  const [shownValue, setShownValue] = useState(value);
  if (shownValue !== value) {
    setShownValue(value);
    if (value) {
      setOpen(false);
      setRemote({ status: "idle" });
    }
  }

  const deferredText = useDeferredValue(text);
  const local = useMemo(
    () => (places ? searchLocalPlaces(places, deferredText) : []),
    [places, deferredText],
  );
  const key = remoteQueryKey(text);
  // Solo valen las direcciones del texto actual: nunca las de uno anterior.
  const cachedRemote = key ? autocomplete.cached(text) : undefined;
  const remoteResults =
    remote.status === "results" && remote.key === key
      ? remote.suggestions
      : cachedRemote;
  const remoteLoading = remote.status === "loading" && remote.key === key;
  const remoteError =
    remote.status === "error" && remote.key === key ? remote.message : null;

  const options: Option[] = [
    ...local.map((place) => ({ kind: "local" as const, place })),
    ...(remoteResults ?? []).map((suggestion) => ({
      kind: "remote" as const,
      suggestion,
    })),
  ];
  const showsRemote = open && (remoteResults?.length ?? 0) > 0;
  const notifyVisible = useRef(onSuggestionsVisibleChange);
  useEffect(() => {
    notifyVisible.current = onSuggestionsVisibleChange;
  });
  useEffect(() => {
    notifyVisible.current?.(showsRemote);
  }, [showsRemote]);

  async function runRemote(automatic: boolean) {
    const currentKey = remoteQueryKey(text);
    if (!currentKey || unavailable || !autocomplete.enabled) return;
    request.current += 1;
    const ticket = request.current;
    setRemote({ status: "loading", key: currentKey });
    try {
      const suggestions = await autocomplete.search(text, automatic);
      if (ticket !== request.current) return;
      setRemote({ status: "results", key: currentKey, suggestions });
    } catch (error) {
      if (ticket !== request.current) return;
      if (error instanceof RoutingError && error.kind === "aborted") {
        setRemote({ status: "idle" });
        return;
      }
      setRemote({
        status: "error",
        key: currentKey,
        message: errorMessage(error),
      });
    }
  }

  // Consulta automática: tras una pausa al escribir, si lo local no basta y
  // quedan consultas automáticas en la visita. Cambiar el texto la anula.
  const latestRun = useRef(runRemote);
  useEffect(() => {
    latestRun.current = runRemote;
  });
  const automaticWanted =
    open &&
    !unavailable &&
    places !== null &&
    key !== null &&
    cachedRemote === undefined &&
    // Solo con la lista ya al día: con resultados de un texto anterior se
    // podría programar una consulta que el texto actual no necesita.
    deferredText === text &&
    wantsAutomaticRemote(text, local) &&
    autocomplete.automaticAllowed();
  useEffect(() => {
    if (!automaticWanted) return;
    const timer = window.setTimeout(
      // El otro campo puede haber gastado la última consulta automática
      // durante la espera: entonces no se consulta ni se muestra un error.
      () => {
        if (autocomplete.automaticAllowed()) void latestRun.current(true);
      },
      PLACE_SEARCH_POLICY.remoteDebounceMs,
    );
    return () => window.clearTimeout(timer);
  }, [automaticWanted, key, autocomplete]);

  function choose(option: Option) {
    onChange(
      option.kind === "local"
        ? {
            kind: "place",
            label: option.place.label,
            location: option.place.location,
          }
        : {
            kind: "address",
            label: option.suggestion.label,
            location: option.suggestion.location,
          },
    );
    request.current += 1;
    setRemote({ status: "idle" });
    setOpen(false);
    setActive(-1);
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
        <span className="min-w-0 flex-1 py-2">
          <span className="text-ink block text-[0.9375rem] leading-5 font-semibold wrap-anywhere max-md:truncate">
            {placeLabel(value)}
          </span>
          {/* Un municipio de la lista no es un punto exacto: se dice cuál. */}
          {value.kind === "place" ? (
            <span className="text-muted block text-[0.6875rem] leading-4">
              Punto aproximado: una gasolinera del municipio
            </span>
          ) : null}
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

  const typed = text.trim().length >= PLACE_SEARCH_POLICY.localMinLength;
  const expanded = open && typed;
  const activeIndex = active < options.length ? active : -1;
  const canSearch =
    !unavailable && autocomplete.enabled && text.trim().length >= minLength;

  const status = !typed
    ? ""
    : places === null
      ? "Cargando municipios de los datos oficiales…"
      : remoteLoading
        ? `${local.length > 0 ? `${local.length} municipios. ` : ""}Buscando direcciones…`
        : remoteError
          ? remoteError
          : options.length > 0
            ? `${options.length} ${options.length === 1 ? "sugerencia" : "sugerencias"}. Usa las flechas para elegir.`
            : remoteResults
              ? "Sin resultados en España. Prueba con otro texto."
              : !autocomplete.enabled
                ? "Ningún municipio coincide."
                : autocomplete.stopped === "quota"
                  ? "Búsqueda de direcciones no disponible por ahora: elige un municipio de la lista."
                  : text.trim().length < minLength
                    ? "Ningún municipio coincide. Escribe al menos 3 letras para buscar direcciones."
                    : "Ningún municipio coincide. Pulsa Intro para buscar direcciones.";
  const showStatusBox =
    expanded && options.length === 0 && (status !== "" || remoteLoading);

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
          type="text"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={expanded && options.length > 0}
          aria-controls={listId}
          aria-activedescendant={
            expanded && activeIndex >= 0
              ? `${listId}-${activeIndex}`
              : undefined
          }
          enterKeyHint="search"
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            setOpen(true);
            setActive(-1);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              if (options.length === 0) return;
              event.preventDefault();
              setOpen(true);
              const last = options.length - 1;
              setActive(
                event.key === "ArrowDown"
                  ? activeIndex >= last
                    ? 0
                    : activeIndex + 1
                  : activeIndex <= 0
                    ? last
                    : activeIndex - 1,
              );
              return;
            }
            if (event.key === "Enter") {
              event.preventDefault();
              if (expanded && activeIndex >= 0) choose(options[activeIndex]);
              // Si un municipio ya responde a lo escrito, Intro lo elige sin
              // gastar una consulta de la cuota compartida; para buscar una
              // dirección igualmente queda el botón de la lupa.
              else {
                const match = localMatchOnEnter(places, text);
                if (match) {
                  choose({ kind: "local", place: match });
                  return;
                }
                setOpen(true);
                void runRemote(false);
              }
              return;
            }
            if (event.key === "Escape" && expanded) {
              event.preventDefault();
              setOpen(false);
              setActive(-1);
            }
          }}
          className="place-input"
          // Corto para no recortarse en 170 px; los primeros pasos explican
          // que vale un municipio o una dirección.
          placeholder={label}
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          maxLength={maxLength}
          disabled={unavailable}
          aria-describedby={`${id}-status`}
        />
        {action}
        <button
          type="button"
          className="place-icon-button press"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            setOpen(true);
            void runRemote(false);
            inputRef.current?.focus();
          }}
          disabled={!canSearch}
          aria-busy={remoteLoading}
          aria-label={`Buscar direcciones para ${label.toLowerCase()}`}
        >
          {remoteLoading ? (
            <span className="border-accent size-4 animate-spin rounded-full border-2 border-t-transparent" />
          ) : (
            <SearchIcon className="size-[1.125rem]" />
          )}
        </button>
      </div>
      <p
        id={`${id}-status`}
        className={
          remoteError && expanded
            ? "px-3 pt-1 pb-1.5 text-[0.75rem] leading-4 font-bold text-rose-800"
            : "sr-only"
        }
        role="status"
        aria-live="polite"
      >
        {expanded ? status : ""}
      </p>
      {expanded && options.length > 0 ? (
        <ul
          id={listId}
          role="listbox"
          aria-label={`Sugerencias para ${label.toLowerCase()}`}
          className="place-suggestions"
        >
          {options.map((option, index) => {
            const first =
              index === 0 || options[index - 1].kind !== option.kind;
            return (
              <li
                key={
                  option.kind === "local"
                    ? `l:${option.place.label}`
                    : `r:${index}:${option.suggestion.location.latitude},${option.suggestion.location.longitude}`
                }
                role="presentation"
              >
                {first ? (
                  <p
                    aria-hidden="true"
                    className="text-muted px-3 pt-2 pb-1 text-[0.6875rem] font-bold tracking-wide uppercase"
                  >
                    {option.kind === "local"
                      ? "Municipios · datos de FuelShift"
                      : "Direcciones · servicio externo"}
                  </p>
                ) : null}
                <div
                  id={`${listId}-${index}`}
                  role="option"
                  aria-selected={index === activeIndex}
                  className="station-row flex min-h-11 w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 text-left text-[0.875rem] data-[active=true]:bg-[var(--mist)]"
                  data-active={index === activeIndex}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => choose(option)}
                >
                  {option.kind === "local" ? (
                    <BuildingIcon className="text-muted size-4 shrink-0" />
                  ) : (
                    <PinIcon className="text-muted size-4 shrink-0" />
                  )}
                  <span className="text-ink min-w-0 [overflow-wrap:anywhere]">
                    {option.kind === "local"
                      ? option.place.label
                      : option.suggestion.label}
                  </span>
                  <span className="sr-only">
                    {option.kind === "local"
                      ? " (municipio)"
                      : " (dirección del servicio externo)"}
                  </span>
                </div>
              </li>
            );
          })}
        </ul>
      ) : null}
      {showStatusBox ? (
        <p className="place-suggestions text-muted px-3 py-2 text-[0.8125rem] leading-5">
          {status}
        </p>
      ) : null}
    </div>
  );
}
