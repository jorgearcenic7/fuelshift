import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { CloseIcon } from "@/components/map/icons";
import { STANDARD_LABELS } from "@/domain/charging";
import { availableRangeKm } from "@/domain/electric-trip-plan/vehicle";
import type { PersonalTariff } from "@/domain/electric-trip-plan/tariffs";
import {
  validElectricProfile,
  type PlannerPreferences,
  type ElectricProfile,
} from "@/domain/routes/planner-preferences";
import { DEFAULT_ROUTE_VEHICLE } from "@/domain/routes/vehicle";
import {
  DEFAULT_COMBUSTION_NAME,
  DEFAULT_ELECTRIC_DEPARTURE,
  DEFAULT_ELECTRIC_NAME,
  duplicateName,
  MAX_VEHICLE_PROFILES,
  normalizeProfileName,
  PROFILE_NAME_MAX_LENGTH,
  profileSummary,
  type VehicleProfile,
} from "@/domain/routes/vehicle-profiles";
import { formatCount } from "@/lib/format";
import type { VehicleProfilesController } from "./use-vehicle-profiles";
import { CombustionVehicleForm } from "./vehicle-dialog";

// Solo dígitos con una coma o un punto decimal. `Number()` también aceptaría
// «0x1A» o «1e1» y guardaría 26 o 10 sin que la persona lo hubiera escrito.
const DECIMAL_TEXT = /^(?:\d+(?:[.,]\d*)?|[.,]\d+)$/;
/** Convierte el texto editado; NaN si está vacío o no es un número decimal. */
export const decimal = (value: string) => {
  const text = value.trim();
  return DECIMAL_TEXT.test(text) ? Number(text.replace(",", ".")) : NaN;
};
/** Importe opcional: vacío es «sin dato» (null), nunca cero. */
export const optionalDecimal = (value: string) =>
  value.trim() ? decimal(value) : null;
export const input = (value: number | null | undefined) => {
  if (value === undefined || value === null) return "";
  const text = String(value);
  // Un importe muy pequeño se mostraría como «1e-7», que ya no se admite.
  return (
    /e/i.test(text) ? value.toFixed(20).replace(/\.?0+$/, "") : text
  ).replace(".", ",");
};
type AmountKey = "pricePerKwh" | "sessionFeeEuros";
const NO_AMOUNTS: Record<AmountKey, string> = {
  pricePerKwh: "",
  sessionFeeEuros: "",
};
// Identificadores oficiales del catálogo RIPREE, con nombre comprensible.
const CONNECTOR_SCOPE_LABELS = {
  siteId: "Identificador de la instalación",
  evseId: "Identificador del punto de recarga (EVSE)",
  connectorId: "Identificador del conector",
} as const;
type Fields =
  | "capacity"
  | "consumption"
  | "reserve"
  | "dc"
  | "ac"
  | "minutes"
  | "taper";

/**
 * Formulario del perfil eléctrico. Recoge solo características del vehículo;
 * la batería al salir se recuerda en el perfil y se cambia en el buscador.
 */
function ElectricVehicleForm({
  profile: electric,
  departure,
  header,
  footer,
  onAttempt,
  onSave,
}: {
  profile: ElectricProfile | null;
  /** Batería al salir guardada en el perfil (fracción de 0 a 1). */
  departure: number;
  header: ReactNode;
  footer: ReactNode;
  onAttempt: () => boolean;
  onSave: (electric: ElectricProfile) => void;
}) {
  const [fields, setFields] = useState<Record<Fields, string>>({
    capacity: input(electric?.vehicle.usableCapacityKwh),
    consumption: input(electric?.vehicle.consumptionKwhPer100Km),
    reserve: input(electric ? electric.vehicle.reserveStateOfCharge * 100 : 10),
    dc: input(electric?.vehicle.dcMaxPowerKw),
    ac: input(electric?.vehicle.acMaxPowerKw),
    minutes: input(
      electric?.vehicle.chargeSeconds10To80
        ? electric.vehicle.chargeSeconds10To80 / 60
        : null,
    ),
    taper: input(electric?.vehicle.taperAtFull ?? 0.25),
  });
  const [standards, setStandards] = useState<readonly string[]>(
    electric?.vehicle.connectorStandards ?? [],
  );
  const [acOnly, setAcOnly] = useState(electric?.vehicle.acOnly ?? false);
  const [includeAc, setIncludeAc] = useState(
    electric?.conditions.includeAc ?? false,
  );
  const [powerSide, setPowerSide] = useState(
    electric?.vehicle.powerReferenceSide ?? "unknown",
  );
  const [timeSource, setTimeSource] = useState(
    electric?.vehicle.chargeTimeSource ?? "",
  );
  const [tariffs, setTariffs] = useState<PersonalTariff[]>(
    electric?.tariffs ?? [],
  );
  // Los importes se editan como texto y solo se convierten al guardar: así
  // «0,» o «0,40» no pierden caracteres mientras se escriben.
  const [amounts, setAmounts] = useState<
    Record<string, Record<AmountKey, string>>
  >(() =>
    Object.fromEntries(
      (electric?.tariffs ?? []).map((tariff) => [
        tariff.id,
        {
          pricePerKwh: input(tariff.pricePerKwh),
          sessionFeeEuros: input(tariff.sessionFeeEuros),
        },
      ]),
    ),
  );
  const amountText = (id: string, key: AmountKey) =>
    (amounts[id] ?? NO_AMOUNTS)[key];
  const [submitted, setSubmitted] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const title = useId();
  const draft: ElectricProfile = {
    vehicle: {
      usableCapacityKwh: decimal(fields.capacity),
      consumptionKwhPer100Km: decimal(fields.consumption),
      reserveStateOfCharge: decimal(fields.reserve) / 100,
      connectorStandards: standards,
      dcMaxPowerKw: acOnly || !fields.dc.trim() ? null : decimal(fields.dc),
      acMaxPowerKw: !fields.ac.trim() ? null : decimal(fields.ac),
      acOnly,
      chargeSeconds10To80:
        acOnly || !fields.minutes.trim() ? null : decimal(fields.minutes) * 60,
      chargeTimeSource: acOnly || !fields.minutes.trim() ? null : timeSource,
      taperAtFull: decimal(fields.taper),
      powerReferenceSide: powerSide,
    },
    conditions: {
      // El nivel al salir no se edita aquí; si la nueva reserva lo supera,
      // la salida pasa a la reserva (se avisa junto al campo).
      initialStateOfCharge: Math.max(departure, decimal(fields.reserve) / 100),
      includeAc: acOnly || includeAc,
    },
    tariffs: tariffs.map((tariff) => ({
      ...tariff,
      pricePerKwh: optionalDecimal(amountText(tariff.id, "pricePerKwh")),
      sessionFeeEuros: optionalDecimal(
        amountText(tariff.id, "sessionFeeEuros"),
      ),
    })),
  };
  let valid =
    validElectricProfile(draft) &&
    (!draft.conditions.includeAc || draft.vehicle.acMaxPowerKw !== null) &&
    (acOnly
      ? draft.vehicle.acMaxPowerKw !== null
      : draft.vehicle.dcMaxPowerKw !== null);
  let range: number | null = null;
  if (valid) {
    try {
      range = availableRangeKm(
        draft.vehicle,
        draft.conditions.initialStateOfCharge,
      );
    } catch {
      // Valores finitos extremos pueden desbordar el cálculo; se pide corregirlos.
      valid = false;
    }
  }
  // Marca por campo, solo tras intentar guardar. Refleja las reglas del
  // dominio para señalar dónde corregir; la decisión sigue siendo `valid`.
  const value = (key: Fields) => decimal(fields[key]);
  const positiveValue = (key: Fields) => value(key) > 0;
  const percent = (key: Fields) => value(key) >= 0 && value(key) <= 100;
  const optionalPositive = (key: Fields) =>
    !fields[key].trim() || positiveValue(key);
  const fieldValid: Record<Fields, boolean> = {
    capacity: positiveValue("capacity"),
    consumption: positiveValue("consumption"),
    reserve: percent("reserve"),
    dc: acOnly || positiveValue("dc"),
    ac: acOnly || includeAc ? positiveValue("ac") : optionalPositive("ac"),
    minutes: acOnly || optionalPositive("minutes"),
    taper: positiveValue("taper") && value("taper") <= 1,
  };
  const field = (key: Fields, label: string, hint?: string) => (
    <label className="text-ink-2 block text-[0.8125rem] font-bold" key={key}>
      {label}
      <input
        className={`control num mt-1.5 ${submitted && !valid && !fieldValid[key] ? "border-dear" : ""}`}
        type="text"
        inputMode="decimal"
        value={fields[key]}
        onChange={(event) =>
          setFields((current) => ({ ...current, [key]: event.target.value }))
        }
        aria-invalid={submitted && !valid && !fieldValid[key]}
        aria-describedby={hint ? `${title}-${key}` : undefined}
      />
      {hint ? (
        <span
          id={`${title}-${key}`}
          className="text-muted mt-1 block text-xs font-medium"
        >
          {hint}
        </span>
      ) : null}
    </label>
  );
  function updateTariff(index: number, patch: Partial<PersonalTariff>) {
    setTariffs((current) =>
      current.map((tariff, i) =>
        i === index ? { ...tariff, ...patch } : tariff,
      ),
    );
  }
  const commonStandards = [
    "IEC_62196_T2_COMBO",
    "IEC_62196_T2",
    "CHADEMO",
    "IEC_62196_T1",
  ];
  const connectorChoice = (code: string) => (
    <label
      key={code}
      className="flex min-h-11 items-center gap-2 text-[0.8125rem]"
    >
      <input
        type="checkbox"
        className="trip-checkbox"
        checked={standards.includes(code)}
        onChange={(event) =>
          setStandards((current) =>
            event.target.checked
              ? [...current, code]
              : current.filter((value) => value !== code),
          )
        }
      />
      {STANDARD_LABELS[code] ?? code}
    </label>
  );
  const departurePercent = Math.round(departure * 100);
  const raisesDeparture =
    percent("reserve") && value("reserve") / 100 > departure;
  return (
    <form
      ref={formRef}
      className="flex flex-col gap-5"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        setSubmitted(true);
        if (!onAttempt()) return;
        if (!valid) {
          requestAnimationFrame(() =>
            formRef.current
              ?.querySelector<HTMLElement>('[role="alert"]')
              ?.focus(),
          );
          return;
        }
        onSave(draft);
      }}
    >
      {header}
      <fieldset className="min-w-0">
        <legend className="text-ink mb-3 text-[0.9375rem] font-extrabold">
          Vehículo
        </legend>
        <div className="flex flex-col gap-5">
          <div className="grid grid-cols-2 gap-3">
            {field(
              "capacity",
              "Batería útil (kWh)",
              "Capacidad utilizable, no capacidad bruta",
            )}
            {field(
              "consumption",
              "Consumo (kWh/100 km)",
              "Energía desde la batería",
            )}
            {field(
              "reserve",
              "Reserva mínima (%)",
              raisesDeparture
                ? `Supera la batería al salir (${formatCount(departurePercent)} %): al guardar, la salida pasará a la reserva.`
                : "Durante todo el recorrido y al llegar",
            )}
          </div>
          <label className="flex min-h-11 items-center gap-3 text-[0.8125rem]">
            <input
              type="checkbox"
              className="trip-checkbox"
              checked={acOnly}
              onChange={(event) => setAcOnly(event.target.checked)}
            />
            Mi vehículo carga exclusivamente en AC
          </label>
          <div className="grid grid-cols-2 gap-3">
            {!acOnly ? field("dc", "Potencia máxima DC (kW)") : null}
            {field(
              "ac",
              "Cargador embarcado AC (kW)",
              acOnly
                ? "Necesario para este vehículo"
                : "Opcional si no incluyes AC",
            )}
          </div>
          <label className="text-ink-2 text-[0.8125rem] font-bold">
            Referencia de las potencias
            <select
              className="control mt-1.5"
              value={powerSide}
              onChange={(event) =>
                setPowerSide(event.target.value as typeof powerSide)
              }
            >
              <option value="unknown">No conozco el lado de referencia</option>
              <option value="vehicle-input">Entrada al vehículo</option>
            </select>
          </label>
          <fieldset>
            <legend className="text-ink-2 text-[0.8125rem] font-bold">
              Conectores compatibles
            </legend>
            <div className="mt-1 grid grid-cols-2 gap-x-3">
              {commonStandards.map(connectorChoice)}
            </div>
            <details>
              <summary className="text-muted flex min-h-11 cursor-pointer items-center text-[0.8125rem] font-bold">
                Otros conectores
                {standards.some((code) => !commonStandards.includes(code))
                  ? " (con selección guardada)"
                  : ""}
              </summary>
              <div className="grid grid-cols-2 gap-x-3">
                {[...new Set([...Object.keys(STANDARD_LABELS), ...standards])]
                  .filter((code) => !commonStandards.includes(code))
                  .map(connectorChoice)}
              </div>
            </details>
          </fieldset>
          <p className="text-ink-2 text-[0.8125rem]" aria-live="polite">
            {range === null
              ? "Completa los datos de tu vehículo para estimar la autonomía."
              : `Saliendo con la batería al ${formatCount(Math.round(draft.conditions.initialStateOfCharge * 100))} %, autonomía estimada hasta la reserva: ${Math.floor(range)} km. El nivel al salir se cambia en el buscador.`}
          </p>
          <p className="text-muted text-xs leading-5">
            Estimación de FuelShift: rendimiento de carga del 90 % y 3 minutos
            operativos por parada. No confirma colas, ocupación, temperatura ni
            potencia sostenida.{" "}
            {acOnly
              ? "AC se estima a potencia constante."
              : !fields.minutes.trim()
                ? "Tiempo estimado sin dato 10–80 %; referencia basada en la potencia máxima indicada."
                : "Curva DC aproximada, no curva certificada del fabricante."}{" "}
            {!acOnly
              ? `Fracción de potencia al 100 %: τ = ${fields.taper}; AC ${includeAc ? "incluido" : "desactivado"}. `
              : ""}
            {powerSide === "unknown"
              ? "El lado de referencia de la potencia no está verificado."
              : ""}
          </p>
          <details className="border-line border-t pt-2">
            <summary className="text-ink-2 flex min-h-11 cursor-pointer items-center text-[0.875rem] font-bold">
              Configuración avanzada
            </summary>
            <div className="mt-3 flex flex-col gap-4">
              {!acOnly ? (
                <>
                  <div className="grid grid-cols-2 gap-3">
                    {field(
                      "minutes",
                      "Carga DC 10–80 % (min)",
                      "Opcional; tiempo efectivo sin conexión ni pago",
                    )}
                    {field(
                      "taper",
                      "Fracción de potencia al 100 % (τ)",
                      "Mayor que 0 y hasta 1; supuesto inicial 0,25",
                    )}
                  </div>
                  <label className="text-ink-2 text-[0.8125rem] font-bold">
                    Origen del tiempo 10–80 %
                    <input
                      className="control mt-1.5"
                      value={timeSource}
                      onChange={(event) => setTimeSource(event.target.value)}
                      placeholder="Por ejemplo, ficha técnica o medición propia"
                    />
                  </label>
                  <label className="flex min-h-11 items-center gap-3 text-[0.8125rem]">
                    <input
                      type="checkbox"
                      className="trip-checkbox"
                      checked={includeAc}
                      onChange={(event) => setIncludeAc(event.target.checked)}
                    />
                    Incluir también cargadores AC
                  </label>
                </>
              ) : null}
              <p className="text-muted text-xs leading-5">
                Tarifas personalizadas: simulaciones aportadas por ti, no
                precios oficiales. Sin una tarifa final suficiente, la
                estrategia económica no se puede evaluar. Indica expresamente
                cero si no hay cargo fijo.
              </p>
              {tariffs.map((tariff, index) => (
                <fieldset key={tariff.id} className="border-line border-t pt-3">
                  <legend className="text-ink-2 text-[0.8125rem] font-bold">
                    Tarifa personalizada {index + 1}
                  </legend>
                  <div className="mt-2 flex flex-col gap-3">
                    <label className="text-[0.8125rem]">
                      Origen
                      <input
                        className="control mt-1"
                        value={tariff.source}
                        onChange={(event) =>
                          updateTariff(index, { source: event.target.value })
                        }
                      />
                    </label>
                    <label className="text-[0.8125rem]">
                      Ámbito
                      <select
                        className="control mt-1"
                        value={tariff.scope.kind}
                        onChange={(event) =>
                          updateTariff(index, {
                            scope:
                              event.target.value === "operator"
                                ? { kind: "operator", operatorId: "" }
                                : event.target.value === "connector"
                                  ? {
                                      kind: "connector",
                                      siteId: "",
                                      evseId: "",
                                      connectorId: "",
                                    }
                                  : { kind: "general" },
                          })
                        }
                      >
                        <option value="general">
                          General: simulación para todas las opciones
                        </option>
                        <option value="operator">Operador</option>
                        <option value="connector">Conector concreto</option>
                      </select>
                    </label>
                    {tariff.scope.kind === "operator" ? (
                      <label className="text-[0.8125rem]">
                        Identificador del operador
                        <input
                          className="control mt-1"
                          value={tariff.scope.operatorId}
                          onChange={(event) =>
                            updateTariff(index, {
                              scope: {
                                kind: "operator",
                                operatorId: event.target.value,
                              },
                            })
                          }
                        />
                      </label>
                    ) : tariff.scope.kind === "connector" ? (
                      (["siteId", "evseId", "connectorId"] as const).map(
                        (key) => (
                          <label key={key} className="text-[0.8125rem]">
                            {CONNECTOR_SCOPE_LABELS[key]}
                            <input
                              className="control mt-1"
                              value={
                                tariff.scope.kind === "connector"
                                  ? tariff.scope[key]
                                  : ""
                              }
                              onChange={(event) => {
                                if (tariff.scope.kind === "connector")
                                  updateTariff(index, {
                                    scope: {
                                      ...tariff.scope,
                                      [key]: event.target.value,
                                    },
                                  });
                              }}
                            />
                          </label>
                        ),
                      )
                    ) : null}
                    <div className="grid grid-cols-2 gap-3">
                      {(["pricePerKwh", "sessionFeeEuros"] as const).map(
                        (key) => {
                          const text = amountText(tariff.id, key);
                          const amount = optionalDecimal(text);
                          // Vacío se admite; un texto debe ser un importe ≥ 0.
                          const invalid =
                            submitted &&
                            amount !== null &&
                            !(Number.isFinite(amount) && amount >= 0);
                          const errorId = `${title}-tarifa-${index}-${key}-error`;
                          return (
                            <label key={key} className="text-[0.8125rem]">
                              {key === "pricePerKwh"
                                ? "Precio final (€/kWh)"
                                : "Cargo fijo (€/sesión)"}
                              <input
                                className={`control num mt-1 ${invalid ? "border-dear" : ""}`}
                                type="text"
                                inputMode="decimal"
                                value={text}
                                aria-invalid={invalid}
                                aria-describedby={invalid ? errorId : undefined}
                                onChange={(event) => {
                                  const value = event.target.value;
                                  setAmounts((current) => ({
                                    ...current,
                                    [tariff.id]: {
                                      ...(current[tariff.id] ?? NO_AMOUNTS),
                                      [key]: value,
                                    },
                                  }));
                                }}
                              />
                              {invalid ? (
                                <span
                                  id={errorId}
                                  className="text-dear mt-1 block text-xs font-bold"
                                >
                                  Escribe un importe de 0 o más, solo con cifras
                                  y una coma o un punto (por ejemplo, 0,45).
                                </span>
                              ) : null}
                            </label>
                          );
                        },
                      )}
                    </div>
                    <label className="flex min-h-11 items-center gap-3 text-[0.8125rem]">
                      <input
                        type="checkbox"
                        className="trip-checkbox"
                        checked={
                          tariff.taxes === "included" &&
                          tariff.otherCharges === "none" &&
                          tariff.restrictions === "none"
                        }
                        onChange={(event) =>
                          updateTariff(index, {
                            taxes: event.target.checked
                              ? "included"
                              : "unknown",
                            otherCharges: event.target.checked
                              ? "none"
                              : "unknown",
                            restrictions: event.target.checked
                              ? "none"
                              : "unsupported",
                          })
                        }
                      />
                      Confirmo impuestos incluidos, sin otros cargos ni
                      restricciones
                    </label>
                    <button
                      type="button"
                      className="btn btn-soft"
                      onClick={() =>
                        setTariffs((current) =>
                          current.filter((_, i) => i !== index),
                        )
                      }
                    >
                      Quitar tarifa {index + 1}
                    </button>
                  </div>
                </fieldset>
              ))}
              <button
                type="button"
                className="btn btn-soft"
                onClick={() =>
                  setTariffs((current) => [
                    ...current,
                    {
                      id: `personal-${Date.now()}-${current.length}`,
                      scope: { kind: "general" },
                      source: "",
                      currency: "EUR",
                      energyUnit: "kWh",
                      pricePerKwh: null,
                      sessionFeeEuros: null,
                      taxes: "unknown",
                      otherCharges: "unknown",
                      restrictions: "none",
                    },
                  ])
                }
              >
                Añadir tarifa personalizada
              </button>
            </div>
          </details>
        </div>
      </fieldset>
      {submitted && !valid ? (
        <p
          tabIndex={-1}
          role="alert"
          className="text-dear text-[0.8125rem] font-bold"
        >
          Revisa los datos: capacidad, consumo y potencia deben ser positivos;
          la reserva, de 0 a 100; elige al menos un conector. Si indicas 10–80
          %, añade su origen y un τ válido. Las tarifas deben tener origen y
          ámbito válidos, con importes no negativos.
        </p>
      ) : null}
      {footer}
    </form>
  );
}

const KIND_LABELS = {
  combustion: "Combustión",
  electric: "Eléctrico",
} as const;
type Kind = keyof typeof KIND_LABELS;
const suggestedName = (kind: Kind) =>
  kind === "electric" ? DEFAULT_ELECTRIC_NAME : DEFAULT_COMBUSTION_NAME;

/**
 * Nombre, tipo y características de un perfil. Un perfil existente conserva
 * su tipo; para otro tipo se crea un perfil nuevo y así no se pierde nada.
 */
export function ProfileEditor({
  profile,
  kind,
  onKindChange,
  footer,
  onSave,
}: {
  /** null: perfil nuevo. */
  profile: VehicleProfile | null;
  kind: Kind;
  onKindChange: (kind: Kind) => void;
  footer: ReactNode;
  onSave: (profile: VehicleProfile) => void;
}) {
  const nameId = useId();
  const nameRef = useRef<HTMLInputElement>(null);
  const [typedName, setTypedName] = useState<string | null>(
    profile?.name ?? null,
  );
  const [nameSubmitted, setNameSubmitted] = useState(false);
  // Mientras no se escriba, el nombre propuesto sigue al tipo elegido.
  const name = typedName ?? suggestedName(kind);
  const normalized = normalizeProfileName(name);
  const nameInvalid = nameSubmitted && !normalized;
  function attempt() {
    setNameSubmitted(true);
    if (normalized) return true;
    requestAnimationFrame(() => nameRef.current?.focus());
    return false;
  }
  const header = (
    <div className="flex flex-col gap-4">
      <div>
        <label
          htmlFor={nameId}
          className="text-ink-2 mb-1.5 block text-[0.8125rem] font-bold"
        >
          Nombre del perfil
        </label>
        <input
          id={nameId}
          ref={nameRef}
          className={`control ${nameInvalid ? "border-dear" : ""}`}
          value={name}
          maxLength={PROFILE_NAME_MAX_LENGTH}
          autoComplete="off"
          aria-invalid={nameInvalid}
          aria-describedby={`${nameId}-hint`}
          onChange={(event) => setTypedName(event.target.value)}
        />
        <p
          id={`${nameId}-hint`}
          className={`mt-1 text-[0.75rem] leading-4 ${nameInvalid ? "font-bold text-rose-800" : "text-muted"}`}
        >
          {nameInvalid
            ? `Escribe un nombre de 1 a ${PROFILE_NAME_MAX_LENGTH} caracteres.`
            : `Hasta ${PROFILE_NAME_MAX_LENGTH} caracteres.`}
        </p>
      </div>
      {profile ? (
        <p className="text-ink-2 text-[0.8125rem] leading-5">
          <strong className="font-bold">Tipo de vehículo:</strong>{" "}
          {KIND_LABELS[profile.kind]}.{" "}
          <span className="text-muted">
            Para otro tipo, crea un perfil nuevo.
          </span>
        </p>
      ) : (
        <label className="text-ink-2 block text-[0.8125rem] font-bold">
          Tipo de vehículo
          <select
            className="control mt-1.5"
            value={kind}
            onChange={(event) => onKindChange(event.target.value as Kind)}
          >
            <option value="combustion">{KIND_LABELS.combustion}</option>
            <option value="electric">{KIND_LABELS.electric}</option>
          </select>
        </label>
      )}
    </div>
  );
  const identity = { id: profile?.id ?? "", name: normalized ?? "" };
  if (kind === "combustion")
    return (
      <CombustionVehicleForm
        vehicle={
          profile?.kind === "combustion"
            ? profile.combustion
            : DEFAULT_ROUTE_VEHICLE
        }
        header={header}
        footer={footer}
        onAttempt={attempt}
        onSave={(combustion) =>
          onSave({ ...identity, kind: "combustion", combustion })
        }
      />
    );
  return (
    <ElectricVehicleForm
      profile={profile?.kind === "electric" ? profile.electric : null}
      departure={
        profile?.kind === "electric"
          ? profile.electric.conditions.initialStateOfCharge
          : DEFAULT_ELECTRIC_DEPARTURE
      }
      header={header}
      footer={footer}
      onAttempt={attempt}
      onSave={(electric) => onSave({ ...identity, kind: "electric", electric })}
    />
  );
}

/**
 * Diálogo nativo de perfiles: atrapa el foco, se cierra con Escape y el padre
 * devuelve el foco al botón que lo abrió. Elegir, duplicar o eliminar un
 * perfil se aplica al momento y avisa con `onApplied`, sin cerrar; guardar el
 * formulario avisa y cierra.
 */
export function PlannerVehicleDialog({
  open,
  vehicles,
  onApplied,
  onClose,
}: {
  open: boolean;
  vehicles: VehicleProfilesController;
  /** El perfil seleccionado cambió o se guardaron sus cambios. */
  onApplied: (previous: PlannerPreferences, next: PlannerPreferences) => void;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const keepRef = useRef<HTMLButtonElement>(null);
  const deleteRef = useRef<HTMLButtonElement>(null);
  const editorRef = useRef<HTMLElement>(null);
  const titleId = useId();
  const pressedBackdrop = useRef(false);
  // Tipo del perfil nuevo en preparación; null mientras se edita el elegido.
  const [creating, setCreating] = useState<Kind | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [notice, setNotice] = useState("");
  const [saveError, setSaveError] = useState(false);
  const { selected, profiles } = vehicles;
  const atLimit = profiles.length >= MAX_VEHICLE_PROFILES;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
      // El foco va al perfil elegido: con las flechas se cambia de perfil.
      dialog
        .querySelector<HTMLInputElement>('input[type="radio"]:checked')
        ?.focus();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  const focusSelected = () =>
    requestAnimationFrame(() =>
      dialogRef.current
        ?.querySelector<HTMLInputElement>('input[type="radio"]:checked')
        ?.focus(),
    );
  function apply(action: () => PlannerPreferences) {
    const previous = vehicles.preferences;
    onApplied(previous, action());
  }
  function choose(id: string) {
    setCreating(null);
    setConfirmingDelete(false);
    setNotice("");
    setSaveError(false);
    // Volver al perfil ya elegido solo abandona la creación.
    if (id !== selected.id) apply(() => vehicles.select(id));
  }
  function duplicate() {
    setConfirmingDelete(false);
    setNotice(
      `Copia creada y elegida: «${duplicateName(selected.name)}». Puedes cambiarle el nombre.`,
    );
    apply(() => vehicles.duplicate(selected.id));
  }
  function remove() {
    const last = profiles.length === 1;
    setConfirmingDelete(false);
    setNotice(
      last
        ? `Perfil «${selected.name}» eliminado. Vuelve el perfil predeterminado.`
        : `Perfil «${selected.name}» eliminado.`,
    );
    apply(() => vehicles.remove(selected.id));
    focusSelected();
  }
  function save(profile: VehicleProfile) {
    const previous = vehicles.preferences;
    let next: PlannerPreferences;
    try {
      next = vehicles.saveProfile(profile);
    } catch {
      // El formulario valida antes; esto solo cubre una discrepancia con el
      // dominio, que no debe cerrar el diálogo ni perder lo escrito.
      setSaveError(true);
      return;
    }
    setSaveError(false);
    setCreating(null);
    onApplied(previous, next);
    onClose();
  }

  const footer = (
    <div className="flex flex-col gap-2">
      {saveError ? (
        <p
          role="alert"
          className="text-[0.8125rem] leading-5 font-bold text-rose-800"
        >
          No se ha podido guardar el perfil con estos datos. Revísalos e
          inténtalo de nuevo.
        </p>
      ) : null}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <button
          type="button"
          className="btn btn-soft"
          onClick={() => {
            if (!creating) return onClose();
            setCreating(null);
            focusSelected();
          }}
        >
          <span className="optical">
            {creating ? "Descartar perfil nuevo" : "Cancelar"}
          </span>
        </button>
        <button type="submit" className="btn btn-primary">
          <span className="optical">Guardar vehículo</span>
        </button>
      </div>
    </div>
  );

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      className="vehicle-dialog"
      onClose={onClose}
      onPointerDown={(event) => {
        pressedBackdrop.current = event.target === event.currentTarget;
      }}
      onClick={(event) => {
        // Pulsar el fondo cierra sin guardar; un arrastre que empieza dentro
        // y termina fuera, no.
        if (event.target === event.currentTarget && pressedBackdrop.current) {
          onClose();
        }
      }}
    >
      <div className="flex flex-col gap-5 p-5 sm:p-6">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2
              id={titleId}
              className="text-ink text-[1.1875rem] leading-tight font-extrabold tracking-[-0.02em]"
            >
              Tu vehículo
            </h2>
            <p className="text-muted mt-1 text-[0.8125rem] leading-5">
              Hasta {MAX_VEHICLE_PROFILES} perfiles, guardados solo en este
              navegador.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="press text-muted hover-fine:bg-[rgb(15_29_46/6%)] hover-fine:text-ink -mt-1 -mr-2 grid size-11 shrink-0 place-items-center rounded-xl"
            aria-label="Cerrar sin guardar"
          >
            <CloseIcon className="size-[1.125rem]" />
          </button>
        </div>

        {vehicles.future ? (
          <p className="trip-validation text-ink-2 text-[0.8125rem] leading-5">
            Los perfiles guardados son de una versión más reciente de FuelShift
            y no se pueden leer aquí. Si guardas, duplicas o eliminas un perfil,
            se sustituirán.
          </p>
        ) : null}
        {vehicles.storage === "blocked" ? (
          <p className="trip-validation text-ink-2 text-[0.8125rem] leading-5">
            Este navegador no permite guardar datos: los perfiles valdrán solo
            durante esta visita.
          </p>
        ) : null}

        <fieldset className="min-w-0">
          <legend className="text-ink mb-2 text-[0.9375rem] font-extrabold">
            Perfil elegido
          </legend>
          <div className="flex flex-col gap-2">
            {profiles.map((profile) => {
              const summary = profileSummary(profile);
              const checked = profile.id === selected.id && !creating;
              return (
                <label
                  key={profile.id}
                  className={`flex min-h-11 cursor-pointer items-start gap-3 rounded-xl border px-3 py-2.5 ${checked ? "border-accent bg-accent-soft" : "border-line"}`}
                >
                  <input
                    type="radio"
                    name={`${titleId}-perfil`}
                    className="trip-checkbox mt-0.5"
                    checked={!creating && profile.id === selected.id}
                    onChange={() => choose(profile.id)}
                  />
                  <span className="min-w-0">
                    <span className="text-ink block text-[0.875rem] leading-5 font-bold wrap-anywhere">
                      {summary.title}
                    </span>
                    <span className="text-muted num block text-xs leading-4">
                      {summary.energy} · {summary.figures}
                    </span>
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>

        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="btn btn-soft"
              disabled={atLimit}
              onClick={() => {
                setConfirmingDelete(false);
                setNotice("");
                setCreating((current) => current ?? selected.kind);
                // El foco pasa al nombre del perfil nuevo.
                requestAnimationFrame(() =>
                  editorRef.current
                    ?.querySelector<HTMLElement>("input")
                    ?.focus(),
                );
              }}
            >
              <span className="optical">Nuevo perfil</span>
            </button>
            {!creating ? (
              <>
                <button
                  type="button"
                  className="btn btn-soft"
                  disabled={atLimit}
                  aria-label={`Duplicar perfil ${selected.name}`}
                  onClick={duplicate}
                >
                  <span className="optical">Duplicar</span>
                </button>
                <button
                  type="button"
                  className="btn btn-soft"
                  ref={deleteRef}
                  aria-label={`Eliminar perfil ${selected.name}`}
                  aria-expanded={confirmingDelete}
                  onClick={() => {
                    setNotice("");
                    setConfirmingDelete(true);
                    requestAnimationFrame(() => keepRef.current?.focus());
                  }}
                >
                  <span className="optical">Eliminar</span>
                </button>
              </>
            ) : null}
          </div>
          {atLimit ? (
            <p className="text-muted text-xs leading-5">
              Has llegado al máximo de {MAX_VEHICLE_PROFILES} perfiles. Elimina
              uno para crear o duplicar otro.
            </p>
          ) : null}
          <p className="sr-only" aria-live="polite">
            {notice}
          </p>
        </div>

        {confirmingDelete && !creating ? (
          <div
            role="group"
            aria-labelledby={`${titleId}-confirmar`}
            className="trip-validation flex flex-col gap-3"
          >
            <p
              id={`${titleId}-confirmar`}
              className="text-ink-2 text-[0.8125rem] leading-5 font-bold wrap-anywhere"
            >
              ¿Eliminar el perfil «{selected.name}»?{" "}
              {profiles.length === 1
                ? "Es el único: volverá el perfil predeterminado."
                : "Se borrará de este navegador."}
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                ref={keepRef}
                type="button"
                className="btn btn-soft"
                onClick={() => {
                  setConfirmingDelete(false);
                  requestAnimationFrame(() => deleteRef.current?.focus());
                }}
              >
                <span className="optical">Conservar perfil</span>
              </button>
              <button
                type="button"
                className="btn btn-primary wrap-anywhere"
                onClick={remove}
              >
                <span className="optical">Sí, eliminar «{selected.name}»</span>
              </button>
            </div>
          </div>
        ) : null}

        <section
          ref={editorRef}
          aria-labelledby={`${titleId}-editor`}
          className="border-line flex flex-col gap-4 border-t pt-4"
        >
          <h3
            id={`${titleId}-editor`}
            className="text-ink text-[1rem] leading-6 font-extrabold wrap-anywhere"
          >
            {creating ? "Perfil nuevo" : `Editar «${selected.name}»`}
          </h3>
          <ProfileEditor
            // Se monta de nuevo al cambiar de perfil o al leer lo guardado:
            // el borrador parte siempre de los valores vigentes.
            key={
              creating
                ? "nuevo"
                : `${selected.id}-${vehicles.loaded}-${profileVersion(selected)}`
            }
            profile={creating ? null : selected}
            kind={creating ?? selected.kind}
            onKindChange={setCreating}
            footer={footer}
            onSave={save}
          />
        </section>
      </div>
    </dialog>
  );
}

/** Clave estable del contenido, para reiniciar el borrador si cambia fuera. */
function profileVersion(profile: VehicleProfile): string {
  return JSON.stringify(profile);
}
