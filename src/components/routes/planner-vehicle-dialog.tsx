import { useEffect, useId, useRef, useState } from "react";
import { CloseIcon } from "@/components/map/icons";
import { STANDARD_LABELS } from "@/domain/charging";
import { availableRangeKm } from "@/domain/electric-trip-plan/vehicle";
import type { PersonalTariff } from "@/domain/electric-trip-plan/tariffs";
import {
  validElectricProfile,
  type PlannerPreferences,
  type ElectricProfile,
} from "@/domain/routes/planner-preferences";
import { VehicleDialog } from "./vehicle-dialog";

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
  | "initial"
  | "reserve"
  | "dc"
  | "ac"
  | "minutes"
  | "taper";

export function PlannerVehicleDialog({
  open,
  preferences,
  onSave,
  onClose,
}: {
  open: boolean;
  preferences: PlannerPreferences;
  onSave: (preferences: PlannerPreferences) => void;
  onClose: () => void;
}) {
  const [kind, setKind] = useState(preferences.kind);
  const electric = preferences.electric;
  const [fields, setFields] = useState<Record<Fields, string>>({
    capacity: input(electric?.vehicle.usableCapacityKwh),
    consumption: input(electric?.vehicle.consumptionKwhPer100Km),
    initial: input(
      electric ? electric.conditions.initialStateOfCharge * 100 : 80,
    ),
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
  const dialogRef = useRef<HTMLDialogElement>(null);
  const title = useId();
  const pressedBackdrop = useRef(false);
  useEffect(() => {
    const dialog = dialogRef.current;
    if (open && kind === "electric" && dialog && !dialog.open) {
      dialog.showModal();
      dialog.querySelector<HTMLSelectElement>("select")?.focus();
    } else if (!open && dialog?.open) {
      dialog.close();
    }
  }, [open, kind]);

  const selector = (
    <label className="text-ink-2 block text-[0.8125rem] font-bold">
      Tipo de vehículo
      <select
        className="control mt-1.5"
        value={kind}
        onChange={(event) =>
          setKind(event.target.value as PlannerPreferences["kind"])
        }
      >
        <option value="combustion">Combustión</option>
        <option value="electric">Eléctrico</option>
      </select>
    </label>
  );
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
      initialStateOfCharge: decimal(fields.initial) / 100,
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
    initial:
      percent("initial") &&
      (!percent("reserve") || value("initial") >= value("reserve")),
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
  if (kind === "combustion")
    return (
      <VehicleDialog
        open={open}
        vehicle={preferences.combustion}
        onClose={onClose}
        energySelector={selector}
        onSave={(combustion) => onSave({ ...preferences, kind, combustion })}
      />
    );
  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={title}
      className="vehicle-dialog"
      onClose={onClose}
      onPointerDown={(event) => {
        pressedBackdrop.current = event.target === event.currentTarget;
      }}
      onClick={(event) => {
        // Igual que el diálogo de combustión: pulsar el fondo cierra sin
        // guardar; un arrastre que empieza dentro y termina fuera, no.
        if (event.target === event.currentTarget && pressedBackdrop.current) {
          onClose();
        }
      }}
    >
      <form
        className="flex flex-col gap-5 p-5 sm:p-6"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          setSubmitted(true);
          if (!valid) {
            requestAnimationFrame(() =>
              dialogRef.current
                ?.querySelector<HTMLElement>('[role="alert"]')
                ?.focus(),
            );
            return;
          }
          onSave({ ...preferences, kind, electric: draft });
        }}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id={title} className="text-ink text-[1.1875rem] font-extrabold">
              Tu vehículo
            </h2>
            <p className="text-muted mt-1 text-[0.8125rem]">
              Los dos perfiles se conservan solo en este navegador.
            </p>
          </div>
          <button
            type="button"
            className="press grid size-11 shrink-0 place-items-center rounded-xl"
            aria-label="Cerrar sin guardar"
            onClick={onClose}
          >
            <CloseIcon className="size-5" />
          </button>
        </div>
        {selector}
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
          {field("initial", "Batería al salir (%)")}
          {field(
            "reserve",
            "Reserva mínima (%)",
            "Durante todo el recorrido y al llegar",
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
            : `Autonomía estimada hasta la reserva: ${Math.floor(range)} km.`}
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
              Tarifas personalizadas: simulaciones aportadas por ti, no precios
              oficiales. Sin una tarifa final suficiente, la estrategia
              económica no se puede evaluar. Indica expresamente cero si no hay
              cargo fijo.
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
                                Escribe un importe de 0 o más, solo con cifras y
                                una coma o un punto (por ejemplo, 0,45).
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
                          taxes: event.target.checked ? "included" : "unknown",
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
        {submitted && !valid ? (
          <p
            tabIndex={-1}
            role="alert"
            className="text-dear text-[0.8125rem] font-bold"
          >
            Revisa los datos: capacidad, consumo y potencia deben ser positivos;
            los niveles, de 0 a 100 y salida ≥ reserva; elige al menos un
            conector. Si indicas 10–80 %, añade su origen y un τ válido. Las
            tarifas deben tener origen y ámbito válidos, con importes no
            negativos.
          </p>
        ) : null}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button type="button" className="btn btn-soft" onClick={onClose}>
            Cancelar
          </button>
          <button type="submit" className="btn btn-primary">
            Guardar vehículo
          </button>
        </div>
      </form>
    </dialog>
  );
}
