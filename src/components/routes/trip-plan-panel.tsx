import { useEffect, useId, useState, type ReactNode } from "react";

import { BrandMark } from "@/components/map/brand-mark";
import { AlertIcon, ClockIcon, RouteIcon } from "@/components/map/icons";
import { AppIcon } from "@/components/map/navigation-links";
import { GeoapifyAttribution } from "@/components/refuel/geoapify-attribution";
import {
  energyVocabulary,
  formatQuantity,
  type EnergyVocabulary,
} from "@/domain/routes/energy";
import {
  canValidate,
  describeFullEnergyCost,
  describeNavigationHandoff,
  describeSaving,
  describeSmallStopAdvice,
  fullEnergyCost,
  googleMapsDirectionsUrl,
  remainingValidations,
  STATUS_COPY,
  STRATEGY_LABELS,
  STRATEGY_ORDER,
  alternativeForStrategy,
  wazeUrl,
  type DisplayStatus,
  type FullEnergyCost,
  type SmallStopAdvice,
  type TripNotice,
  type TripSelection,
  type ValidationAttempt,
} from "@/domain/routes/trip-view";
import { getBrandIdentity } from "@/domain/brands";
import { appleMapsDestinationUrl } from "@/domain/navigation-links";
import type { Coordinates, Station } from "@/domain/stations";
import { stopArrivals, type ArrivalState } from "@/domain/trip-plan/opening";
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
import { FillTankToggle } from "./fill-tank-toggle";
import type {
  ElectricAlternative,
  ElectricPlan,
} from "@/domain/electric-trip-plan/planner";
import {
  batteryProfile,
  describeEconomicChoice,
  describeElectricValidation,
  ELECTRIC_COVERAGE_COPY,
  electricEnergyCost,
  electricStopDistances,
  electricStopLocations,
  electricTimeBreakdown,
  type ElectricStrategyId,
  type ElectricValidationAttempt,
} from "@/domain/routes/electric-view";
import { standardLabel } from "@/domain/charging";
import { NO_DC_TIME_NOTICE } from "@/domain/electric-trip-plan/charging";
import { spentCredits, validationsUsed } from "@/domain/trip-plan/credits";
import { REST_POLICY, type RestEvent } from "@/domain/trip-plan/rests";
import {
  ROUTE_PUMP_LITRES_PER_MINUTE,
  ROUTE_REFUEL_BASE_SECONDS,
  ROUTE_REFUEL_FIXED_SECONDS,
} from "@/domain/routes/vehicle";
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
        <strong>{stopCountText(alternative.stops.length, vocabulary)}</strong>
        {/* Sin recargas no hay compra: «0,00 €» parecería un viaje gratis. */}
        {alternative.stops.length > 0 ? (
          <span>
            Coste de las recargas:{" "}
            {alternative.purchasedCostEuros === null
              ? "coste desconocido"
              : `${formatEuros(alternative.purchasedCostEuros)} estimados`}
          </span>
        ) : null}
        <span className="num">
          Llegas con {formatQuantity(alternative.finalSoc * 100, "%")}
        </span>
      </p>
      <p className="text-muted mt-1 text-xs">
        Batería y carga estimadas; disponibilidad sin verificar.
      </p>
    </JourneyHeadline>
  );
}

const ELECTRIC_STRATEGIES = [
  ["fastest", "Más rápida"],
  ["balanced", "Equilibrada"],
  ["economic", "Económica"],
] as const;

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
  originName,
  destinationName,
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
  /** Nombres cortos de los extremos para el itinerario. */
  originName?: string;
  destinationName?: string;
}) {
  const { vehicle, conditions } = plan.session.input;
  const vocabulary = energyVocabulary("electric");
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
  const distances = electricStopDistances(selected);
  const times = electricTimeBreakdown(plan, selected);
  const capacity = vehicle.usableCapacityKwh;
  // «Económica» y no «Más económica»: con el margen de 0,50 € puede no ser la
  // más barata, y la nota lo indica con el importe del mínimo estricto.
  return (
    <div className="space-y-5">
      {plan.freshness.stale ? (
        <TripNoticeBox
          notice={{
            tone: "warning",
            title: "Catálogo de cargadores con más de 48 horas",
            message: `Descarga de RIPREE (MITECO) del ${formatRetrievedAt(plan.freshness.retrievedAt)}. Conectores y potencias pueden haber cambiado.`,
          }}
        />
      ) : null}
      <div className="space-y-2">
        <fieldset className="trip-strategies">
          <legend className="sr-only">Estrategia de recarga</legend>
          {ELECTRIC_STRATEGIES.map(([id, label]) => {
            const alternative = plan.strategies[id];
            return (
              <label
                key={id}
                className="trip-strategy press"
                data-checked={strategy === id}
                aria-disabled={!alternative}
              >
                <input
                  type="radio"
                  name="electric-strategy"
                  className="sr-only"
                  checked={strategy === id}
                  disabled={!alternative}
                  aria-describedby={
                    id === "economic"
                      ? "electric-economic-reason"
                      : id === "balanced"
                        ? "electric-balanced-rule"
                        : undefined
                  }
                  onChange={() => onStrategy(id)}
                />
                <strong className="text-ink-2 block text-xs">{label}</strong>{" "}
                {alternative ? (
                  <StrategyFacts
                    seconds={alternative.durationSeconds}
                    meters={alternative.distanceMeters}
                    stops={stopCountText(alternative.stops.length, vocabulary)}
                    cost={
                      alternative.stops.length === 0
                        ? "sin compras"
                        : alternative.purchasedCostEuros === null
                          ? "coste desconocido"
                          : formatEuros(alternative.purchasedCostEuros)
                    }
                    arrival={formatQuantity(alternative.finalSoc * 100, "%")}
                  />
                ) : (
                  <span className="num block text-sm font-bold">
                    No evaluada
                  </span>
                )}
              </label>
            );
          })}
        </fieldset>
        <StrategyCaption stopNamePlural={vocabulary.stopNamePlural} />
      </div>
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
      <section
        aria-labelledby="electric-itinerary-title"
        className="flex flex-col gap-2"
      >
        <h3
          id="electric-itinerary-title"
          className="text-ink text-[0.9375rem] font-extrabold tracking-[-0.01em]"
        >
          Itinerario
        </h3>
        <ol className="trip-timeline">
          <TimelineEndpoint
            kind="origin"
            title={originName ? `Salida · ${originName}` : "Salida"}
            detail={`Sales con ${formatQuantity(conditions.initialStateOfCharge * 100, "%")} de batería`}
          />
          {selected.stops.map((stop, i) => {
            const label = labels[stop.connector.siteId];
            const focused = focusedId === stop.connector.siteId;
            const position = i + 1;
            return (
              <li
                key={`${stop.connector.siteId}-${stop.connector.connectorId}`}
                className="trip-timeline-item"
                data-kind="stop"
                data-trip-stop={stop.connector.siteId}
              >
                <span
                  aria-hidden="true"
                  className="trip-timeline-dot trip-stop-badge num"
                >
                  {position}
                </span>
                <div
                  className={`min-w-0 rounded-xl border px-3 pt-1 pb-3 ${focused ? "border-accent bg-accent-soft" : "border-line bg-surface"}`}
                >
                  <button
                    type="button"
                    className="text-ink min-h-11 w-full text-left font-extrabold break-words"
                    aria-pressed={focused}
                    onClick={() => onFocusStop(stop.connector.siteId)}
                  >
                    <span className="sr-only">Parada {position}: </span>
                    {label?.name ?? stop.connector.siteId}
                  </button>
                  {label ? (
                    <p className="text-muted text-xs break-words">
                      {label.municipality}
                      {label.address ? `, ${label.address}` : ""}
                    </p>
                  ) : null}
                  <p className="trip-stop-meta num">
                    <span>
                      km {formatCount(Math.round(distances[i] / 1000))}
                    </span>
                    <span>{standardLabel(stop.connector.standard)}</span>
                    <span>{stop.session.assessment.current}</span>
                    <span>
                      {stop.connector.maxPowerKw === null
                        ? "potencia no declarada"
                        : `${formatCount(stop.connector.maxPowerKw)} kW declarados`}
                    </span>
                  </p>
                  <p className="text-muted mt-1 text-xs">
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
                      <dt className="text-muted text-xs">
                        Energía suministrada
                      </dt>
                      <dd className="num">
                        {formatQuantity(stop.session.suppliedKwh, "kWh")}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-muted text-xs">
                        Almacenada en batería
                      </dt>
                      <dd className="num">
                        {formatQuantity(stop.session.storedKwh, "kWh")}
                      </dd>
                    </div>
                    <div className="col-span-2">
                      <dt className="text-muted text-xs">
                        Coste estimado de la recarga
                      </dt>
                      <dd
                        className={
                          stop.quote.status === "priced" ? "num font-bold" : ""
                        }
                      >
                        {stop.quote.status === "priced"
                          ? formatEuros(stop.quote.totalEuros)
                          : "Desconocido: no hay una tarifa con precio final aplicable"}
                      </dd>
                    </div>
                  </dl>
                  <p className="text-muted mt-2 text-xs wrap-anywhere">
                    Disponibilidad y horario a tu llegada sin verificar.
                    Identificadores: {stop.connector.siteId} /{" "}
                    {stop.connector.evseId} / {stop.connector.connectorId}
                  </p>
                </div>
              </li>
            );
          })}
          <TimelineEndpoint
            kind="destination"
            title={destinationName ? `Llegada · ${destinationName}` : "Llegada"}
            detail={`Llegas con ${formatQuantity(selected.finalSoc * 100, "%")} de batería, sobre una reserva del ${formatQuantity(vehicle.reserveStateOfCharge * 100, "%")}`}
          />
        </ol>
        {!selected.stops.length ? (
          <p className="text-muted text-sm">
            Llegas sin recargar. La energía que ya llevabas también tiene un
            coste, aunque no se puede valorar sin una compra.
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
          </span>{" "}
          (
          <span className="whitespace-nowrap">
            {formatQuantity(selected.finalSoc * capacity, "kWh")}
          </span>
          ).
        </p>
      </section>
      {selected.stops.length > 0 ? (
        <dl className="bg-mist/70 grid grid-cols-2 gap-x-4 gap-y-3 rounded-2xl px-4 py-3 sm:grid-cols-3">
          <Metric
            label="Conducción"
            value={formatDuration(times.drivingSeconds)}
            hint={`directa ${formatDuration(times.directSeconds)}`}
          />
          <Metric
            label="Desvíos"
            value={`+${formatDuration(times.extraDrivingSeconds)}`}
            hint={`+${formatKilometres(times.extraDistanceMeters)}`}
          />
          <Metric
            label="Recargas"
            value={formatDuration(times.chargingSeconds)}
            hint={`${formatDuration(times.activeChargingSeconds)} cargando y ${formatDuration(times.operationalSeconds)} de maniobra y pago`}
          />
        </dl>
      ) : null}
      <RestAdvice
        rests={times.rests}
        restSeconds={times.restSeconds}
        totalSeconds={times.drivingSeconds + times.chargingSeconds}
      />
      <EnergyCostSummary
        stops={selected.stops.length}
        purchasedEuros={selected.purchasedCostEuros}
        purchasedQuantity={selected.stops.reduce(
          (total, stop) => total + stop.session.suppliedKwh,
          0,
        )}
        purchasedQuantityLabel="suministrados"
        cost={electricEnergyCost(plan, selected)}
        vocabulary={vocabulary}
        note="Solo se valoran tus tarifas personales, no precios oficiales; por eso no se calcula ahorro."
      />
      <NavigationLinks
        origin={plan.session.input.origin}
        stops={electricStopLocations(plan, selected)}
        destination={plan.session.input.destination}
      />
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

function StatusChip({ status }: { status: DisplayStatus }) {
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
        <span className="font-bold">{stopCountText(stops, vocabulary)}</span>
        {stops > 0 ? (
          <>
            <span aria-hidden="true" className="text-muted">
              ·
            </span>
            <span className="num font-bold">
              <span className="sr-only">Pagas </span>
              {formatEuros(itinerary.outlay)}
            </span>
            <span aria-hidden="true" className="text-muted">
              ·
            </span>
            {alternative.saving.kind === "unavailable" &&
            alternative.saving.reason === "different-arrival-fuel" ? (
              <span className="text-muted">
                Llegas con{" "}
                {formatQuantity(itinerary.arrivalFuel, vocabulary.unit)}
              </span>
            ) : (
              <SavingValue alternative={alternative} />
            )}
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
  vocabulary,
  onSelect,
}: {
  plan: TripPlan<Station>;
  selection: TripSelection;
  selected: AlternativeView<Station>;
  vocabulary: EnergyVocabulary;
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
            </span>{" "}
            <StrategyFacts
              seconds={alternative.itinerary.totalSeconds}
              meters={alternative.itinerary.distanceMeters}
              stops={stopCountText(
                alternative.itinerary.stops.length,
                vocabulary,
              )}
              cost={
                alternative.itinerary.stops.length === 0
                  ? "sin compras"
                  : formatEuros(alternative.itinerary.outlay)
              }
              arrival={formatQuantity(
                alternative.itinerary.arrivalFuel,
                vocabulary.unit,
              )}
            />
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

const ARRIVAL_STATE_COPY: Record<ArrivalState, string> = {
  open: "abierta",
  closing: "pero cierra si haces los descansos",
  closed: "cerrada a esa hora",
  unknown: "horario sin confirmar",
};

/** «a las 23:40», con el día si no es el de la salida. */
function formatArrivalTime(
  time: number,
  departAt: number,
  timeZone: string | null,
): string {
  const zone = timeZone ? { timeZone } : {};
  const day = (value: number) =>
    new Date(value).toLocaleDateString("es-ES", { weekday: "long", ...zone });
  const clock = new Date(time).toLocaleTimeString("es-ES", {
    hour: "2-digit",
    minute: "2-digit",
    ...zone,
  });
  const article = clock.startsWith("01") ? "a la" : "a las";
  return day(time) === day(departAt)
    ? `${article} ${clock}`
    : `el ${day(time)} ${article} ${clock}`;
}

function ItineraryTimeline({
  alternative,
  originName,
  destinationName,
  vocabulary,
  smallPositions,
  focusedStationId,
  onFocusStop,
  departAt,
  calculatedAt,
  approximateAccess,
}: {
  alternative: AlternativeView<Station>;
  departAt: number | null;
  calculatedAt: string;
  /** Modo de reserva: el desvío de cada parada no está medido por carretera. */
  approximateAccess: boolean;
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
  const arrivals = departAt === null ? null : stopArrivals(itinerary, departAt);
  const approximate =
    approximateAccess &&
    itinerary.stops.length > 0 &&
    itinerary.validation !== "validated";
  const usesReserve =
    itinerary.stops.length > 0 &&
    itinerary.stops[0].arrivalFuel < itinerary.reserve - 0.05;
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
      {approximate ? (
        <p
          className="rounded-2xl bg-amber-50 px-4 py-3 text-[0.8125rem] leading-5 text-amber-950"
          data-approximate-notice
        >
          <strong className="font-extrabold">Desvíos aproximados.</strong> Ahora
          mismo no quedan consultas gratuitas para medir el desvío por
          carretera. La ruta es real, pero el desvío a cada gasolinera es un
          cálculo nuestro, por lo alto. Antes de salir, confírmalo con la ruta
          real.
        </p>
      ) : null}
      {usesReserve ? (
        <p
          className="bg-mist/70 text-ink-2 rounded-2xl px-4 py-3 text-[0.8125rem] leading-5"
          data-reserve-notice
        >
          <strong className="text-ink font-extrabold">
            Sales con muy poco.
          </strong>{" "}
          Para llegar a la primera gasolinera gastas parte de la reserva: llegas
          con{" "}
          <span className="num">
            {formatQuantity(itinerary.stops[0].arrivalFuel, unit)}
          </span>
          , y tu mínimo es{" "}
          <span className="num">{formatQuantity(itinerary.reserve, unit)}</span>
          . Por eso la parada está cerca.
        </p>
      ) : null}
      <ol className="trip-timeline">
        <TimelineEndpoint
          kind="origin"
          title={`Salida · ${originName}`}
          detail={`Sales ${departAt === null ? "" : `${formatArrivalTime(departAt, Date.parse(calculatedAt), null)} `}con ${formatQuantity(itinerary.initialFuel, unit)}`}
        />
        {itinerary.stops.map((stop) => {
          const small = smallPositions.includes(stop.position);
          const arrival = arrivals?.[stop.position - 1];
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
                <span className="flex items-center justify-between gap-3">
                  <span className="flex min-w-0 items-center gap-2.5">
                    <BrandMark
                      identity={getBrandIdentity(stop.station.brand)}
                    />
                    <span className="text-ink min-w-0 text-[0.875rem] font-extrabold break-words">
                      <span className="sr-only">Parada {stop.position}: </span>
                      {stop.name ?? "Sin rótulo"}
                    </span>
                  </span>
                  <span className="num text-ink shrink-0 text-[0.9375rem] font-extrabold">
                    {formatEuros(stop.cost)}
                  </span>
                </span>
                <span className="text-muted block text-[0.75rem] leading-4 break-words">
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
                {arrival && departAt !== null ? (
                  <span
                    className="num text-ink-2 mt-1 block text-[0.8125rem] leading-[1.15rem]"
                    data-arrival-state={arrival.state}
                  >
                    Llegas{" "}
                    {formatArrivalTime(
                      arrival.time,
                      departAt,
                      arrival.timeZone,
                    )}
                    ,{" "}
                    <strong
                      className={`font-extrabold ${arrival.state === "open" ? "" : "text-amber-900"}`}
                    >
                      {ARRIVAL_STATE_COPY[arrival.state]}
                    </strong>
                  </span>
                ) : null}
                <span className="trip-stop-meta num">
                  <span>
                    km{" "}
                    {formatCount(
                      Math.round(stop.cumulativeDistanceMeters / 1000),
                    )}
                  </span>
                  {stop.detour ? (
                    <span>
                      {approximate ? "unos " : "+"}
                      {formatDuration(stop.detour.durationSeconds)} de desvío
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
        <TimelineEndpoint
          kind="destination"
          title={`Llegada · ${destinationName}`}
          detail={`Llegas con ${formatQuantity(itinerary.arrivalFuel, unit)}, con autonomía de ${formatKilometres(itinerary.arrivalRangeMeters)} por encima de la reserva`}
        />
      </ol>
    </section>
  );
}

/** Supuesto de duración de cada repostaje (ADR 0016), según la unidad del producto. */
function refuelAssumption(unit: string): string {
  return unit === "L"
    ? `Repostaje: ${formatDuration(ROUTE_REFUEL_BASE_SECONDS)} por parada más el llenado a ${formatCount(ROUTE_PUMP_LITRES_PER_MINUTE)} L/min.`
    : `Repostaje estimado en ${formatDuration(ROUTE_REFUEL_FIXED_SECONDS)} por parada.`;
}

/**
 * Descansos recomendados por la DGT (ADR 0016). Se muestran aparte: no
 * cambian las paradas elegidas ni el tiempo que comparan las estrategias.
 */
function RestAdvice({
  rests,
  restSeconds,
  totalSeconds,
}: {
  rests: readonly RestEvent[];
  restSeconds: number;
  totalSeconds: number;
}) {
  if (rests.length === 0) return null;
  const restMinutes = formatDuration(REST_POLICY.restSeconds);
  return (
    <section
      className="bg-mist/70 text-ink-2 rounded-2xl px-4 py-3 text-[0.8125rem] leading-5"
      aria-label="Descansos recomendados"
      data-trip-rests
    >
      <p>
        <strong className="text-ink font-extrabold">
          Con descansos: {formatDuration(totalSeconds + restSeconds)}
        </strong>{" "}
        <span className="num">(+{formatDuration(restSeconds)})</span>
      </p>
      <ul className="mt-1 list-disc space-y-0.5 pl-5">
        {rests.map((rest) =>
          rest.kind === "stop" ? (
            <li key={`stop-${rest.stop}`}>
              Aprovecha la parada {rest.stop} para descansar: alárgala{" "}
              <span className="num">{formatDuration(rest.extraSeconds)}</span>.
            </li>
          ) : (
            <li key={`road-${rest.drivenSeconds}`}>
              Descanso de <span className="num">{restMinutes}</span> en ruta,
              hacia el km{" "}
              <span className="num">
                {formatCount(Math.round(rest.drivenMeters / 1000))}
              </span>{" "}
              (tras{" "}
              <span className="num">{formatDuration(rest.drivenSeconds)}</span>{" "}
              al volante).
            </li>
          ),
        )}
      </ul>
      <p className="text-muted mt-1 text-xs">
        La DGT recomienda parar cada 2 horas o 200 km al menos {restMinutes}.
        Una parada de {restMinutes} o más ya cuenta como descanso.
      </p>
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
        hint={`${formatCount(itinerary.stops.length)} ${itinerary.stops.length === 1 ? "parada" : "paradas"}, con el llenado`}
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
  // El límite por minuto se muestra junto al botón, con cuenta atrás, en vez
  // de un aviso grande que parece un error del cálculo ya hecho.
  const retryAfter = shownNotice?.retryAfterSeconds ?? null;
  const rateLimited = retryAfter !== null;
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
          {rateLimited ? (
            <RetryButton
              seconds={retryAfter}
              onValidate={onValidate}
              disabled={validating || remaining === 0}
            />
          ) : (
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
          )}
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
      {shownNotice && !rateLimited ? (
        <div className="mt-2.5">
          <TripNoticeBox notice={shownNotice} role="status" />
        </div>
      ) : null}
      {rateLimited ? (
        <p
          className="text-ink-2 mt-2 text-[0.75rem] leading-4"
          role="status"
          data-rate-limited
        >
          <strong className="font-extrabold">
            Límite temporal de búsquedas.
          </strong>{" "}
          El cálculo de arriba sigue siendo válido. Si tras el minuto vuelve a
          salir, has llegado al máximo diario de búsquedas.
        </p>
      ) : null}
    </div>
  );
}

/** Botón de confirmar bloqueado durante el minuto del límite, con cuenta atrás. */
function RetryButton({
  seconds,
  onValidate,
  disabled,
}: {
  seconds: number;
  onValidate: () => void;
  disabled: boolean;
}) {
  const [end] = useState(() => Date.now() + seconds * 1000);
  const [now, setNow] = useState(() => Date.now());
  const left = Math.max(0, Math.ceil((end - now) / 1000));
  useEffect(() => {
    if (left === 0) return;
    const timer = window.setTimeout(() => setNow(Date.now()), 1000);
    return () => window.clearTimeout(timer);
  }, [left, now]);
  return (
    <button
      type="button"
      className="btn btn-primary"
      onClick={onValidate}
      disabled={disabled || left > 0}
      aria-describedby="trip-validation-hint"
    >
      <RouteIcon className="size-4" />
      <span className="optical num">
        {left > 0 ? `Confirmar en ${left} s` : "Confirmar con la ruta real"}
      </span>
    </button>
  );
}

/** Bloque plegable del resultado: lo secundario queda a un toque. */
function Disclosure({
  title,
  hint,
  open = false,
  children,
}: {
  title: string;
  hint?: string;
  open?: boolean;
  children: ReactNode;
}) {
  return (
    <details className="trip-disclosure" open={open}>
      <summary>
        <span className="text-ink font-extrabold">{title}</span>
        {hint ? (
          <span className="text-muted num font-semibold">{hint}</span>
        ) : null}
      </summary>
      <div className="flex flex-col gap-4 pt-3">{children}</div>
    </details>
  );
}

function stopCountText(count: number, vocabulary: EnergyVocabulary): string {
  return count === 0
    ? `Sin ${vocabulary.stopNamePlural}`
    : `${formatCount(count)} ${count === 1 ? vocabulary.stopName : vocabulary.stopNamePlural}`;
}

/**
 * Cifras de una estrategia en su tarjeta, en el mismo orden en las tres para
 * compararlas de un vistazo. Sin recortes: a 320 px cada línea se parte.
 */
function StrategyFacts({
  seconds,
  meters,
  stops,
  cost,
  arrival,
}: {
  seconds: number;
  meters: number;
  stops: string;
  cost: string;
  arrival: string;
}) {
  return (
    <>
      <span className="num text-ink block text-[0.9375rem] leading-5 font-extrabold">
        {formatDuration(seconds)}
      </span>{" "}
      <span className="num text-ink-2 block text-[0.75rem] leading-4 font-semibold">
        {formatKilometres(meters)}
      </span>{" "}
      <span className="text-ink-2 block text-[0.75rem] leading-4 font-semibold">
        {stops}
      </span>{" "}
      <span className="num text-muted block text-[0.75rem] leading-4 font-semibold">
        <span className="sr-only">pagas </span>
        {cost}
      </span>{" "}
      <span className="num text-muted block text-[0.75rem] leading-4 font-semibold">
        llegas con {arrival}
      </span>
    </>
  );
}

function StrategyCaption({ stopNamePlural }: { stopNamePlural: string }) {
  return (
    <p className="text-muted text-[0.75rem] leading-4">
      Cada opción muestra duración total, distancia, {stopNamePlural}, lo que
      pagas en ellas y la energía al llegar. Son estimaciones sobre las
      estaciones evaluadas, no un óptimo garantizado.
    </p>
  );
}

function TimelineEndpoint({
  kind,
  title,
  detail,
}: {
  kind: "origin" | "destination";
  title: string;
  detail: string;
}) {
  return (
    <li className="trip-timeline-item" data-kind={kind}>
      <span
        aria-hidden="true"
        className={`trip-timeline-dot place-dot place-dot-${kind}`}
      />
      <div className="min-w-0">
        <p className="text-ink text-[0.875rem] font-bold break-words">
          {title}
        </p>
        <p className="text-muted num text-[0.75rem] leading-4">{detail}</p>
      </div>
    </li>
  );
}

/**
 * Lo pagado en las paradas frente al coste de toda la energía consumida. El
 * segundo siempre lleva su supuesto: con energía inicial sin precio es una
 * estimación, nunca un importe garantizado.
 */
function EnergyCostSummary({
  stops,
  purchasedEuros,
  purchasedQuantity,
  purchasedQuantityLabel,
  cost,
  vocabulary,
  note,
}: {
  stops: number;
  /** null si alguna compra no tiene precio. */
  purchasedEuros: number | null;
  purchasedQuantity: number;
  purchasedQuantityLabel: string;
  cost: FullEnergyCost;
  vocabulary: EnergyVocabulary;
  note?: string;
}) {
  const titleId = useId();
  const { unit } = vocabulary;
  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-2">
      <h3
        id={titleId}
        className="text-ink text-[0.9375rem] font-extrabold tracking-[-0.01em]"
      >
        Coste de la energía
      </h3>
      <dl className="grid grid-cols-1 gap-2 min-[360px]:grid-cols-2">
        <div className="bg-mist/70 min-w-0 rounded-xl px-3 py-2.5">
          <dt className="text-muted text-[0.6875rem] leading-4 font-bold">
            Comprada en las paradas{stops > 0 ? " (estimado)" : ""}
          </dt>
          <dd className="num text-ink text-[0.9375rem] leading-5 font-extrabold">
            {stops === 0
              ? "Sin compras"
              : purchasedEuros === null
                ? "Desconocido"
                : formatEuros(purchasedEuros)}
          </dd>
          <dd className="text-muted num text-[0.6875rem] leading-4">
            {stops === 0
              ? `Sin ${vocabulary.stopNamePlural}`
              : `${formatQuantity(purchasedQuantity, unit)} ${purchasedQuantityLabel} en ${stopCountText(stops, vocabulary).toLowerCase()}`}
          </dd>
        </div>
        <div className="bg-mist/70 min-w-0 rounded-xl px-3 py-2.5">
          <dt className="text-muted text-[0.6875rem] leading-4 font-bold">
            {/* Siempre estimado: el consumo lo es aunque el precio sea tuyo. */}
            Coste energético completo (estimado)
          </dt>
          <dd className="num text-ink text-[0.9375rem] leading-5 font-extrabold">
            {cost.kind === "known" ? formatEuros(cost.euros) : "Sin valorar"}
          </dd>
          <dd className="text-muted num text-[0.6875rem] leading-4">
            {formatQuantity(cost.balance.consumed, unit)} consumidos en el viaje
          </dd>
        </div>
      </dl>
      <p className="text-muted text-[0.75rem] leading-4">
        {describeFullEnergyCost(cost, vocabulary)}
        {note ? ` ${note}` : ""}
      </p>
    </section>
  );
}

/**
 * Enlaces a servicios externos de navegación; FuelShift no guía con GPS. Se
 * dice antes de pulsar qué coordenadas recibe cada uno y sus límites.
 */
const NAV_SECONDARY =
  "press text-ink-2 hover-fine:bg-mist inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-full px-3 text-[0.875rem] font-bold shadow-[inset_0_0_0_1px_var(--line)]";

function NavigationLinks({
  origin,
  stops,
  destination,
}: {
  origin: Coordinates;
  stops: readonly Coordinates[];
  destination: Coordinates;
}) {
  const id = useId();
  const handoff = describeNavigationHandoff(stops.length);
  const first = stops[0] ?? destination;
  const others = [
    ["Waze", wazeUrl(first), "waze"],
    ["Apple Maps", appleMapsDestinationUrl(first), "apple"],
  ] as const;
  return (
    <section aria-labelledby={`${id}-title`} className="flex flex-col gap-2">
      <h3
        id={`${id}-title`}
        className="text-ink text-[0.9375rem] font-extrabold tracking-[-0.01em]"
      >
        Empezar a navegar
      </h3>
      <a
        className="btn btn-primary min-h-12 text-[0.9375rem]"
        href={googleMapsDirectionsUrl(origin, stops, destination)}
        target="_blank"
        rel="noopener noreferrer"
        aria-describedby={
          handoff.limit ? `${id}-google ${id}-limit` : `${id}-google`
        }
      >
        <AppIcon app="google" />
        <span className="optical">Ir con Google Maps</span>
        <span className="sr-only">
          {" "}
          (servicio externo, se abre en otra pestaña)
        </span>
      </a>
      <div className="flex gap-2">
        {others.map(([label, href, app]) => (
          <a
            key={label}
            className={NAV_SECONDARY}
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            aria-describedby={`${id}-waze`}
          >
            <AppIcon app={app} />
            <span className="optical">{label}</span>
            <span className="sr-only">
              {" "}
              (servicio externo, se abre en otra pestaña)
            </span>
          </a>
        ))}
      </div>
      <p className="text-muted text-[0.75rem] leading-4">
        <span id={`${id}-google`}>{handoff.google}</span>{" "}
        <span id={`${id}-waze`}>{handoff.waze}</span> Cada aplicación calcula su
        propia ruta.
      </p>
      {handoff.limit ? (
        <p
          id={`${id}-limit`}
          className="text-[0.75rem] leading-4 font-semibold text-amber-900"
        >
          {handoff.limit}
        </p>
      ) : null}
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
  fillTank: boolean;
  /** Mínimo por parada con este vehículo. */
  minPurchase: number;
  onFillTankChange: (fillTank: boolean) => void;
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
      {plan.freshness.stale ? (
        <TripNoticeBox
          notice={{
            tone: "warning",
            title: "Precios con más de 48 horas",
            message: `La última descarga de MITECO es del ${formatRetrievedAt(plan.freshness.retrievedAt)}. Los importes pueden no coincidir con los precios actuales.`,
          }}
        />
      ) : null}
      {props.coverageNotice ? (
        <div data-coverage-notice>
          <TripNoticeBox notice={props.coverageNotice} role="status" />
        </div>
      ) : null}
      {plan.needsRefuel ? (
        <FillTankToggle
          checked={props.fillTank}
          disabled={props.validating}
          onChange={props.onFillTankChange}
        />
      ) : null}
      <ItineraryTimeline
        alternative={selected}
        departAt={plan.session.departAt}
        calculatedAt={plan.route.computedAt}
        approximateAccess={plan.session.approximateAccess}
        originName={props.originName}
        destinationName={props.destinationName}
        vocabulary={vocabulary}
        smallPositions={advice?.positions ?? []}
        focusedStationId={props.focusedStationId}
        onFocusStop={props.onFocusStop}
      />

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

      {selected.itinerary.validation !== "infeasible" ? (
        <NavigationLinks
          origin={plan.session.origin}
          stops={itinerary.stops.map((stop) => stop.location)}
          destination={plan.session.destination}
        />
      ) : null}

      <div className="trip-disclosures">
        {choices ? (
          <Disclosure
            title="Otras opciones"
            hint="Más rápida, más económica"
            open={pinned}
          >
            <StrategyPicker
              plan={plan}
              selection={props.selection}
              selected={selected}
              vocabulary={vocabulary}
              onSelect={props.onSelectStrategy}
            />
            <StrategyCaption stopNamePlural={vocabulary.stopNamePlural} />
            {pinned ? (
              <p className="text-muted text-[0.75rem] leading-4" role="status">
                Muestras una alternativa elegida en el mapa o sugerida. Elige
                una estrategia para volver a las recomendadas.
              </p>
            ) : null}
            <ExtraTimeSlider
              minutes={props.extraMinutes}
              onChange={props.onExtraMinutesChange}
            />
          </Disclosure>
        ) : null}

        <Disclosure
          title={`${vocabulary.storageName.charAt(0).toUpperCase()}${vocabulary.storageName.slice(1)} y descansos`}
        >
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
          <RestAdvice
            rests={itinerary.rests}
            restSeconds={itinerary.restSeconds}
            totalSeconds={itinerary.totalSeconds}
          />
        </Disclosure>

        <Disclosure title="Coste y cómo se calcula">
          <EnergyCostSummary
            stops={itinerary.stops.length}
            purchasedEuros={itinerary.outlay}
            purchasedQuantity={itinerary.purchased}
            purchasedQuantityLabel="comprados"
            cost={fullEnergyCost(selected)}
            vocabulary={vocabulary}
          />
          <div className="text-muted space-y-1 text-[0.75rem] leading-[1.15rem]">
            {itinerary.stops.length > 0 ? (
              <p>
                <strong className="text-ink-2">Ahorro</strong>: frente a parar
                en las gasolineras del itinerario más rápido sin comparar
                precios, comprando lo justo, con el mismo combustible al salir y
                al llegar. Incluye el combustible de los desvíos; no incluye
                peajes ni el valor de tu tiempo. Es estimado mientras el
                itinerario o la referencia usen tramos aproximados, aunque el
                itinerario esté confirmado.
              </p>
            ) : null}
            {plan.needsRefuel ? (
              <p>
                <strong className="text-ink-2">Cantidad por parada</strong>:{" "}
                {props.fillTank
                  ? "en todas se llena el depósito"
                  : `al menos ${formatQuantity(props.minPurchase, vocabulary.unit)}`}
                . Al comparar opciones, lo que te sobra al llegar se descuenta
                al precio más bajo del recorrido.
              </p>
            ) : null}
            {plan.needsRefuel && plan.session.departAt !== null ? (
              <p>
                <strong className="text-ink-2">Horarios</strong>: los que
                publica MITECO, a la hora a la que llegas
                {plan.session.closedStations > 0
                  ? `; ${formatCount(plan.session.closedStations)} del recorrido descartadas por estar cerradas`
                  : ""}
                . No incluyen festivos ni los descansos que hagas.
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
                . Las estrategias comparan solo esas gasolineras
                {plan.exhaustive
                  ? ""
                  : " y la búsqueda se ha recortado por memoria"}
                : no es un óptimo garantizado.
              </p>
            ) : null}
            <p>
              <strong className="text-ink-2">Precios oficiales</strong>: MITECO,
              descarga {formatRetrievedAt(plan.freshness.retrievedAt)}.
              {plan.freshness.stale ? (
                <strong className="text-amber-900">
                  {" "}
                  Tienen más de 48 horas.
                </strong>
              ) : null}
            </p>
            <p>
              <strong className="text-ink-2">Rutas</strong>: consulta{" "}
              {formatRetrievedAt(plan.route.computedAt)}, sin contar atascos: en
              ciudad y en hora punta puede tardar más.{" "}
              <ClockIcon
                className="inline size-3 align-[-1px]"
                aria-hidden="true"
              />{" "}
              {refuelAssumption(vocabulary.unit)}
            </p>
          </div>
        </Disclosure>
      </div>

      <GeoapifyAttribution className="text-muted text-[0.75rem]" />
    </div>
  );
}
