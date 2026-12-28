import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { ElectricProfile } from "@/domain/routes/planner-preferences";
import { DEFAULT_ROUTE_VEHICLE } from "@/domain/routes/vehicle";
import {
  DEFAULT_VEHICLE_PROFILES,
  MAX_VEHICLE_PROFILES,
  preferencesOf,
  selectedProfile,
  type VehicleProfile,
  type VehicleProfiles,
} from "@/domain/routes/vehicle-profiles";
import { tariff, vehicle } from "@/domain/electric-trip-plan/test-fixtures";
import {
  decimal,
  input,
  optionalDecimal,
  PlannerVehicleDialog,
  ProfileEditor,
} from "./planner-vehicle-dialog";
import type { VehicleProfilesController } from "./use-vehicle-profiles";

const noop = () => {};
const electric = (changes: Partial<ElectricProfile> = {}): ElectricProfile => ({
  vehicle: vehicle(),
  conditions: { initialStateOfCharge: 0.8, includeAc: false },
  tariffs: [],
  ...changes,
});
const ev = (changes: Partial<ElectricProfile> = {}): VehicleProfile => ({
  id: "ev",
  name: "Mi eléctrico",
  kind: "electric",
  electric: electric(changes),
});

/** Controlador estático: el render solo lee, no ejecuta acciones. */
function controller(
  state: VehicleProfiles,
  storage: "ok" | "blocked" = "ok",
  future = false,
): VehicleProfilesController {
  const selected = selectedProfile(state);
  const preferences = preferencesOf(selected);
  const same = () => preferences;
  return {
    loaded: true,
    storage,
    future,
    profiles: state.profiles,
    selected,
    preferences,
    select: same,
    saveProfile: same,
    duplicate: same,
    remove: same,
    setDepartureLevel: same,
    setFillTank: same,
  };
}
const render = (state: VehicleProfiles, storage: "ok" | "blocked" = "ok") =>
  renderToStaticMarkup(
    <PlannerVehicleDialog
      open
      vehicles={controller(state, storage)}
      onApplied={noop}
      onClose={noop}
    />,
  );
const only = (profile: VehicleProfile): VehicleProfiles => ({
  selectedId: profile.id,
  profiles: [profile],
});

describe("diálogo de perfiles del vehículo", () => {
  it("muestra el perfil elegido con resumen y acciones con nombre claro", () => {
    const html = render(DEFAULT_VEHICLE_PROFILES);
    expect(html.match(/<dialog/g)).toHaveLength(1);
    expect(html).toContain("Tu vehículo");
    expect(html).toContain("Perfil elegido");
    expect(html).toContain("Gasolina 95 E5 · 50 L · 6,5 L/100 km");
    expect(html).toContain('aria-label="Duplicar perfil Mi coche"');
    expect(html).toContain('aria-label="Eliminar perfil Mi coche"');
    expect(html).toContain("Nuevo perfil");
    expect(html).toContain("Combustible");
    expect(html).toContain("Depósito");
    // Un perfil existente conserva su tipo; el selector es solo para crear.
    expect(html).toContain("Tipo de vehículo:</strong> Combustión");
    expect(html).not.toContain('<select class="control mt-1.5"');
    expect(html).not.toContain("Sí, eliminar");
  });

  it("separa el vehículo del nivel al salir, que se edita en el buscador", () => {
    const combustion = render(DEFAULT_VEHICLE_PROFILES);
    expect(combustion).toContain("<legend");
    expect(combustion).toContain("Vehículo</legend>");
    expect(combustion).not.toContain("% del depósito)</span></label>");
    expect(combustion).toContain("Al salir: 50 % del depósito");
    expect(combustion).toContain("se cambia en el buscador");
    const battery = render(only(ev()));
    expect(battery).not.toContain("Batería al salir (%)");
    expect(battery).toContain("Saliendo con la batería al 80 %");
  });

  it("lista varios perfiles sin truncar nombres largos", () => {
    const long = "Furgoneta de reparto con remolque largo";
    const html = render({
      selectedId: "ev",
      profiles: [
        {
          id: "a",
          name: long,
          kind: "combustion",
          combustion: DEFAULT_ROUTE_VEHICLE,
        },
        ev(),
      ],
    });
    expect(html).toContain(long);
    expect(html).not.toContain("truncate");
    expect(html.match(/type="radio"/g)).toHaveLength(2);
    const radios = html.match(/<input type="radio"[^>]*>/g) ?? [];
    expect(radios.filter((tag) => tag.includes('checked=""'))).toHaveLength(1);
    expect(html).toContain("Editar «Mi eléctrico»");
    expect(html).toContain("Eléctrico · 60 kWh · 20 kWh/100 km");
  });

  it("explica el máximo de perfiles y el almacenamiento bloqueado", () => {
    const profiles = Array.from(
      { length: MAX_VEHICLE_PROFILES },
      (_, index): VehicleProfile => ({
        id: `p${index}`,
        name: `Coche ${index + 1}`,
        kind: "combustion",
        combustion: DEFAULT_ROUTE_VEHICLE,
      }),
    );
    const html = render({ selectedId: "p0", profiles }, "blocked");
    expect(html).toContain("Has llegado al máximo de 10 perfiles");
    expect(html).toMatch(/disabled=""[^>]*><span class="optical">Nuevo perfil/);
    expect(html).toContain("valdrán solo durante esta visita");
    expect(render(DEFAULT_VEHICLE_PROFILES)).not.toContain("Has llegado");
  });

  it("avisa antes de sustituir perfiles de una versión posterior", () => {
    const html = renderToStaticMarkup(
      <PlannerVehicleDialog
        open
        vehicles={controller(DEFAULT_VEHICLE_PROFILES, "ok", true)}
        onApplied={noop}
        onClose={noop}
      />,
    );
    expect(html).toContain("versión más reciente de FuelShift");
    expect(render(DEFAULT_VEHICLE_PROFILES)).not.toContain(
      "versión más reciente",
    );
  });

  it("al crear, ofrece el tipo y no inventa datos eléctricos", () => {
    const html = renderToStaticMarkup(
      <ProfileEditor
        profile={null}
        kind="electric"
        onKindChange={noop}
        footer={null}
        onSave={noop}
      />,
    );
    expect(html).toContain("Tipo de vehículo");
    expect(html).toMatch(/<option value="electric" selected="">/);
    expect(html).toContain('value="Mi eléctrico"');
    expect(html).toContain("Batería útil (kWh)<input");
    expect(html).toContain('value=""');
    expect(html).toContain("Completa los datos de tu vehículo");
    expect(html).toContain(
      "Tiempo estimado sin dato 10–80 %; referencia basada en la potencia máxima indicada.",
    );
    expect(html).toContain("Configuración avanzada");
  });

  it("explica supuestos y autonomía sin abrir avanzada", () => {
    const html = render(only(ev()));
    expect(html).toContain("210 km");
    expect(html).toContain("rendimiento de carga del 90 %");
    expect(html).toContain("3 minutos");
    expect(html).not.toContain("<details open");
  });

  it("solicita corregir magnitudes extremas sin romper el formulario", () => {
    const html = render(
      only(
        ev({
          vehicle: vehicle({
            usableCapacityKwh: 1e308,
            consumptionKwhPer100Km: 1e-308,
          }),
        }),
      ),
    );
    expect(html).toContain("Completa los datos de tu vehículo");
  });

  it("conserva decimales con coma o punto y solo valida al guardar", () => {
    // Regresión: antes cada pulsación se convertía a número y «0,» quedaba en «0».
    for (const text of ["0,", "0,4", "0,40", "0.45", " 0,45 "])
      expect(Number.isFinite(decimal(text))).toBe(true);
    expect(decimal("0,40")).toBe(0.4);
    expect(decimal("0.45")).toBe(0.45);
    expect(optionalDecimal("")).toBeNull();
    expect(optionalDecimal("  ")).toBeNull();
    expect(optionalDecimal("0")).toBe(0);
    expect(optionalDecimal("0,4,5")).toBeNaN();
    expect(optionalDecimal("abc")).toBeNaN();
    // `Number()` aceptaría estos formatos y guardaría 26, 10, 1 o 3 sin aviso.
    for (const text of ["0x1A", "1e1", "1E0", "0b11", "-0,4", "+0,4", "∞"])
      expect(optionalDecimal(text)).toBeNaN();
    expect(decimal(",5")).toBe(0.5);
    expect(input(0.45)).toBe("0,45");
    expect(input(1e-7)).toBe("0,0000001");
    expect(decimal(input(1e-7))).toBe(1e-7);
    expect(input(null)).toBe("");
    const html = render(
      only(
        ev({ tariffs: [tariff({ pricePerKwh: 0.45, sessionFeeEuros: 0 })] }),
      ),
    );
    expect(html).toContain('value="0,45"');
    // Sin intentar guardar no se marca ningún campo como inválido.
    expect(html).not.toContain('aria-invalid="true"');
  });
});
