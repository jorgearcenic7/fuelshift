import type { ReactNode } from "react";

import { AlertIcon, ClockIcon, RouteIcon } from "@/components/map/icons";
import { GeoapifyAttribution } from "@/components/refuel/geoapify-attribution";
import {
  energyVocabulary,
  formatQuantity,
  type EnergyVocabulary,
} from "@/domain/routes/energy";
import {
  canValidate,
  describeSaving,
  describeSmallStopAdvice,
  googleMapsDirectionsUrl,
  remainingValidations,
  STATUS_COPY,
  STRATEGY_LABELS,
  STRATEGY_ORDER,
  alternativeForStrategy,
  wazeUrl,
  type DisplayStatus,
  type SmallStopAdvice,
  type TripNotice,
  type TripSelection,
  type ValidationAttempt,
} from "@/domain/routes/trip-view";
import type { Station } from "@/domain/stations";
import type { AlternativeView, TripPlan } from "@/domain/trip-plan/planner";
import type { StrategyId } from "@/domain/trip-plan/strategies";
import {
  formatCount,
  formatDuration,
  formatEuros,
  formatKilometres,
  formatPrice,
  formatRetrievedAt,
  formatSignedEuros,
} from "@/lib/format";

import { EnergyLevelChart } from "./energy-level-chart";
import type {
  ElectricAlternative,
  ElectricPlan,
} from "@/domain/electric-trip-plan/planner";
import {
  batteryProfile,
  describeEconomicChoice,
  describeElectricValidation,
  ELECTRIC_COVERAGE_COPY,
  type ElectricStrategyId,
  type ElectricValidationAttempt,
} from "@/domain/routes/electric-view";
import { standardLabel } from "@/domain/charging";
import { NO_DC_TIME_NOTICE } from "@/domain/electric-trip-plan/charging";
import { spentCredits, validationsUsed } from "@/domain/trip-plan/credits";
import type { ElectricLabels } from "./use-electric-plan";

// Contenido del panel del viaje con el planificador de varias paradas,
// compartido por el panel flotante de escritorio y la hoja inferior de móvil.
// Separa siempre lo que procede del proveedor (rutas), de MITECO (precios) y
// del cálculo de FuelShift, y no presenta una estimación como confirmada.

const NOTICE_TONES: Record<TripNotice["tone"], string> = {
  info: "bg-mist text-ink-2",
  warning: "bg-amber-50 text-amber-950",
  error: "bg-rose-50 text-rose-900",
};

/** Estructura visual compartida; cada motor aporta sus magnitudes y estado. */
function JourneyHeadline({
  seconds,
  meters,
  status,
  children,
}: {
  seconds: number;
  meters: number;
  status: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="min-w-0" data-trip-headline>
      <p className="num flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="text-ink text-[1.375rem] leading-none font-extrabold tracking-[-0.02em]">
          {formatDuration(seconds)}
        </span>
        <span className="text-ink-2 text-[0.9375rem] font-bold">
          {formatKilometres(meters)}
        </span>
        {status}
      </p>
      {children}
    </div>
  );
}

export function ElectricTripHeadline({
  alternative,
}: {
  alternative: ElectricAlternative;
}) {
  const vocabulary = energyVocabulary("electric");
  return (
    <JourneyHeadline
      seconds={alternative.durationSeconds}
      meters={alternative.distanceMeters}
      status={
        <span
          className="trip-status"
          data-status={
            alternative.validation === "validated" ? "confirmed" : "estimated"
          }
        >
          {alternative.validation === "validated"
            ? "Ruta confirmada"
            : "Ruta estimada"}
        </span>
      }
    >
      <p className="text-ink-2 mt-1.5 flex flex-wrap gap-x-3 text-sm">
        <strong>
          {alternative.stops.length
            ? `${alternative.stops.length} ${alternative.stops.length === 1 ? vocabulary.stopName : vocabulary.stopNamePlural}`
            : `Sin ${vocabulary.stopNamePlural}`}
        </strong>
        <span>
          Coste de las recargas:{" "}
          {alternative.purchasedCostEuros === null
            ? "coste desconocido"
            : `${formatEuros(alternative.purchasedCostEuros)} estimados`}
        </span>
      </p>
      <p className="text-muted mt-1 text-xs">
        Batería y carga estimadas; disponibilidad sin verificar.
      </p>
    </JourneyHeadline>
  );
}

export function ElectricTripDetails({
  plan,
  selected,
  strategy,
  labels,
  focusedId,
  validating,
  message,
  attempt,
  onStrategy,
  onValidate,
  onFocusStop,
}: {
  plan: ElectricPlan;
  selected: ElectricAlternative;
  strategy: ElectricStrategyId;
  labels: ElectricLabels;
  focusedId: string | null;
  validating: boolean;
  /** Progreso de una confirmación o fallo del hilo de cálculo. */
  message: string;
  attempt: ElectricValidationAttempt | null;
  onStrategy: (strategy: ElectricStrategyId) => void;
  onValidate: () => void;
  onFocusStop: (id: string) => void;
}) {
  const { vehicle } = plan.session.input;
  // Presupuesto local de este cálculo, distinto de los límites del servicio.
  const noValidations =
    validationsUsed(plan.credits) >= plan.credits.limits.maxValidations;
  const exhausted =
    noValidations ||
    spentCredits(plan.credits) >= plan.credits.limits.maxCredits;
  // Sin intento registrado, el mensaje es un fallo del hilo de cálculo.
  const outcome = validating
    ? message
    : attempt
      ? describeElectricValidation(attempt, selected, strategy)
      : message || null;
  const economicNote = describeEconomicChoice(plan);
  // «Económica» y no «Más económica»: con el margen de 0,50 € puede no ser la
  // más barata, y la nota lo indica con el importe del mínimo estricto.
  const options = [
    ["fastest", "Más rápida"],
    ["balanced", "Equilibrada"],
    ["economic", "Económica"],
  ] as const;
  return (
    <div className="space-y-5">
      <fieldset className="trip-strategies">
        <legend className="sr-only">Estrategia de recarga</legend>
        {options.map(([id, label]) => (
          <label
            key={id}
            className="trip-strategy press"
            data-checked={strategy === id}
            aria-disabled={!plan.strategies[id]}
          >
            <input
              type="radio"
              name="electric-strategy"
              className="sr-only"
              checked={strategy === id}
              disabled={!plan.strategies[id]}
              aria-describedby={
                id === "economic"
                  ? "electric-economic-reason"
                  : id === "balanced"
                    ? "electric-balanced-rule"
                    : undefined
              }
              onChange={() => onStrategy(id)}
            />
            <strong className="text-ink-2 block text-xs">{label}</strong>
            <span className="num block text-sm font-bold">
              {plan.strategies[id]
                ? formatDuration(plan.strategies[id]!.durationSeconds)
                : "No evaluada"}
            </span>
          </label>
        ))}
      </fieldset>
      <p id="electric-balanced-rule" className="text-muted text-xs">
        Equilibrada: la que menos recargas hace sin tardar más de 15 minutos que
        la más rápida. Solo se comparan opciones igual de confirmadas.
      </p>
      {economicNote ? (
        <p id="electric-economic-reason" className="text-muted text-xs">
          {economicNote}
        </p>
      ) : (
        <p id="electric-economic-reason" className="text-muted text-sm">
          La económica no se puede calcular:{" "}
          {plan.coverage.exploration.economicEnabled
            ? "ninguna opción igual de confirmada que la más rápida tiene precio conocido."
            : "falta una tarifa con precio final para todas las recargas comparadas. Puedes añadirla en las opciones avanzadas del vehículo."}
        </p>
      )}
      <TripNoticeBox
        notice={{
          tone: "info",
          title: "Cómo se estima la carga",
          message:
            "Con un rendimiento del 90 % y 3 minutos extra por parada, sobre una curva de carga genérica, no la del fabricante. No tiene en cuenta colas, temperatura ni potencia compartida.",
        }}
      />
      {!vehicle.acOnly && vehicle.chargeSeconds10To80 === null ? (
        <p className="text-muted text-sm">{NO_DC_TIME_NOTICE}.</p>
      ) : null}
      {vehicle.chargeSeconds10To80 !== null ? (
        <p className="text-muted text-xs">
          Carga del 10 al 80 %: {formatDuration(vehicle.chargeSeconds10To80)},
          según {vehicle.chargeTimeSource}.
        </p>
      ) : null}
      {selected.stops.some((s) =>
        s.session.warnings.includes("10-80-exceeds-vehicle-limit"),
      ) ? (
        <TripNoticeBox
          notice={{
            tone: "warning",
            title: "Tiempo 10–80 % incompatible",
            message:
              "El tiempo aportado exige superar el máximo indicado. Se respeta el límite del vehículo; el tiempo estimado aumenta.",
          }}
        />
      ) : null}
      {vehicle.powerReferenceSide === "unknown" ? (
        <p className="text-muted text-sm">
          No has indicado dónde se mide la potencia máxima del vehículo; el
          cálculo depende de ese supuesto.
        </p>
      ) : null}
      {/* Visible, pero sin role="status": el planificador ya lo anuncia en
          su región viva y repetirlo duplicaría la lectura. Solo describe la
          alternativa a la que se refiere la confirmación. */}
      {outcome ? <p className="text-ink-2 text-sm">{outcome}</p> : null}
      {selected.validation !== "validated" ? (
        <button
          className="btn btn-primary w-full"
          type="button"
          disabled={validating || exhausted}
          onClick={onValidate}
        >
          {validating ? "Confirmando…" : "Confirmar con la ruta real"}
        </button>
      ) : null}
      {exhausted ? (
        <p role="status" className="text-muted text-sm">
          {noValidations
            ? "Ya has usado las confirmaciones de este cálculo."
            : "Este cálculo ha agotado sus consultas de rutas."}{" "}
          Las opciones sin confirmar siguen siendo estimaciones.
        </p>
      ) : null}
      <p className="text-muted text-xs">
        Confirmar consulta la ruta real por carretera. Las recargas, la batería
        y los precios siguen siendo estimaciones.
      </p>
      <section aria-label="Itinerario">
        <h2 className="text-ink mb-3 font-extrabold">Itinerario</h2>
        <ol className="space-y-3">
          {selected.stops.map((stop, i) => {
            const label = labels[stop.connector.siteId];
            return (
              <li
                key={`${stop.connector.siteId}-${stop.connector.connectorId}`}
                data-trip-stop={stop.connector.siteId}
                className={`rounded-xl border p-3 ${focusedId === stop.connector.siteId ? "border-accent bg-accent-soft" : "border-line"}`}
              >
                <button
                  type="button"
                  className="text-ink min-h-11 w-full text-left font-extrabold"
                  onClick={() => onFocusStop(stop.connector.siteId)}
                >
                  <span className="text-accent mr-2">{i + 1}</span>
                  {label?.name ?? stop.connector.siteId}
                </button>
                <p className="text-muted text-xs">
                  {label?.municipality} {label?.address}
                </p>
                <p className="text-ink-2 mt-2 text-sm">
                  {standardLabel(stop.connector.standard)} ·{" "}
                  {stop.session.assessment.current} ·{" "}
                  {stop.connector.maxPowerKw === null
                    ? "potencia no declarada"
                    : `${formatCount(stop.connector.maxPowerKw)} kW declarados`}
                </p>
                <p className="text-muted text-xs">
                  {stop.session.assessment.consistency === "consistent"
                    ? "Potencia coherente con la tensión y la intensidad declaradas."
                    : "Potencia sin verificar."}{" "}
                  La potencia real durante la carga puede ser menor.
                </p>
                <dl className="text-ink-2 mt-3 grid grid-cols-2 gap-2 text-sm">
                  <div>
                    <dt className="text-muted text-xs">
                      Batería llegada → salida
                    </dt>
                    <dd className="num font-bold">
                      {formatQuantity(stop.session.fromSoc * 100, "%")} →{" "}
                      {formatQuantity(stop.session.toSoc * 100, "%")}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted text-xs">Carga y operación</dt>
                    <dd className="num font-bold">
                      {formatDuration(stop.session.totalSeconds)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted text-xs">Energía suministrada</dt>
                    <dd>{formatQuantity(stop.session.suppliedKwh, "kWh")}</dd>
                  </div>
                  <div>
                    <dt className="text-muted text-xs">
                      Almacenada en batería
                    </dt>
                    <dd>{formatQuantity(stop.session.storedKwh, "kWh")}</dd>
                  </div>
                  <div className="col-span-2">
                    <dt className="text-muted text-xs">
                      Coste estimado de la recarga
                    </dt>
                    <dd>
                      {stop.quote.status === "priced"
                        ? formatEuros(stop.quote.totalEuros)
                        : "Desconocido: no hay una tarifa con precio final aplicable"}
                    </dd>
                  </div>
                </dl>
                <p className="text-muted mt-2 text-xs">
                  Disponibilidad y horario a tu llegada sin verificar.
                  Identificadores: {stop.connector.siteId} /{" "}
                  {stop.connector.evseId} / {stop.connector.connectorId}
                </p>
              </li>
            );
          })}
        </ol>
        {!selected.stops.length ? (
          <p className="text-muted text-sm">
            Llegas sin recargar. La energía que ya llevabas también tiene un
            coste, aunque no se incluye.
          </p>
        ) : null}
      </section>
      <section>
        <EnergyLevelChart
          profile={batteryProfile(plan, selected)}
          capacity={100}
          reserve={vehicle.reserveStateOfCharge * 100}
          unit="%"
          storageName="batería"
        />
        <p className="text-muted text-sm">
          Energía usada de la batería inicial:{" "}
          <span className="whitespace-nowrap">
            {formatQuantity(selected.initialEnergyUsedKwh, "kWh")}
          </span>
          . Batería al llegar:{" "}
          <span className="whitespace-nowrap">
            {formatQuantity(selected.finalSoc * 100, "%")}
          </span>
          . El importe solo incluye las recargas, no toda la energía del viaje;
          por eso no se calcula ahorro.
        </p>
      </section>
      <ElectricPlanCoverage plan={plan} />
    </div>
  );
}

export function ElectricPlanCoverage({ plan }: { plan: ElectricPlan }) {
  const { vehicle, conditions, tariffs, generation, retrievedAt } =
    plan.session.input;
  return (
    <details className="text-muted text-sm">
      <summary className="min-h-11 cursor-pointer font-bold">
        Cobertura y origen de datos
      </summary>
      <p>{plan.coverage.message}</p>
      {plan.coverage.selection ? (
        <p>
          Se han evaluado {plan.coverage.selection.selectedSiteIds.length} de{" "}
          {plan.coverage.selection.totalSites} estaciones de recarga.{" "}
          {plan.coverage.selection.omitted.length} se descartan por conector
          incompatible, por quedar lejos de la ruta o por la preselección.
        </p>
      ) : null}
      <ul className="list-inside list-disc">
        {plan.coverage.exploration.reasons.map((reason) => (
          <li key={reason}>
            {ELECTRIC_COVERAGE_COPY[reason] ??
              `Otro límite del cálculo (${reason}).`}
          </li>
        ))}
      </ul>
      <p>
        Sin acceso por carretera: {plan.coverage.unreachable.length}. Con
        distancias incoherentes: {plan.coverage.inconsistent.length}.
        Descartadas para no superar el límite de consultas:{" "}
        {plan.coverage.budgetOmitted.length}.
      </p>
      <p>
        RIPREE (MITECO), {formatRetrievedAt(retrievedAt)}. Generación:{" "}
        <span className="break-all">{generation}</span>.
      </p>
      <p>
        Vehículo y tarifas aportados por ti. Carga en corriente alterna (AC){" "}
        {conditions.includeAc || vehicle.acOnly ? "incluida" : "desactivada"}.
        Fracción de potencia al 100 % (τ): {formatCount(vehicle.taperAtFull)}.
      </p>
      {tariffs.map((t) => (
        <p key={t.id}>
          Tarifa personal: {t.source}. Ámbito:{" "}
          {t.scope.kind === "general"
            ? "general (simulación, no precio real de cada estación)"
            : t.scope.kind === "operator"
              ? `operador ${t.scope.operatorId}`
              : `conector ${t.scope.siteId}/${t.scope.evseId}/${t.scope.connectorId}`}
          .
        </p>
      ))}
      <p>Las tarifas no son precios oficiales ni disponibilidad confirmada.</p>
      <GeoapifyAttribution />
    </details>
  );
}

export function TripNoticeBox({
  notice,
  role = notice.tone === "error" ? "alert" : "status",
  action,
}: {
  notice: TripNotice;
  role?: "alert" | "status";
  action?: ReactNode;
}) {
  return (
    <div
      role={role}
      className={`flex gap-2.5 rounded-xl px-3.5 pt-3 pb-2.5 text-[0.875rem] leading-5 ${NOTICE_TONES[notice.tone]}`}
    >
      <AlertIcon className="mt-px size-4 shrink-0" />
      <div className="min-w-0 flex-1">
        <p>
          <strong className="block font-extrabold">{notice.title}</strong>
          {notice.message}
        </p>
        {action ? <div className="mt-2">{action}</div> : null}
      </div>
    </div>
  );
}

export function StatusChip({ status }: { status: DisplayStatus }) {
  return (
    <span className="trip-status num" data-status={status}>
      {status === "confirmed" ? (
        <svg
          viewBox="0 0 24 24"
          aria-hidden="true"
          className="size-3.5"
          fill="none"
          stroke="currentColor"
          strokeWidth="3"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="m5 12.5 4.5 4.5L19 7.5" />
        </svg>
      ) : null}
      {STATUS_COPY[status].label}
    </span>
  );
}

export function TripLoadingHeadline({
  electric = false,
}: {
  electric?: boolean;
}) {
  return (
    <div className="flex items-center gap-3" aria-hidden="true">
      <span className="border-accent size-5 shrink-0 animate-spin rounded-full border-[2.5px] border-t-transparent" />
      <div>
        <p className="text-ink text-[1rem] font-extrabold">
          Calculando el viaje…
        </p>
        <p className="text-muted text-[0.8125rem]">
          {electric
            ? "Catálogo oficial, carretera y recargas del recorrido."
            : "Ruta por carretera y gasolineras del recorrido."}
        </p>
      </div>
    </div>
  );
}

export function TripLoadingList() {
  return (
    <div aria-hidden="true" className="flex flex-col gap-3">
      <div className="grid grid-cols-3 gap-2">
        {Array.from({ length: 3 }, (_, index) => (
          <div key={index} className="bg-mist h-16 animate-pulse rounded-xl" />
        ))}
      </div>
      {Array.from({ length: 3 }, (_, index) => (
        <div key={index} className="flex animate-pulse items-center gap-3">
          <div className="bg-mist size-7 rounded-full" />
          <div className="flex-1 space-y-2">
            <div className="bg-mist h-3 w-2/5 rounded" />
            <div className="bg-mist h-2.5 w-3/5 rounded" />
          </div>
        </div>
      ))}
    </div>
  );
}

function SavingValue({
  alternative,
  className = "",
}: {
  alternative: AlternativeView<Station>;
  className?: string;
}) {
  const saving = describeSaving(alternative.saving);
  if (saving.value === null) {
    return <span className={`text-muted ${className}`}>{saving.label}</span>;
  }
  const euros =
    alternative.saving.kind === "comparable" ? alternative.saving.euros : 0;
  return (
    <span
      className={`num font-extrabold ${saving.tone === "positive" ? "text-positive-strong" : "text-rose-800"} ${className}`}
      data-saving-estimated={saving.estimated}
    >
      {saving.tone === "positive"
        ? saving.estimated
          ? `Ahorro estimado ${formatEuros(euros)}`
          : `Ahorras ${formatEuros(euros)}`
        : `${formatEuros(-euros)} más${saving.estimated ? " (estimado)" : ""}`}
    </span>
  );
}

/** Cabecera: lo esencial de la alternativa mostrada, siempre a la vista. */
export function TripPlanHeadline({
  alternative,
  status,
  vocabulary,
}: {
  alternative: AlternativeView<Station>;
  status: DisplayStatus;
  vocabulary: EnergyVocabulary;
}) {
  const { itinerary } = alternative;
  const stops = itinerary.stops.length;
  return (
    <JourneyHeadline
      seconds={itinerary.totalSeconds}
      meters={itinerary.distanceMeters}
      status={<StatusChip status={status} />}
    >
      <p className="text-ink-2 mt-1.5 flex flex-wrap items-baseline gap-x-2 text-[0.875rem] leading-5">
        <span className="font-bold">
          {stops === 0
            ? `Sin ${vocabulary.stopNamePlural}`
            : `${formatCount(stops)} ${stops === 1 ? vocabulary.stopName : vocabulary.stopNamePlural}`}
        </span>
        {stops > 0 ? (
          <>
            <span aria-hidden="true" className="text-muted">
              ·
            </span>
            <span className="num font-bold">
              {formatEuros(itinerary.outlay)}
            </span>
            <span aria-hidden="true" className="text-muted">
              ·
            </span>
            <SavingValue alternative={alternative} />
          </>
        ) : (
          <span className="text-muted">
            Llegas con {formatQuantity(itinerary.arrivalFuel, vocabulary.unit)}
          </span>
        )}
      </p>
    </JourneyHeadline>
  );
}

function StrategyPicker({
  plan,
  selection,
  selected,
  onSelect,
}: {
  plan: TripPlan<Station>;
  selection: TripSelection;
  selected: AlternativeView<Station>;
  onSelect: (strategy: StrategyId) => void;
}) {
  return (
    <fieldset className="trip-strategies">
      <legend className="sr-only">Estrategia de repostaje</legend>
      {STRATEGY_ORDER.map((strategy) => {
        const alternative = alternativeForStrategy(plan, strategy);
        if (!alternative) return null;
        const checked =
          selection.kind === "strategy"
            ? selection.strategy === strategy
            : false;
        const same = alternative.itinerary.key === selected.itinerary.key;
        return (
          <label
            key={strategy}
            className="trip-strategy press"
            data-checked={checked}
            data-same={!checked && same}
          >
            <input
              type="radio"
              name="trip-strategy"
              className="sr-only"
              checked={checked}
              onChange={() => onSelect(strategy)}
            />
            <span className="text-ink-2 block text-[0.75rem] leading-4 font-extrabold">
              {STRATEGY_LABELS[strategy]}
            </span>
            <span className="num text-ink block text-[0.9375rem] leading-5 font-extrabold">
              {formatDuration(alternative.itinerary.totalSeconds)}
            </span>
            <span className="num text-muted block text-[0.75rem] leading-4 font-semibold">
              {alternative.itinerary.stops.length === 0
                ? "sin paradas"
                : formatEuros(alternative.itinerary.outlay)}
            </span>
          </label>
        );
      })}
    </fieldset>
  );
}

const EXTRA_MAX_MINUTES = 60;

function ExtraTimeSlider({
  minutes,
  onChange,
}: {
  minutes: number;
  onChange: (minutes: number) => void;
}) {
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-baseline justify-between gap-3">
        <label
          htmlFor="trip-extra-time"
          className="text-ink-2 text-[0.8125rem] font-bold"
        >
          Tiempo extra que aceptas por ahorrar
        </label>
        <output
          htmlFor="trip-extra-time"
          className="num text-ink text-[0.875rem] font-extrabold"
        >
          {minutes === 0 ? "ninguno" : `hasta ${minutes} min`}
        </output>
      </div>
      <input
        id="trip-extra-time"
        type="range"
        min={0}
        max={EXTRA_MAX_MINUTES}
        step={5}
        value={minutes}
        onChange={(event) => onChange(Number(event.target.value))}
        aria-describedby="trip-extra-time-hint"
        aria-valuetext={
          minutes === 0 ? "Ningún tiempo extra" : `${minutes} minutos`
        }
        className="trip-range"
      />
      <p
        id="trip-extra-time-hint"
        className="text-muted text-[0.75rem] leading-4"
      >
        La equilibrada busca el menor gasto sin tardar más que eso sobre la más
        rápida. Se recalcula al momento, sin nuevas consultas.
      </p>
    </div>
  );
}

function ItineraryTimeline({
  alternative,
  originName,
  destinationName,
  vocabulary,
  smallPositions,
  focusedStationId,
  onFocusStop,
}: {
  alternative: AlternativeView<Station>;
  originName: string;
  destinationName: string;
  vocabulary: EnergyVocabulary;
  smallPositions: readonly number[];
  focusedStationId: string | null;
  onFocusStop: (stationId: string) => void;
}) {
  const { itinerary } = alternative;
  const unit = vocabulary.unit;
  const priceUnit = `€/${unit}`;
  return (
    <section
      aria-labelledby="trip-itinerary-title"
      className="flex flex-col gap-2"
    >
      <h3
        id="trip-itinerary-title"
        className="text-ink text-[0.9375rem] font-extrabold tracking-[-0.01em]"
      >
        Itinerario
      </h3>
      <ol className="trip-timeline">
        <li className="trip-timeline-item" data-kind="origin">
          <span
            aria-hidden="true"
            className="trip-timeline-dot place-dot place-dot-origin"
          />
          <div className="min-w-0">
            <p className="text-ink truncate text-[0.875rem] font-bold">
              Salida · {originName}
            </p>
            <p className="text-muted num text-[0.75rem] leading-4">
              Sales con {formatQuantity(itinerary.initialFuel, unit)}
            </p>
          </div>
        </li>
        {itinerary.stops.map((stop) => {
          const small = smallPositions.includes(stop.position);
          const focused = focusedStationId === stop.stationId;
          return (
            <li
              key={stop.stationId}
              className="trip-timeline-item"
              data-kind="stop"
              data-trip-stop={stop.stationId}
            >
              <span
                aria-hidden="true"
                className="trip-timeline-dot trip-stop-badge num"
                data-small={small}
              >
                {stop.position}
              </span>
              <button
                type="button"
                className="trip-stop-card press"
                aria-pressed={focused}
                onClick={() => onFocusStop(stop.stationId)}
              >
                <span className="flex items-baseline justify-between gap-3">
                  <span className="text-ink min-w-0 truncate text-[0.875rem] font-extrabold">
                    <span className="sr-only">Parada {stop.position}: </span>
                    {stop.name ?? "Sin rótulo"}
                  </span>
                  <span className="num text-ink shrink-0 text-[0.9375rem] font-extrabold">
                    {formatEuros(stop.cost)}
                  </span>
                </span>
                <span
                  className="text-muted block truncate text-[0.75rem] leading-4"
                  title={stop.address}
                >
                  {stop.station.municipality}, {stop.address}
                </span>
                <span className="num text-ink-2 mt-1.5 block text-[0.8125rem] leading-[1.15rem]">
                  <strong className="font-extrabold">
                    {formatQuantity(stop.purchase, unit)}
                  </strong>{" "}
                  a {formatPrice(stop.pricePerUnit)} {priceUnit}
                  <span className="text-muted">
                    , de {formatQuantity(stop.arrivalFuel, unit)} a{" "}
                    {formatQuantity(stop.departureFuel, unit)}
                  </span>
                </span>
                <span className="trip-stop-meta num">
                  <span>
                    km{" "}
                    {formatCount(
                      Math.round(stop.cumulativeDistanceMeters / 1000),
                    )}
                  </span>
                  {stop.detour ? (
                    <span>
                      +{formatDuration(stop.detour.durationSeconds)} de desvío
                    </span>
                  ) : null}
                  <span>{formatDuration(stop.refuelSeconds)} parado</span>
                  {small ? (
                    <span data-tone="warning">
                      {vocabulary.stopName} pequeño
                    </span>
                  ) : null}
                </span>
              </button>
            </li>
          );
        })}
        <li className="trip-timeline-item" data-kind="destination">
          <span
            aria-hidden="true"
            className="trip-timeline-dot place-dot place-dot-destination"
          />
          <div className="min-w-0">
            <p className="text-ink truncate text-[0.875rem] font-bold">
              Llegada · {destinationName}
            </p>
            <p className="text-muted num text-[0.75rem] leading-4">
              Llegas con {formatQuantity(itinerary.arrivalFuel, unit)} ·
              autonomía {formatKilometres(itinerary.arrivalRangeMeters)} por
              encima de la reserva
            </p>
          </div>
        </li>
      </ol>
    </section>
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

function TripTotals({
  plan,
  alternative,
}: {
  plan: TripPlan<Station>;
  alternative: AlternativeView<Station>;
}) {
  const { itinerary } = alternative;
  const saving = describeSaving(alternative.saving);
  return (
    <dl className="bg-mist/70 grid grid-cols-2 gap-x-4 gap-y-3 rounded-2xl px-4 py-3 sm:grid-cols-4">
      <Metric
        label="Conducción"
        value={formatDuration(itinerary.drivingSeconds)}
        hint={`directa ${formatDuration(plan.route.leg.durationSeconds)}`}
      />
      <Metric
        label="Desvíos"
        value={`+${formatDuration(itinerary.extraDrivingSeconds)}`}
        hint={`+${formatKilometres(itinerary.extraDistanceMeters)}`}
      />
      <Metric
        label="Paradas"
        value={formatDuration(itinerary.refuelSeconds)}
        hint={`${formatCount(itinerary.stops.length)} × ${formatDuration(itinerary.stops[0]?.refuelSeconds ?? 0)}`}
      />
      <Metric
        label="Frente a la referencia"
        value={
          saving.value === null
            ? "—"
            : alternative.saving.kind === "comparable"
              ? formatSignedEuros(alternative.saving.euros)
              : "—"
        }
        hint={saving.value === null ? saving.label : saving.label.toLowerCase()}
      />
    </dl>
  );
}

function ValidationBlock({
  plan,
  alternative,
  status,
  attempt,
  validating,
  notice,
  onValidate,
}: {
  plan: TripPlan<Station>;
  alternative: AlternativeView<Station>;
  status: DisplayStatus;
  attempt: ValidationAttempt | null;
  validating: boolean;
  notice: TripNotice | null;
  onValidate: () => void;
}) {
  const remaining = remainingValidations(plan);
  const possible = canValidate(alternative);
  const shownNotice =
    notice ?? (attempt?.phase === "failed" ? attempt.notice : null);
  return (
    <div className="trip-validation" data-status={status}>
      <div className="flex items-start gap-2.5">
        <p className="text-ink-2 min-w-0 flex-1 text-[0.8125rem] leading-[1.15rem]">
          {alternative.itinerary.stops.length === 0
            ? "Ruta directa calculada por el servicio de rutas."
            : STATUS_COPY[status].detail}
        </p>
      </div>
      {possible ? (
        <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <button
            type="button"
            className="btn btn-primary"
            onClick={onValidate}
            disabled={validating || remaining === 0}
            aria-describedby="trip-validation-hint"
          >
            <RouteIcon className="size-4" />
            <span className="optical">
              {status === "validating"
                ? "Confirmando…"
                : "Confirmar con la ruta real"}
            </span>
          </button>
          <p
            id="trip-validation-hint"
            className="text-muted text-[0.75rem] leading-4"
          >
            {remaining === 0
              ? "Has usado las confirmaciones de esta planificación."
              : `Una consulta más. ${remaining === 1 ? "Queda 1 confirmación" : `Quedan ${remaining} confirmaciones`} en esta planificación.`}
          </p>
        </div>
      ) : null}
      {shownNotice ? (
        <div className="mt-2.5">
          <TripNoticeBox notice={shownNotice} role="status" />
        </div>
      ) : null}
    </div>
  );
}

function NavigationLinks({
  plan,
  alternative,
}: {
  plan: TripPlan<Station>;
  alternative: AlternativeView<Station>;
}) {
  const stops = alternative.itinerary.stops.map((stop) => stop.location);
  const { origin, destination } = plan.session;
  return (
    <section
      aria-labelledby="trip-navigation-title"
      className="flex flex-col gap-2"
    >
      <h3
        id="trip-navigation-title"
        className="text-ink text-[0.9375rem] font-extrabold tracking-[-0.01em]"
      >
        Empezar a navegar
      </h3>
      <div className="flex flex-wrap gap-2">
        <a
          className="btn btn-soft"
          href={googleMapsDirectionsUrl(origin, stops, destination)}
          target="_blank"
          rel="noreferrer noopener"
        >
          <span className="optical">Google Maps</span>
          <span className="sr-only"> (se abre en otra pestaña)</span>
        </a>
        <a
          className="btn btn-soft"
          href={wazeUrl(stops[0] ?? destination)}
          target="_blank"
          rel="noreferrer noopener"
        >
          <span className="optical">
            {stops.length > 0 ? "Waze: primera parada" : "Waze"}
          </span>
          <span className="sr-only"> (se abre en otra pestaña)</span>
        </a>
      </div>
      <p className="text-muted text-[0.75rem] leading-4">
        Al pulsar, Google Maps recibe las coordenadas de salida, paradas y
        destino; Waze, solo las de la primera parada o el destino. Cada una
        calcula su propia ruta.
        {stops.length > 3
          ? " En el móvil, Google Maps puede admitir solo tres paradas intermedias."
          : ""}
      </p>
    </section>
  );
}

export interface TripPlanDetailsProps {
  plan: TripPlan<Station>;
  selection: TripSelection;
  selected: AlternativeView<Station>;
  status: DisplayStatus;
  attempt: ValidationAttempt | null;
  validating: boolean;
  validationNotice: TripNotice | null;
  vocabulary: EnergyVocabulary;
  tankCapacity: number;
  extraMinutes: number;
  advice: SmallStopAdvice<Station> | null;
  originName: string;
  destinationName: string;
  focusedStationId: string | null;
  onSelectStrategy: (strategy: StrategyId) => void;
  onSelectAlternative: (key: string) => void;
  onExtraMinutesChange: (minutes: number) => void;
  onValidate: () => void;
  onFocusStop: (stationId: string) => void;
  /** Provincias sin cargar: el plan solo compara las cargadas. */
  coverageNotice?: TripNotice | null;
}

export function TripPlanDetails(props: TripPlanDetailsProps) {
  const { plan, selected, vocabulary, advice } = props;
  const adviceText = advice ? describeSmallStopAdvice(advice) : null;
  const { itinerary } = selected;
  const choices = plan.front.length > 1;
  const pinned = props.selection.kind === "alternative";
  return (
    <div className="flex flex-col gap-4">
      {props.coverageNotice ? (
        <div data-coverage-notice>
          <TripNoticeBox notice={props.coverageNotice} role="status" />
        </div>
      ) : null}
      {choices ? (
        <div className="flex flex-col gap-3">
          <StrategyPicker
            plan={plan}
            selection={props.selection}
            selected={selected}
            onSelect={props.onSelectStrategy}
          />
          {pinned ? (
            <p className="text-muted text-[0.75rem] leading-4" role="status">
              Muestras una alternativa elegida en el mapa o sugerida. Elige una
              estrategia para volver a las recomendadas.
            </p>
          ) : null}
          <ExtraTimeSlider
            minutes={props.extraMinutes}
            onChange={props.onExtraMinutesChange}
          />
        </div>
      ) : null}

      {adviceText ? (
        <div
          className="rounded-xl bg-amber-50 px-3.5 py-3 text-[0.8125rem] leading-[1.15rem] text-amber-950"
          data-small-stop-advice
        >
          <p>
            <strong className="font-extrabold">{adviceText.title}</strong>{" "}
            {adviceText.detail}
          </p>
          {advice?.suggestion && adviceText.action ? (
            <button
              type="button"
              className="link-action press mt-1.5"
              onClick={() =>
                props.onSelectAlternative(
                  advice.suggestion!.alternative.itinerary.key,
                )
              }
            >
              {adviceText.action}
            </button>
          ) : null}
        </div>
      ) : null}

      <ValidationBlock
        plan={plan}
        alternative={selected}
        status={props.status}
        attempt={props.attempt}
        validating={props.validating}
        notice={props.validationNotice}
        onValidate={props.onValidate}
      />

      <ItineraryTimeline
        alternative={selected}
        originName={props.originName}
        destinationName={props.destinationName}
        vocabulary={vocabulary}
        smallPositions={advice?.positions ?? []}
        focusedStationId={props.focusedStationId}
        onFocusStop={props.onFocusStop}
      />

      <EnergyLevelChart
        profile={itinerary.fuelProfile}
        capacity={props.tankCapacity}
        reserve={itinerary.reserve}
        unit={vocabulary.unit}
        storageName={vocabulary.storageName}
        smallStops={advice?.positions ?? []}
      />

      {itinerary.stops.length > 0 ? (
        <TripTotals plan={plan} alternative={selected} />
      ) : null}

      {selected.itinerary.validation !== "infeasible" ? (
        <NavigationLinks plan={plan} alternative={selected} />
      ) : null}

      <div className="text-muted space-y-1 text-[0.75rem] leading-[1.15rem]">
        {itinerary.stops.length > 0 ? (
          <p>
            <strong className="text-ink-2">Ahorro</strong>: frente a parar en
            las gasolineras del itinerario más rápido sin comparar precios,
            comprando lo justo, con el mismo combustible al salir y al llegar.
            Incluye el combustible de los desvíos; no incluye peajes ni el valor
            de tu tiempo. Es estimado mientras el itinerario o la referencia
            usen tramos aproximados, aunque el itinerario esté confirmado.
          </p>
        ) : null}
        {plan.needsRefuel ? (
          <p>
            <strong className="text-ink-2">Ámbito</strong>:{" "}
            {formatCount(plan.scope.candidates)} gasolineras del recorrido
            evaluadas
            {plan.scope.unreachable.length > 0
              ? `; ${formatCount(plan.scope.unreachable.length)} sin ruta por carretera, excluidas`
              : ""}
            . El mejor itinerario lo es entre ellas
            {plan.exhaustive ? "" : " (búsqueda recortada por memoria)"}.
          </p>
        ) : null}
        <p>
          <strong className="text-ink-2">Precios oficiales</strong>: MITECO,
          descarga {formatRetrievedAt(plan.freshness.retrievedAt)}.
          {plan.freshness.stale ? (
            <strong className="text-amber-900"> Tienen más de 48 horas.</strong>
          ) : null}
        </p>
        <p>
          <strong className="text-ink-2">Rutas</strong>: consulta{" "}
          {formatRetrievedAt(plan.route.computedAt)}.{" "}
          <ClockIcon
            className="inline size-3 align-[-1px]"
            aria-hidden="true"
          />{" "}
          {vocabulary.stopName} estimado en{" "}
          {formatDuration(itinerary.stops[0]?.refuelSeconds ?? 300)} por parada.
        </p>
        <GeoapifyAttribution className="" />
      </div>
    </div>
  );
}
