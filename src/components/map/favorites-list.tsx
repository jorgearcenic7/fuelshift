import { PriceUnitLabel } from "@/components/price-unit";
import {
  formatKw,
  isChargingKey,
  type ChargingSiteSummary,
} from "@/domain/charging";
import type { PriceUnit } from "@/domain/fuel-units";
import {
  FUEL_LABELS,
  getStationPrice,
  type FuelCode,
  type Station,
} from "@/domain/stations";
import { formatPrice } from "@/lib/format";

import { BoltIcon, FuelPumpIcon, StarIcon } from "./icons";

// Acceso a los favoritos guardados en este navegador. La lista no aplica los
// filtros del mapa: un favorito oculto por un filtro sigue aquí y, al
// abrirlo, el mapa vuela hasta él. Una clave que ya no aparece en los datos
// publicados se marca y se puede quitar; no se borra sola, porque puede ser
// una baja temporal del registro.

/** `partial`: faltan provincias, así que una ausencia no se puede confirmar. */
export type FavoritesSourceState =
  | "loading"
  | "ready"
  | "partial"
  | "failed"
  | "discovery";

/**
 * Texto de un favorito que no está en los datos cargados. Solo con los datos
 * completos se afirma que ya no aparece; si no, se dice que no se pudo comprobar.
 */
export function missingFavoriteText(
  charging: boolean,
  state: FavoritesSourceState,
): string {
  if (state === "discovery")
    return "Este cargador sigue guardado. No se pudo verificar con los datos de respaldo.";
  if (state === "loading")
    return `Cargando ${charging ? "el cargador" : "la gasolinera"}…`;
  if (state === "failed")
    return `No se pudo comprobar: los datos de ${charging ? "recarga" : "carburantes"} no han cargado.`;
  if (state === "partial")
    return "No se pudo comprobar: algunas provincias no han cargado. Recarga la página para intentarlo de nuevo.";
  return `${charging ? "Este cargador" : "Esta gasolinera"} ya no aparece en los datos publicados.`;
}

export function FavoritesList({
  keys,
  blocked,
  stationsById,
  chargingByKey,
  fuel,
  unit,
  fuelState,
  chargingState,
  selectedId,
  onSelect,
  onRemove,
}: {
  keys: readonly string[];
  blocked: boolean;
  stationsById: ReadonlyMap<string, Station>;
  chargingByKey: ReadonlyMap<string, ChargingSiteSummary>;
  fuel: FuelCode;
  unit: PriceUnit;
  fuelState: FavoritesSourceState;
  chargingState: FavoritesSourceState;
  selectedId: string | null;
  onSelect: (key: string) => void;
  onRemove: (key: string) => void;
}) {
  return (
    <div className="flex flex-col gap-2">
      {blocked ? (
        <p
          className="mx-2.5 rounded-xl bg-amber-50 px-3 py-2 text-[0.8125rem] leading-5 text-amber-950"
          role="status"
        >
          Este navegador no permite guardar datos del sitio: los favoritos se
          mantendrán solo hasta cerrar la página.
        </p>
      ) : null}
      {keys.length === 0 ? (
        <div className="px-3 py-8 text-center">
          <StarIcon className="text-muted mx-auto size-5" />
          <p className="text-ink mt-2 text-[0.9375rem] font-bold">
            Aún no tienes favoritos.
          </p>
          <p className="text-muted mt-1 text-[0.8125rem] leading-5">
            Abre una gasolinera o un cargador y pulsa «Guardar en favoritos». Se
            guardan solo en este navegador.
          </p>
        </div>
      ) : (
        <ul aria-label="Favoritos guardados">
          {keys.map((key, index) => {
            const charging = isChargingKey(key);
            const station = charging ? null : (stationsById.get(key) ?? null);
            const site = charging ? (chargingByKey.get(key) ?? null) : null;
            const state = charging ? chargingState : fuelState;
            if (!station && !site) {
              return (
                <li
                  key={key}
                  className="flex items-center gap-2.5 rounded-xl px-2.5 py-2"
                >
                  {charging ? (
                    <BoltIcon className="text-muted size-4 shrink-0" />
                  ) : (
                    <FuelPumpIcon className="text-muted size-4 shrink-0" />
                  )}
                  <span
                    id={`favorite-missing-${index}`}
                    className="text-muted min-w-0 flex-1 text-[0.8125rem] leading-5"
                  >
                    {missingFavoriteText(charging, state)}
                  </span>
                  {state === "ready" ? (
                    <button
                      type="button"
                      className="link-action press min-h-11 shrink-0 px-1"
                      onClick={() => onRemove(key)}
                      // Puede haber varias filas así: el nombre dice qué quita
                      // y la descripción, de cuál se trata.
                      aria-label="Quitar de favoritos"
                      aria-describedby={`favorite-missing-${index}`}
                    >
                      Quitar
                    </button>
                  ) : null}
                </li>
              );
            }
            const selected = selectedId === key;
            const price = station ? getStationPrice(station, fuel) : null;
            return (
              <li key={key}>
                <button
                  type="button"
                  data-favorite-row={key}
                  onClick={() => onSelect(key)}
                  aria-pressed={selected}
                  className={`station-row grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2.5 rounded-xl px-2.5 py-2 text-left ${selected ? "bg-accent-soft" : ""}`}
                >
                  {site ? (
                    <BoltIcon className="size-4 shrink-0 text-[#5a37a6]" />
                  ) : (
                    <FuelPumpIcon className="text-accent-strong size-4 shrink-0" />
                  )}
                  <span className="min-w-0">
                    <span className="text-ink optical block truncate text-[0.9375rem] leading-tight font-bold">
                      {site
                        ? (site.name ?? site.operator)
                        : (station!.brand ?? "Sin rótulo")}
                    </span>
                    <span className="text-muted mt-0.5 block truncate text-[0.8125rem]">
                      <span className="sr-only">
                        {site ? "Cargador" : "Gasolinera"},{" "}
                      </span>
                      {site ? site.municipality : station!.municipality}
                    </span>
                  </span>
                  <span className="num text-ink-2 shrink-0 text-right text-[0.8125rem] font-bold">
                    {site ? (
                      site.groups.length ? (
                        `hasta ${formatKw(site.maxPowerKw)}`
                      ) : (
                        "Potencia no confirmada"
                      )
                    ) : price !== null ? (
                      <>
                        {formatPrice(price)}
                        <PriceUnitLabel unit={unit} visuallyHidden />
                      </>
                    ) : (
                      <span className="text-muted font-medium">
                        Sin {FUEL_LABELS[fuel]}
                      </span>
                    )}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
