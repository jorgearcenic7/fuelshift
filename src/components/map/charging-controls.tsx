import { memo, useMemo } from "react";

import {
  chargingOperators,
  chargingStandards,
  describeGroups,
  formatKw,
  INCONSISTENT_POWER_NOTE,
  POWER_THRESHOLDS,
  powerClass,
  standardLabel,
  type ChargingFilters,
  type ChargingResult,
  type ChargingSiteSummary,
} from "@/domain/charging";
import { formatCount } from "@/lib/format";

import { AlertIcon, BoltIcon, FuelPumpIcon } from "./icons";

// Controles propios de la recarga en el panel del mapa energético: tipo de
// instalación, filtros contextuales y lista paginada de cargadores.

const fieldLabel = "mb-1.5 block text-[0.75rem] font-bold text-muted";

/**
 * Recuento de un tipo: el filtrado y, si difiere, el total («1.234 de 11.495»).
 * Sin recuento (cargando o sin datos) devuelve `null`.
 */
export function installationCount(
  count: number | null,
  total: number | null,
): { shown: string; total: string | null } | null {
  if (count === null) return null;
  const shown = formatCount(count);
  return total !== null && total !== count
    ? { shown, total: formatCount(total) }
    : { shown, total: null };
}

/** Contenido de un interruptor: nombre y recuento, que baja de línea si no cabe. */
function ToggleLabel({
  label,
  count,
}: {
  label: string;
  count: ReturnType<typeof installationCount>;
}) {
  return (
    <span className="type-toggle-text">
      <span className="optical">{label}</span>
      {count ? (
        <>
          {/* La versión visual se oculta al lector, que oye la frase completa. */}
          <span className="num type-toggle-count" aria-hidden="true">
            {count.shown}
            {count.total ? (
              <span className="type-toggle-total"> de {count.total}</span>
            ) : null}
          </span>
          <span className="sr-only">
            {`, ${count.shown}${count.total ? ` de ${count.total}` : ""}`}
          </span>
        </>
      ) : null}
    </span>
  );
}

/** Gasolineras y cargadores visibles por defecto; cada tipo se puede ocultar. */
export function InstallationToggles({
  showFuel,
  showCharging,
  chargingAvailable,
  fuelCount,
  chargingCount,
  fuelTotal = null,
  chargingTotal = null,
  onToggleFuel,
  onToggleCharging,
}: {
  showFuel: boolean;
  showCharging: boolean;
  chargingAvailable: boolean;
  /** Gasolineras que cumplen los filtros (`null` mientras cargan). */
  fuelCount: number | null;
  /** Cargadores que cumplen los filtros (`null` sin catálogo). */
  chargingCount: number | null;
  /** Total publicado de gasolineras; si difiere del filtrado se muestra «de N». */
  fuelTotal?: number | null;
  /** Total publicado de cargadores; si difiere del filtrado se muestra «de N». */
  chargingTotal?: number | null;
  onToggleFuel: () => void;
  onToggleCharging: () => void;
}) {
  return (
    <div
      role="group"
      aria-label="Tipo de instalación"
      className="grid grid-cols-2 gap-2"
    >
      <button
        type="button"
        aria-pressed={showFuel}
        onClick={onToggleFuel}
        className="type-toggle press"
        data-kind="fuel"
      >
        <FuelPumpIcon className="size-4 shrink-0" />
        <ToggleLabel
          label="Gasolineras"
          count={installationCount(fuelCount, fuelTotal)}
        />
      </button>
      <button
        type="button"
        aria-pressed={showCharging && chargingAvailable}
        onClick={onToggleCharging}
        disabled={!chargingAvailable}
        className="type-toggle press"
        data-kind="charging"
      >
        <BoltIcon className="size-4 shrink-0" />
        <ToggleLabel
          label="Cargadores"
          count={
            chargingAvailable
              ? installationCount(chargingCount, chargingTotal)
              : null
          }
        />
      </button>
    </div>
  );
}

const CURRENTS: readonly [ChargingFilters["current"], string][] = [
  ["any", "Cualquiera"],
  ["AC", "AC"],
  ["DC", "DC"],
];

/** Cientos de operadores: no se recrean al escribir ni al filtrar. */
const OperatorOptions = memo(function OperatorOptions({
  operators,
}: {
  operators: ReturnType<typeof chargingOperators>;
}) {
  return operators.map(({ name, count }) => (
    <option key={name} value={name}>
      {name} ({formatCount(count)})
    </option>
  ));
});

/** Operador, conector, corriente y potencia mínima. */
export function ChargingFilterFields({
  sites,
  filters,
  onChange,
}: {
  sites: readonly ChargingSiteSummary[];
  filters: ChargingFilters;
  onChange: (filters: ChargingFilters) => void;
}) {
  const operators = useMemo(() => chargingOperators(sites), [sites]);
  const standards = useMemo(() => chargingStandards(sites), [sites]);
  const set = <K extends keyof ChargingFilters>(
    key: K,
    value: ChargingFilters[K],
  ) => onChange({ ...filters, [key]: value });

  return (
    <fieldset className="col-span-2 grid grid-cols-2 gap-x-3 gap-y-4">
      <legend className="text-ink-2 mb-2 flex items-center gap-1.5 text-[0.8125rem] font-extrabold">
        <BoltIcon className="size-3.5" />
        Recarga
      </legend>
      <div className="col-span-2">
        <label htmlFor="charging-operator" className={fieldLabel}>
          Operador
        </label>
        <select
          id="charging-operator"
          value={filters.operator}
          onChange={(event) => set("operator", event.target.value)}
          className="control"
        >
          <option value="">Todos</option>
          <OperatorOptions operators={operators} />
        </select>
      </div>
      <div>
        <label htmlFor="charging-standard" className={fieldLabel}>
          Conector
        </label>
        <select
          id="charging-standard"
          value={filters.standard}
          onChange={(event) => set("standard", event.target.value)}
          className="control"
        >
          <option value="">Cualquiera</option>
          {standards.map(({ code }) => (
            <option key={code} value={code}>
              {standardLabel(code)}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label htmlFor="charging-power" className={fieldLabel}>
          Potencia mínima
        </label>
        <select
          id="charging-power"
          value={filters.minPowerKw ?? ""}
          onChange={(event) =>
            set(
              "minPowerKw",
              event.target.value === "" ? null : Number(event.target.value),
            )
          }
          className="control"
        >
          <option value="">Cualquiera</option>
          {POWER_THRESHOLDS.map((kw) => (
            <option key={kw} value={kw}>
              {formatKw(kw)} o más
            </option>
          ))}
        </select>
      </div>
      <div className="col-span-2">
        <span id="charging-current-label" className={fieldLabel}>
          Corriente
        </span>
        <div
          role="group"
          aria-labelledby="charging-current-label"
          className="grid grid-cols-3 gap-1.5"
        >
          {CURRENTS.map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={filters.current === value}
              onClick={() => set("current", value)}
              className="chip-toggle press"
            >
              {label}
            </button>
          ))}
        </div>
        <p className="text-muted mt-1.5 text-[0.75rem] leading-4">
          Conector, corriente y potencia se exigen en un mismo conector.
        </p>
      </div>
    </fieldset>
  );
}

/** Marca de la lista con el color de la clase de potencia del mapa. */
function ChargingMark({ kw }: { kw: number }) {
  return (
    <span
      className="charging-mark charging-mark-sm"
      data-power-class={kw > 0 ? powerClass(kw) : "unknown"}
      aria-hidden="true"
    >
      <BoltIcon className="size-4" />
    </span>
  );
}

export function ChargingResultsList({
  results,
  visibleCount,
  selectedKey,
  hoveredKey,
  onSelect,
  onHover,
  onShowMore,
  pageSize,
}: {
  results: readonly ChargingResult[];
  visibleCount: number;
  selectedKey: string | null;
  hoveredKey: string | null;
  onSelect: (key: string) => void;
  onHover: (key: string | null) => void;
  onShowMore: () => void;
  pageSize: number;
}) {
  const mouseOnly =
    (handler: () => void) => (event: { pointerType: string }) => {
      if (event.pointerType === "mouse") handler();
    };
  return (
    <div className="px-2.5">
      <ul aria-label="Lista de puntos de recarga">
        {results.slice(0, visibleCount).map((site) => {
          const selected = selectedKey === site.key;
          return (
            <li key={site.key}>
              <button
                type="button"
                data-charging-row={site.key}
                onClick={() => onSelect(site.key)}
                onPointerEnter={mouseOnly(() => onHover(site.key))}
                onPointerLeave={mouseOnly(() => onHover(null))}
                aria-pressed={selected}
                data-hot={hoveredKey === site.key}
                className={`station-row grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2.5 rounded-xl px-2.5 py-2 text-left ${selected ? "bg-accent-soft" : ""}`}
              >
                <ChargingMark kw={site.maxPowerKw} />
                <span className="min-w-0">
                  <span className="text-ink optical block truncate text-[0.9375rem] leading-tight font-bold">
                    {site.name ?? site.operator}
                  </span>
                  <span className="text-muted mt-0.5 block truncate text-[0.8125rem]">
                    {site.municipality}
                    {site.distanceKm !== null ? (
                      <span className="num text-accent-strong font-bold">
                        {`, ${site.distanceKm.toFixed(1)} km`}
                      </span>
                    ) : null}
                  </span>
                  <span className="text-muted num mt-0.5 block truncate text-[0.75rem]">
                    {describeGroups(site.groups)}
                  </span>
                </span>
                <span className="flex flex-col items-end gap-1">
                  <span
                    className={`num optical text-[1.0625rem] leading-none font-extrabold tracking-[-0.02em] whitespace-nowrap ${selected ? "text-accent-strong" : "text-ink"}`}
                  >
                    {site.groups.length
                      ? formatKw(site.maxPowerKw)
                      : "No confirmada"}
                  </span>
                  {site.powerInconsistent ? (
                    // Cifra oficial dudosa: se dice con texto, no solo color.
                    <span
                      className="inline-flex items-center gap-1 text-[0.6875rem] leading-none font-bold whitespace-nowrap text-amber-900"
                      data-power-warning
                      title={INCONSISTENT_POWER_NOTE}
                    >
                      <AlertIcon className="size-3" />
                      declarada
                      <span className="sr-only">
                        , incoherente con su tensión e intensidad
                      </span>
                    </span>
                  ) : null}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {results.length === 0 ? (
        <p className="text-muted px-3 py-8 text-center text-[0.875rem]">
          No hay puntos de recarga que cumplan estos filtros.
        </p>
      ) : null}
      {results.length > visibleCount ? (
        <div className="flex flex-col items-center gap-2 px-2.5 pt-3 pb-1">
          <p className="num text-muted self-stretch text-[0.8125rem] leading-[1.15rem]">
            Se muestran {formatCount(visibleCount)} de{" "}
            {formatCount(results.length)}; afina la búsqueda para reducir la
            lista.
          </p>
          <button type="button" className="btn btn-soft" onClick={onShowMore}>
            <span className="optical">
              Mostrar {Math.min(pageSize, results.length - visibleCount)} más
            </span>
          </button>
        </div>
      ) : null}
    </div>
  );
}
