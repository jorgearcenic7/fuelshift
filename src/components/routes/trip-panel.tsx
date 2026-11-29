import { AlertIcon, RouteIcon } from "@/components/map/icons";
import { GeoapifyAttribution } from "@/components/refuel/geoapify-attribution";
import { RefuelResults } from "@/components/refuel/refuel-results";
import { priceUnit } from "@/domain/fuel-units";
import type { RefuelFuel, RefuelRanking } from "@/domain/refuel/economics";
import type { RefuelNotice } from "@/domain/refuel/outcome";
import type { RefuelSearchResult } from "@/domain/refuel/planner";
import type { TripSummary } from "@/domain/routes/trip-summary";
import type { Station } from "@/domain/stations";
import {
  formatCount,
  formatDuration,
  formatEuros,
  formatKilometres,
  formatRetrievedAt,
  formatSignedEuros,
} from "@/lib/format";

// Contenido del panel del viaje, compartido por el panel flotante de
// escritorio y la hoja inferior de móvil. Distingue tres orígenes de dato:
// ruta del proveedor (Geoapify), precios oficiales (MITECO) y cálculo de
// FuelShift con los supuestos del usuario.

const NOTICE_TONES: Record<RefuelNotice["kind"], string> = {
  disabled: "bg-mist text-ink-2",
  quota: "bg-amber-50 text-amber-950",
  "rate-limited": "bg-amber-50 text-amber-950",
  unavailable: "bg-rose-50 text-rose-900",
  "invalid-request": "bg-rose-50 text-rose-900",
  "invalid-input": "bg-rose-50 text-rose-900",
  "no-route": "bg-amber-50 text-amber-950",
  "no-candidates": "bg-amber-50 text-amber-950",
};

export function TripNotice({ notice }: { notice: RefuelNotice }) {
  return (
    <div
      role={notice.role}
      className={`flex gap-2.5 rounded-xl px-3.5 pt-3 pb-2.5 text-[0.875rem] leading-5 ${NOTICE_TONES[notice.kind]}`}
    >
      <AlertIcon className="mt-px size-4 shrink-0" />
      <p>
        <strong className="block font-extrabold">{notice.title}</strong>
        {notice.message}
      </p>
    </div>
  );
}

/** Línea de cabecera del panel: lo esencial del viaje en una o dos líneas. */
export function TripHeadline({
  phase,
  summary,
}: {
  phase: "loading" | "done";
  summary: TripSummary<Station> | null;
}) {
  if (phase === "loading" || !summary) {
    return (
      <div className="flex items-center gap-3" aria-hidden="true">
        <span className="border-accent size-5 shrink-0 animate-spin rounded-full border-[2.5px] border-t-transparent" />
        <div>
          <p className="text-ink text-[1rem] font-extrabold">
            Calculando el viaje…
          </p>
          <p className="text-muted text-[0.8125rem]">
            Ruta por carretera y gasolineras cercanas al trazado.
          </p>
        </div>
      </div>
    );
  }
  const { direct, stop, stopIsBest } = summary;
  const isReference = stop.profitability === "reference";
  return (
    <div className="min-w-0">
      <p className="num flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <span className="text-ink text-[1.375rem] leading-none font-extrabold tracking-[-0.02em]">
          {formatDuration(direct.durationSeconds)}
        </span>
        <span className="text-ink-2 text-[0.9375rem] font-bold">
          {formatKilometres(direct.distanceMeters)}
        </span>
        <span className="text-muted text-[0.8125rem] font-semibold">
          conducción sin paradas
        </span>
      </p>
      <p className="text-ink-2 mt-1.5 flex min-w-0 items-center gap-2 text-[0.875rem] leading-5">
        <span
          className="trip-stop-badge num"
          data-profitability={stop.profitability}
          aria-hidden="true"
        >
          {summary.rank}
        </span>
        <span className="min-w-0 truncate">
          <span className="font-bold">
            {stopIsBest ? "Mejor parada" : "Parada elegida"}:
          </span>{" "}
          {stop.station.brand ?? "Sin rótulo"} · {stop.station.municipality}
        </span>
        <span
          className={`num shrink-0 font-extrabold ${isReference ? "text-muted" : stop.versusReference.netSaving > 0 ? "text-positive-strong" : stop.versusReference.netSaving < 0 ? "text-rose-800" : "text-ink-2"}`}
        >
          {isReference
            ? "referencia"
            : formatSignedEuros(stop.versusReference.netSaving)}
        </span>
      </p>
    </div>
  );
}

function Metric({
  label,
  value,
  hint,
}: {
  label: string;
  value: string;
  hint?: string;
}) {
  return (
    <div className="min-w-0">
      <dt className="text-muted text-[0.6875rem] leading-4 font-bold">
        {label}
      </dt>
      <dd className="num text-ink optical text-[0.9375rem] leading-5 font-extrabold whitespace-nowrap">
        {value}
      </dd>
      {hint ? (
        <dd className="text-muted text-[0.6875rem] leading-4">{hint}</dd>
      ) : null}
    </div>
  );
}

/** Cifras de la parada mostrada: separa conducción, desvío y ahorro. */
export function TripMetrics({ summary }: { summary: TripSummary<Station> }) {
  const { direct, stop, withStop } = summary;
  const detour = stop.cost.attributable;
  return (
    <dl className="bg-mist/70 grid grid-cols-2 gap-x-4 gap-y-3 rounded-2xl px-4 py-3 sm:grid-cols-4">
      <Metric
        label="Ruta directa"
        value={formatDuration(direct.durationSeconds)}
        hint={formatKilometres(direct.distanceMeters)}
      />
      <Metric
        label="Desvío"
        value={`+${formatDuration(detour.durationSeconds)}`}
        hint={`+${formatKilometres(detour.distanceMeters)}`}
      />
      <Metric
        label="Con la parada"
        value={formatDuration(withStop.durationSeconds)}
        hint="sin contar el repostaje"
      />
      <Metric
        label="Repostaje"
        value={formatEuros(stop.cost.fillCost)}
        hint={
          stop.profitability === "reference"
            ? "gasolinera de referencia"
            : `ahorro neto ${formatSignedEuros(stop.versusReference.netSaving)}`
        }
      />
    </dl>
  );
}

export function TripLoadingList() {
  return (
    <div aria-hidden="true" className="flex flex-col gap-2">
      {Array.from({ length: 3 }, (_, index) => (
        <div
          key={index}
          className="border-line animate-pulse rounded-2xl border px-3 py-3"
        >
          <div className="flex items-center gap-3">
            <div className="bg-mist size-9 rounded-[0.625rem]" />
            <div className="flex-1 space-y-2">
              <div className="bg-mist h-3 w-2/5 rounded" />
              <div className="bg-mist h-2.5 w-3/5 rounded" />
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

/** Lista comparada, recorrido de la parada elegida y procedencia de los datos. */
export function TripDetails({
  fuel,
  result,
  ranking,
  summary,
  focusedId,
  onFocus,
  onReferenceChange,
  selectedRoute,
}: {
  fuel: RefuelFuel;
  result: Extract<RefuelSearchResult<Station>, { status: "ok" }>;
  ranking: RefuelRanking<Station>;
  summary: TripSummary<Station>;
  focusedId: string | null;
  onFocus: (stationId: string) => void;
  onReferenceChange: (stationId: string | null) => void;
  selectedRoute: {
    available: boolean;
    loading: boolean;
    shown: boolean;
    message: string | null;
    show: () => void;
  };
}) {
  const reference = ranking.reference.cost;
  return (
    <div className="flex flex-col gap-4">
      <TripMetrics summary={summary} />

      {selectedRoute.available ? (
        <div className="flex flex-col gap-1.5">
          <button
            type="button"
            className="btn btn-soft"
            disabled={selectedRoute.loading || selectedRoute.shown}
            onClick={selectedRoute.show}
          >
            <RouteIcon className="size-4" />
            <span className="optical">
              {selectedRoute.loading
                ? "Cargando recorrido…"
                : selectedRoute.shown
                  ? "Recorrido por la parada en el mapa"
                  : `Ver recorrido por la gasolinera ${summary.rank}`}
            </span>
          </button>
          <p className="text-muted text-[0.75rem] leading-4" role="status">
            {selectedRoute.message ??
              (selectedRoute.shown
                ? "Trazado real de salida → gasolinera → destino."
                : "Solo se consulta el trazado de esta gasolinera al pulsar el botón.")}
          </p>
        </div>
      ) : null}

      <section
        aria-labelledby="trip-stations-title"
        className="flex flex-col gap-2"
      >
        <h3
          id="trip-stations-title"
          className="text-ink text-[0.9375rem] font-extrabold tracking-[-0.01em]"
        >
          Gasolineras en tu ruta
          <span className="text-muted ml-1.5 text-[0.8125rem] font-bold">
            {formatCount(ranking.options.length)}
          </span>
        </h3>
        <RefuelResults
          ranking={ranking}
          movement="detour"
          unit={priceUnit(fuel)}
          focusedId={focusedId}
          onFocus={onFocus}
          onReferenceChange={onReferenceChange}
        />
      </section>

      <div className="text-muted space-y-1 text-[0.75rem] leading-[1.15rem]">
        {result.unreachable.length > 0 ? (
          <p>
            {formatCount(result.unreachable.length)}{" "}
            {result.unreachable.length === 1
              ? "gasolinera cercana no tiene"
              : "gasolineras cercanas no tienen"}{" "}
            ruta por carretera desde tu recorrido y se han excluido.
          </p>
        ) : null}
        <p>
          <strong className="text-ink-2">Ahorro neto</strong>: diferencia de
          precio por la cantidad repostada menos el combustible del desvío,
          frente a la gasolinera de menor desvío (o la que elijas como
          referencia). Repostaje de referencia:{" "}
          {formatEuros(reference.fillCost)}. No incluye peajes ni el valor de tu
          tiempo.
        </p>
        <p>
          <strong className="text-ink-2">Precios oficiales</strong>: MITECO,
          descarga {formatRetrievedAt(result.freshness.retrievedAt)}.
          {result.freshness.stale ? (
            <strong className="text-amber-900"> Tienen más de 48 horas.</strong>
          ) : null}
        </p>
        <p>
          <strong className="text-ink-2">Rutas</strong>: consulta{" "}
          {formatRetrievedAt(result.routesComputedAt)}.
        </p>
        <GeoapifyAttribution className="" />
      </div>
    </div>
  );
}
