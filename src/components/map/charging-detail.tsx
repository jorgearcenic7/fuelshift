import { useEffect, useRef, useState } from "react";

import {
  ChargingGenerationMismatchError,
  type ChargingDetailStore,
  type ChargingIndex,
} from "@/data/charging";
import {
  chargingKey,
  describeGroups,
  describeOpeningHours,
  formatKw,
  INCONSISTENT_POWER_NOTE,
  latestUpdate,
  formatRevePriceComponent,
  describeReveRestrictions,
  reveTariffTiming,
  simpleReveEnergyPrice,
  POWER_TYPE_LABELS,
  standardLabel,
  type ChargingSiteDetail,
  type ChargingSiteSummary,
} from "@/domain/charging";
import type { Coordinates } from "@/domain/stations";
import { formatRetrievedAt } from "@/lib/format";

import { AlertIcon, BoltIcon, ClockIcon, CloseIcon, PinIcon } from "./icons";
import { InstallationActions } from "./installation-actions";
import { NavigationLinks } from "./navigation-links";

// Ficha de un emplazamiento de recarga. Lo esencial (operador, potencia,
// conectores) sale del índice y se ve al instante; dirección completa,
// horario y cada punto de recarga llegan del archivo provincial, solo al
// abrir la ficha. Las tarifas se muestran únicamente si REVE las publica;
// su importe energético no se confunde con el coste total de la sesión.

type DetailState =
  | { status: "loading" }
  | { status: "ready"; detail: ChargingSiteDetail }
  | { status: "missing" }
  | { status: "error"; message: string };

/** Fecha local sin zona de RIPREE: se muestra tal cual, sin convertirla. */
function formatLocalDate(value: string): string {
  const [date, time] = value.split("T");
  const [year, month, day] = (date ?? "").split("-");
  return `${day}/${month}/${year}${time ? ` ${time.slice(0, 5)}` : ""}`;
}

export function ChargingDetail({
  site,
  index,
  store,
  onReloadIndex,
  userLocation,
  onClose,
}: {
  site: ChargingSiteSummary;
  index: ChargingIndex;
  store: ChargingDetailStore;
  /** Recarga el índice si el detalle es de una publicación más nueva. */
  onReloadIndex: () => Promise<ChargingIndex>;
  userLocation: Coordinates | null;
  onClose: () => void;
}) {
  const [state, setState] = useState<DetailState>({ status: "loading" });
  // Solo cuenta los reintentos manuales: cambiarlo vuelve a pedir el detalle.
  const [retry, setRetry] = useState(0);
  // El índice se recarga como mucho una vez por ficha (el padre la monta con
  // `key` por emplazamiento). Es una referencia y no estado para no repetir
  // la petición con el índice viejo mientras llega el nuevo.
  const reloadedRef = useRef(false);

  useEffect(() => {
    if (index.discovery) return;
    const controller = new AbortController();
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setState({ status: "loading" });
    store
      .load(index, site.provinceId, controller.signal)
      .then((details) => {
        const detail = details.sites.get(site.id);
        setState(detail ? { status: "ready", detail } : { status: "missing" });
      })
      .catch(async (error: unknown) => {
        if (controller.signal.aborted) return;
        const mismatch = error instanceof ChargingGenerationMismatchError;
        if (mismatch && !reloadedRef.current) {
          // Se publicó una versión nueva: se recarga el índice y, al cambiar
          // `index`, este efecto vuelve a pedir el detalle. Mientras tanto la
          // ficha sigue «cargando», sin anunciar un error que se corregirá.
          reloadedRef.current = true;
          try {
            await onReloadIndex();
            return;
          } catch {
            if (controller.signal.aborted) return;
          }
        }
        setState({
          status: "error",
          message: mismatch
            ? "Los datos de recarga se han actualizado. Recarga la página para ver la ficha."
            : "No se pudo cargar el detalle de este punto de recarga.",
        });
      });
    return () => controller.abort();
  }, [index, site.id, site.provinceId, store, onReloadIndex, retry]);

  const detail =
    !index.discovery && state.status === "ready" ? state.detail : null;
  const updated = detail ? latestUpdate(detail) : null;
  const [tariffNow] = useState(() => Date.now());
  const simplePrice = detail ? simpleReveEnergyPrice(detail, tariffNow) : null;
  const reveStatus = detail?.evses.some((evse) => evse.reve?.tariffStatus === "reported")
    ? "reported"
    : detail?.evses.some((evse) => evse.reve !== null)
      ? "other"
      : "unknown";
  const street = detail?.address ?? site.address;
  const place = [detail?.postalCode, site.municipality]
    .filter(Boolean)
    .join(" ");
  // Sin calle no se ofrece copiar: el municipio solo no sirve para llegar.
  const copyableAddress = street
    ? [street, place].filter(Boolean).join(", ")
    : null;

  return (
    <div className="flex flex-col gap-5 px-5 pt-2 pb-6" data-charging-detail>
      <div className="-mx-1 flex items-center justify-between">
        <button
          type="button"
          onClick={onClose}
          className="link-action press group px-1"
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            className="size-4"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="m15 6-6 6 6 6" />
          </svg>
          Volver a la lista
        </button>
        <button
          type="button"
          onClick={onClose}
          className="press text-muted hover-fine:bg-[rgb(15_29_46/6%)] hover-fine:text-ink grid size-11 place-items-center rounded-xl transition-colors duration-150"
          aria-label="Cerrar ficha del punto de recarga"
        >
          <CloseIcon className="size-[1.125rem]" />
        </button>
      </div>

      <div className="charging-card">
        <div className="flex items-start gap-3">
          <span className="charging-mark" aria-hidden="true">
            <BoltIcon className="size-5" />
          </span>
          <div className="min-w-0">
            <h2
              id="station-detail-title"
              tabIndex={-1}
              className="text-ink optical rounded-sm text-[1.25rem] leading-tight font-extrabold tracking-[-0.02em] [overflow-wrap:anywhere]"
            >
              {site.name ?? site.operator}
            </h2>
            <p className="text-muted mt-0.5 text-[0.8125rem] leading-snug [overflow-wrap:anywhere]">
              {site.operator || "Operador no informado"}
            </p>
          </div>
        </div>
        <p className="num mt-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span className="text-ink text-[1.75rem] leading-none font-extrabold tracking-[-0.03em]">
            {site.groups.length
              ? formatKw(site.maxPowerKw)
              : "Potencia no confirmada"}
          </span>
          {site.evseCount !== null ? (
            <span className="text-ink-2 text-[0.875rem] font-bold">
              {site.powerInconsistent ? "máximo declarado" : "máximo"} ·{" "}
              {site.evseCount}{" "}
              {site.evseCount === 1 ? "punto de recarga" : "puntos de recarga"}
            </span>
          ) : null}
        </p>
        <p className="text-ink-2 num mt-2 text-[0.875rem] leading-5">
          {describeGroups(site.groups)}
        </p>
        {site.groups.some((group) => group.inconsistent) ? (
          <p
            className="mt-2 flex gap-1.5 rounded-lg bg-amber-50 px-2.5 py-2 text-[0.75rem] leading-4 text-amber-950"
            data-power-warning
          >
            <AlertIcon className="mt-px size-3.5 shrink-0" />
            <span>{INCONSISTENT_POWER_NOTE}</span>
          </p>
        ) : null}
        <dl className="charging-unknowns mt-3">
          <div>
            <dt>Precio</dt>
            <dd>
              {simplePrice ? (
                <>
                  {formatRevePriceComponent(simplePrice.component, "EUR")}
                  <span className="text-muted mt-1 block text-[0.75rem] font-normal">
                    Solo componente de energía. REVE (Red Eléctrica). Actualizado{" "}
                    <time dateTime={simplePrice.updatedAt}>
                      {formatRetrievedAt(simplePrice.updatedAt)}
                    </time>
                    .
                  </span>
                </>
              ) : reveStatus === "reported" ? (
                "Consultar tarifas y condiciones por punto"
              ) : (
                "No informado"
              )}
            </dd>
          </div>
          <div>
            <dt>Disponibilidad</dt>
            <dd>No informada</dd>
          </div>
        </dl>
        <p className="text-muted mt-2 text-[0.75rem] leading-4">
          {index.discovery
            ? "No se han confirmado horarios, precios ni disponibilidad en este modo."
            : reveStatus === "reported"
              ? "RIPREE aporta el catálogo; los importes y condiciones de REVE (Red Eléctrica) se detallan por punto. No se informa de disponibilidad en tiempo real."
              : reveStatus === "other"
                ? "REVE no ha comunicado tarifas aplicables para este punto. No se informa de disponibilidad en tiempo real."
                : "RIPREE no publica precios ni disponibilidad. No hay tarifas REVE verificadas para esta ficha."}
        </p>
      </div>

      <InstallationActions
        installationKey={chargingKey(site.id)}
        name={site.name ?? site.operator}
        address={copyableAddress}
        kind="charging"
      />

      <NavigationLinks destination={site.location} origin={userLocation} />

      <dl className="text-ink-2 flex flex-col gap-2.5 text-[0.875rem] leading-5">
        <div className="flex gap-2.5">
          <dt className="text-muted mt-0.5 shrink-0">
            <PinIcon className="size-4" />
            <span className="sr-only">Dirección</span>
          </dt>
          <dd>
            {detail?.address ?? site.address ?? "Dirección no informada"}
            <span className="text-muted block text-[0.8125rem]">
              {detail?.postalCode ? `${detail.postalCode}, ` : ""}
              {site.municipality}
            </span>
            {detail?.parkingType ? (
              <span className="text-muted block text-[0.8125rem]">
                {detail.parkingType.charAt(0)}
                {detail.parkingType.slice(1).toLocaleLowerCase("es")}
              </span>
            ) : null}
          </dd>
        </div>
        <div className="flex gap-2.5">
          <dt className="text-muted mt-0.5 shrink-0">
            <ClockIcon className="size-4" />
            <span className="sr-only">Horario</span>
          </dt>
          <dd>
            {detail
              ? describeOpeningHours(detail.openingHours).map((line) => (
                  <span key={line} className="block">
                    {line}
                  </span>
                ))
              : index.discovery
                ? "Horario no confirmado"
                : "Cargando horario…"}
          </dd>
        </div>
      </dl>

      {!index.discovery ? (
        <section
          aria-labelledby="charging-evses-title"
          className="flex flex-col gap-2"
        >
          <h3
            id="charging-evses-title"
            className="text-ink text-[0.9375rem] font-extrabold tracking-[-0.01em]"
          >
            Puntos de recarga
          </h3>
          {state.status === "loading" ? (
            <div aria-hidden="true" className="flex flex-col gap-2">
              {Array.from(
                { length: Math.min(site.evseCount ?? 0, 3) },
                (_, key) => (
                  <div
                    key={key}
                    className="bg-mist h-14 animate-pulse rounded-xl"
                  />
                ),
              )}
            </div>
          ) : null}
          <p className="sr-only" role="status" aria-live="polite">
            {state.status === "loading"
              ? "Cargando el detalle del punto de recarga."
              : ""}
          </p>
          {state.status === "error" || state.status === "missing" ? (
            <div
              className="rounded-xl bg-amber-50 px-3.5 py-3 text-[0.8125rem] leading-5 text-amber-950"
              role="alert"
            >
              {state.status === "missing"
                ? "Este punto de recarga ya no figura en los datos publicados."
                : state.message}
              {state.status === "error" ? (
                <button
                  type="button"
                  className="link-action press mt-1 block"
                  onClick={() => {
                    reloadedRef.current = false;
                    setRetry((value) => value + 1);
                  }}
                >
                  Reintentar
                </button>
              ) : null}
            </div>
          ) : null}
          {detail ? (
            <ol className="flex flex-col gap-2">
              {detail.evses.map((evse) => (
                <li key={evse.id} className="charging-evse">
                  <p className="text-ink-2 flex flex-wrap items-baseline justify-between gap-x-3 text-[0.75rem]">
                    <span className="font-mono [overflow-wrap:anywhere]">
                      {evse.id}
                    </span>
                    <span className="text-muted">
                      {evse.accessible === true
                        ? "Accesible"
                        : evse.accessible === false
                          ? "No accesible"
                          : "Accesibilidad no informada"}
                    </span>
                  </p>
                  {evse.reve?.tariffStatus === "reported" ? (
                    <div className="mt-2 space-y-3" data-reve-tariffs>
                      {evse.reve.tariffs.map((attachment, attachmentIndex) => (
                        <div
                          key={attachmentIndex}
                          className="rounded-lg border border-border px-3 py-2 text-[0.8125rem] leading-5"
                        >
                          <p className="text-ink font-bold">
                            {attachment.connector
                              ? standardLabel(attachment.connector.standard)
                              : "Conector REVE sin tipo confirmado"}
                            {attachment.ripreeConnectorId
                              ? ` · conector RIPREE ${attachment.ripreeConnectorId}`
                              : " · sin correspondencia individual confirmada"}
                          </p>
                          {attachment.tariffs.map((tariff) => {
                            const timing = reveTariffTiming(tariff, tariffNow);
                            if (timing === "expired") return null;
                            return (
                              <div key={tariff.id} className="mt-2">
                                <p className="text-ink-2 font-semibold">
                                  {timing === "future" ? "Tarifa futura" : "Tarifa publicada"}
                                  {tariff.type ? ` · ${tariff.type}` : ""}
                                </p>
                                {tariff.elements.map((element, index) => (
                                  <div key={index} className="mt-1">
                                    <ul className="list-disc space-y-0.5 pl-5">
                                      {element.priceComponents.map((component, componentIndex) => (
                                        <li key={componentIndex}>
                                          {formatRevePriceComponent(component, tariff.currency)}
                                          {component.stepSize > 1
                                            ? ` · tramo mínimo: ${component.stepSize} ${component.type === "ENERGY" ? "Wh" : component.type === "FLAT" ? "unidad" : "s"}`
                                            : ""}
                                        </li>
                                      ))}
                                    </ul>
                                    {element.restrictions ? (
                                      <p className="text-muted mt-1">
                                        Condiciones: {describeReveRestrictions(element.restrictions)}
                                      </p>
                                    ) : null}
                                  </div>
                                ))}
                                {tariff.minPrice || tariff.maxPrice ? (
                                  <p className="text-muted mt-1">
                                    {tariff.minPrice
                                      ? `Mínimo: ${(tariff.minPrice.inclVat ?? tariff.minPrice.exclVat).replace(".", ",")} ${tariff.currency}${tariff.minPrice.inclVat === null ? " sin IVA" : " IVA incluido"}.`
                                      : ""}
                                    {tariff.maxPrice
                                      ? ` Máximo: ${(tariff.maxPrice.inclVat ?? tariff.maxPrice.exclVat).replace(".", ",")} ${tariff.currency}${tariff.maxPrice.inclVat === null ? " sin IVA" : " IVA incluido"}.`
                                      : ""}
                                  </p>
                                ) : null}
                                <p className="text-muted mt-1 text-[0.75rem]">
                                  Fuente: REVE (Red Eléctrica) · Actualizado{" "}
                                  <time dateTime={tariff.updatedAt}>
                                    {formatRetrievedAt(tariff.updatedAt)}
                                  </time>
                                  {timing === "future" && tariff.startAt ? (
                                    <> · Aplicable desde {formatRetrievedAt(tariff.startAt)}</>
                                  ) : null}
                                  {tariff.endAt ? (
                                    <> · Hasta {formatRetrievedAt(tariff.endAt)}</>
                                  ) : null}
                                </p>
                              </div>
                            );
                          })}
                        </div>
                      ))}
                    </div>
                  ) : evse.reve?.tariffStatus === "ambiguous" ? (
                    <p className="text-muted mt-2 text-[0.75rem]">
                      Tarifas REVE no atribuibles: identificador ambiguo.
                    </p>
                  ) : evse.reve?.tariffStatus === "expired" ? (
                    <p className="text-muted mt-2 text-[0.75rem]">
                      Las tarifas conocidas de REVE han caducado.
                    </p>
                  ) : null}
                  <ul className="mt-1 flex flex-col gap-0.5">
                    {evse.connectors.map((connector) => {
                      return (
                        <li
                          key={connector.id}
                          className="num text-ink text-[0.875rem] leading-5"
                        >
                          <strong className="font-extrabold">
                            {standardLabel(connector.standard)}
                          </strong>{" "}
                          {formatKw(connector.maxPowerKw)}
                          <span className="text-muted">
                            {", "}
                            {POWER_TYPE_LABELS[connector.powerType]},{" "}
                            {connector.format === "CABLE"
                              ? "con cable"
                              : "toma"}
                            {connector.maxVoltageV
                              ? `, ${connector.maxVoltageV} V`
                              : ""}
                            {connector.maxAmperageA
                              ? `, ${connector.maxAmperageA} A`
                              : ""}
                          </span>
                          {connector.powerInconsistent ? (
                            <span
                              className="block text-[0.75rem] leading-4 text-amber-900"
                              data-power-warning
                            >
                              Potencia declarada, incoherente con la tensión y
                              la intensidad declaradas.
                            </span>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                </li>
              ))}
            </ol>
          ) : null}
        </section>
      ) : null}

      <p className="text-muted text-[0.75rem] leading-[1.125rem]">
        {index.discovery ? (
          <>
            Fuente de respaldo: DGT (DATEX II). Publicación{" "}
            <time dateTime={index.discovery.reportedAt}>
              {formatRetrievedAt(index.discovery.reportedAt)}
            </time>
            .
          </>
        ) : (
          <>
            Fuente: registro RIPREE del Ministerio para la Transición Ecológica
            (CC BY 4.0), con transformaciones de FuelShift. Descarga{" "}
            {formatRetrievedAt(index.retrievedAt)}.
          </>
        )}
        {updated
          ? ` Última actualización del operador en RIPREE: ${formatLocalDate(updated)} (hora local sin zona declarada).`
          : ""}
      </p>
    </div>
  );
}
