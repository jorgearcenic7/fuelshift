import { describe, expect, it } from "vitest";
import {
  tariff,
  vehicle as electricVehicle,
} from "@/domain/electric-trip-plan/test-fixtures";
import type { ElectricProfile } from "./planner-preferences";
import { DEFAULT_ROUTE_VEHICLE, serializeVehicle } from "./vehicle";
import {
  DEFAULT_PROFILE_ID,
  DEFAULT_VEHICLE_PROFILES,
  MAX_VEHICLE_PROFILES,
  departureLevel,
  departureLevelRange,
  duplicateName,
  duplicateVehicleProfile,
  normalizeProfileName,
  parseVehicleProfiles,
  preferencesOf,
  profileSummary,
  removeVehicleProfile,
  saveVehicleProfile,
  selectVehicleProfile,
  selectedProfile,
  serializeVehicleProfiles,
  setSelectedDepartureLevel,
  type VehicleProfile,
  type VehicleProfiles,
} from "./vehicle-profiles";

const electric = (changes: Partial<ElectricProfile> = {}): ElectricProfile => ({
  vehicle: electricVehicle(),
  conditions: { initialStateOfCharge: 0.8, includeAc: false },
  tariffs: [],
  ...changes,
});
const car = (id: string, name: string, changes = {}): VehicleProfile => ({
  id,
  name,
  kind: "combustion",
  combustion: { ...DEFAULT_ROUTE_VEHICLE, ...changes },
});
const ev = (id: string, name: string): VehicleProfile => ({
  id,
  name,
  kind: "electric",
  electric: electric(),
});
const state = (...profiles: VehicleProfile[]): VehicleProfiles => ({
  selectedId: profiles[0].id,
  profiles,
});
let counter = 0;
const newId = () => `id${(counter += 1)}`;
const v1 = (data: Record<string, unknown>) =>
  JSON.stringify({ version: 1, ...data });
const roundTrip = (value: VehicleProfiles) =>
  parseVehicleProfiles(serializeVehicleProfiles(value));

describe("perfiles locales de vehículo", () => {
  it("parte de un único perfil de combustión predeterminado", () => {
    const { profiles, status } = parseVehicleProfiles(null);
    expect(status).toBe("empty");
    expect(profiles).toEqual(DEFAULT_VEHICLE_PROFILES);
    expect(preferencesOf(selectedProfile(profiles))).toEqual({
      kind: "combustion",
      combustion: DEFAULT_ROUTE_VEHICLE,
      electric: null,
    });
  });

  it("crea, edita y selecciona perfiles con id local nuevo", () => {
    let current = DEFAULT_VEHICLE_PROFILES;
    current = saveVehicleProfile(
      current,
      ev("", "  Eléctrico  "),
      () => "ab12",
    );
    expect(current.profiles).toHaveLength(2);
    expect(current.selectedId).toBe("ab12");
    expect(selectedProfile(current).name).toBe("Eléctrico");
    current = saveVehicleProfile(
      current,
      car(DEFAULT_PROFILE_ID, "Furgoneta", { tankCapacity: 70 }),
      newId,
    );
    expect(current.profiles.map(({ name }) => name)).toEqual([
      "Furgoneta",
      "Eléctrico",
    ]);
    expect(current.selectedId).toBe(DEFAULT_PROFILE_ID);
    current = selectVehicleProfile(current, "ab12");
    expect(selectedProfile(current).kind).toBe("electric");
    expect(selectVehicleProfile(current, "desconocido")).toBe(current);
    expect(roundTrip(current)).toEqual({
      profiles: current,
      status: "current",
    });
  });

  it("no repite ids aunque el generador colisione", () => {
    const current = saveVehicleProfile(
      DEFAULT_VEHICLE_PROFILES,
      car("", "Otro"),
      () => DEFAULT_PROFILE_ID,
    );
    expect(new Set(current.profiles.map(({ id }) => id)).size).toBe(2);
  });

  it("rechaza perfiles inválidos y nombres vacíos o largos al guardar", () => {
    expect(() =>
      saveVehicleProfile(DEFAULT_VEHICLE_PROFILES, car("", "   "), newId),
    ).toThrow(RangeError);
    expect(() =>
      saveVehicleProfile(
        DEFAULT_VEHICLE_PROFILES,
        car("", "x".repeat(41)),
        newId,
      ),
    ).toThrow(RangeError);
    expect(() =>
      saveVehicleProfile(
        DEFAULT_VEHICLE_PROFILES,
        car("", "Roto", { tankCapacity: -1 }),
        newId,
      ),
    ).toThrow(RangeError);
    expect(normalizeProfileName(" Mi\n coche\t ")).toBe("Mi coche");
    expect(normalizeProfileName("x".repeat(40))).toHaveLength(40);
    expect(normalizeProfileName(42)).toBeNull();
  });

  it("limita el número de perfiles", () => {
    let current = DEFAULT_VEHICLE_PROFILES;
    for (let index = 1; index < MAX_VEHICLE_PROFILES; index += 1)
      current = saveVehicleProfile(current, car("", `Coche ${index}`), newId);
    expect(current.profiles).toHaveLength(MAX_VEHICLE_PROFILES);
    expect(() =>
      saveVehicleProfile(current, car("", "Uno más"), newId),
    ).toThrow(RangeError);
    expect(duplicateVehicleProfile(current, current.selectedId, newId)).toBe(
      current,
    );
  });

  it("duplica detrás del original con «Copia de» y selecciona la copia", () => {
    const original = state(car("a", "Coche"), ev("b", "Eléctrico"));
    const copied = duplicateVehicleProfile(original, "b", () => "c");
    expect(copied.profiles.map(({ id }) => id)).toEqual(["a", "b", "c"]);
    expect(selectedProfile(copied).name).toBe("Copia de Eléctrico");
    // Copia independiente: editar la copia no altera el original.
    const copy = selectedProfile(copied);
    if (copy.kind === "electric") copy.electric.vehicle.usableCapacityKwh = 1;
    expect(
      (original.profiles[1] as { electric: ElectricProfile }).electric.vehicle
        .usableCapacityKwh,
    ).toBe(60);
    expect(duplicateName("x".repeat(40))).toHaveLength(40);
    expect(duplicateVehicleProfile(original, "z", newId)).toBe(original);
  });

  it("elimina sin quedarse nunca sin perfil", () => {
    const three = { ...state(car("a", "A"), car("b", "B"), car("c", "C")) };
    const withoutB = removeVehicleProfile({ ...three, selectedId: "b" }, "b");
    expect(withoutB.selectedId).toBe("c");
    const withoutLast = removeVehicleProfile(
      { ...three, selectedId: "c" },
      "c",
    );
    expect(withoutLast.selectedId).toBe("b");
    expect(removeVehicleProfile(three, "b").selectedId).toBe("a");
    expect(removeVehicleProfile(state(ev("x", "Único")), "x")).toEqual(
      DEFAULT_VEHICLE_PROFILES,
    );
    expect(removeVehicleProfile(three, "z")).toBe(three);
  });

  it("recuerda y limita el nivel al salir de cada perfil", () => {
    let current = state(car("a", "Coche"), ev("b", "Eléctrico"));
    current = setSelectedDepartureLevel(current, 72.4);
    expect(departureLevel(selectedProfile(current))).toBe(72);
    current = setSelectedDepartureLevel(selectVehicleProfile(current, "b"), 3);
    const battery = selectedProfile(current);
    // La batería no puede salir por debajo de la reserva del 10 %.
    expect(departureLevelRange(battery)).toEqual({ min: 10, max: 100 });
    expect(departureLevel(battery)).toBe(10);
    expect(
      battery.kind === "electric" &&
        battery.electric.conditions.initialStateOfCharge,
    ).toBe(0.1);
    expect(setSelectedDepartureLevel(current, Number.NaN)).toBe(current);
    expect(setSelectedDepartureLevel(current, 140).profiles[1]).toMatchObject({
      electric: { conditions: { initialStateOfCharge: 1 } },
    });
    expect(departureLevel(current.profiles[0])).toBe(72);
    expect(roundTrip(current).profiles).toEqual(current);
  });

  it("resume nombre, energía y cifras sin el nivel al salir", () => {
    expect(profileSummary(car("a", "Mi coche"))).toEqual({
      title: "Mi coche",
      energy: "Gasolina 95 E5",
      figures: "50 L · 6,5 L/100 km",
    });
    expect(profileSummary(ev("b", "Mi eléctrico"))).toEqual({
      title: "Mi eléctrico",
      energy: "Eléctrico",
      figures: "60 kWh · 20 kWh/100 km",
    });
    expect(
      profileSummary(car("c", "GNC", { fuel: "compressed_natural_gas" }))
        .figures,
    ).toBe("50 kg · 6,5 kg/100 km");
  });
});

describe("migración y datos guardados", () => {
  const combustion = {
    ...DEFAULT_ROUTE_VEHICLE,
    tankCapacity: 62,
    consumptionPer100Km: 7.3,
  };

  it("migra la versión 1 a dos perfiles y respeta el tipo elegido", () => {
    const { profiles, status } = parseVehicleProfiles(
      v1({ kind: "electric", combustion, electric: electric() }),
    );
    expect(status).toBe("migrated");
    expect(profiles.profiles).toEqual([
      {
        id: DEFAULT_PROFILE_ID,
        name: "Mi coche",
        kind: "combustion",
        combustion,
      },
      {
        id: "mi-electrico",
        name: "Mi eléctrico",
        kind: "electric",
        electric: electric(),
      },
    ]);
    expect(profiles.selectedId).toBe("mi-electrico");
    expect(
      parseVehicleProfiles(
        v1({ kind: "combustion", combustion, electric: electric() }),
      ).profiles.selectedId,
    ).toBe(DEFAULT_PROFILE_ID);
  });

  it("migra solo combustión y descarta un eléctrico inválido", () => {
    expect(
      parseVehicleProfiles(
        v1({ kind: "combustion", combustion, electric: null }),
      ).profiles,
    ).toEqual({
      selectedId: DEFAULT_PROFILE_ID,
      profiles: [
        {
          id: DEFAULT_PROFILE_ID,
          name: "Mi coche",
          kind: "combustion",
          combustion,
        },
      ],
    });
    const broken = parseVehicleProfiles(
      v1({
        kind: "electric",
        combustion,
        electric: { ...electric(), conditions: { initialStateOfCharge: 80 } },
      }),
    ).profiles;
    expect(broken.profiles).toHaveLength(1);
    expect(selectedProfile(broken).kind).toBe("combustion");
  });

  it("conserva el eléctrico si la combustión de la versión 1 es inválida", () => {
    const withLegacy = parseVehicleProfiles(
      v1({
        kind: "combustion",
        combustion: { ...combustion, tankCapacity: -1 },
        electric: electric(),
      }),
      serializeVehicle({ ...DEFAULT_ROUTE_VEHICLE, tankCapacity: 48 }),
    ).profiles;
    expect(withLegacy.profiles[0]).toMatchObject({
      combustion: { tankCapacity: 48 },
    });
    const onlyElectric = parseVehicleProfiles(
      v1({ kind: "combustion", combustion: "roto", electric: electric() }),
    ).profiles;
    expect(onlyElectric.profiles.map(({ kind }) => kind)).toEqual(["electric"]);
    expect(onlyElectric.selectedId).toBe("mi-electrico");
  });

  it("migra el registro heredado cuando no hay versión 1", () => {
    const { profiles, status } = parseVehicleProfiles(
      null,
      serializeVehicle(combustion),
    );
    expect(status).toBe("empty");
    expect(selectedProfile(profiles)).toEqual({
      id: DEFAULT_PROFILE_ID,
      name: "Mi coche",
      kind: "combustion",
      combustion,
    });
  });

  it.each([
    "invalid",
    "null",
    "[]",
    "{}",
    '{"version":2}',
    '{"version":2,"profiles":{}}',
    '{"version":2,"selectedId":"a","profiles":[{"id":"a","name":"A","kind":"diesel"}]}',
    '{"version":"2","profiles":[]}',
  ])("usa el predeterminado con datos corruptos: %s", (raw) => {
    const legacy = { ...DEFAULT_ROUTE_VEHICLE, initialPercent: 75 };
    const { profiles, status } = parseVehicleProfiles(
      raw,
      serializeVehicle(legacy),
    );
    expect(status).toBe("corrupt");
    expect(selectedProfile(profiles)).toMatchObject({ combustion: legacy });
  });

  it("marca una versión futura para no sobrescribirla", () => {
    const { profiles, status } = parseVehicleProfiles(
      '{"version":3,"perfiles":[]}',
    );
    expect(status).toBe("future");
    expect(profiles).toEqual(DEFAULT_VEHICLE_PROFILES);
  });

  it("descarta perfil a perfil lo inválido, repetido o sobrante", () => {
    const valid = JSON.parse(
      serializeVehicleProfiles({
        selectedId: "b",
        profiles: [car("a", "A"), ev("b", "B")],
      }),
    );
    const raw = JSON.stringify({
      ...valid,
      selectedId: "perdido",
      profiles: [
        { ...valid.profiles[0], combustion: { tankCapacity: -1 } },
        valid.profiles[1],
        { ...valid.profiles[1], name: "Repetido" },
        { ...valid.profiles[0], id: "c", name: "" },
        { ...valid.profiles[0], id: "d", name: "x".repeat(41) },
        { ...valid.profiles[0], id: "e f" },
        { ...valid.profiles[0], id: "g", extra: "se descarta" },
        ...Array.from({ length: 12 }, (_, index) => ({
          ...valid.profiles[0],
          id: `n${index}`,
        })),
      ],
    });
    const { profiles, status } = parseVehicleProfiles(raw);
    expect(status).toBe("current");
    expect(profiles.selectedId).toBe("b");
    expect(profiles.profiles).toHaveLength(MAX_VEHICLE_PROFILES);
    expect(profiles.profiles.slice(0, 2).map(({ id }) => id)).toEqual([
      "b",
      "g",
    ]);
    expect(profiles.profiles[1]).not.toHaveProperty("extra");
  });

  it("guarda tarifas sin convertir lo desconocido en cero y sin coordenadas", () => {
    const profile: VehicleProfile = {
      ...ev("t", "Con tarifa"),
      electric: electric({ tariffs: [tariff({ pricePerKwh: null })] }),
    } as VehicleProfile;
    const raw = serializeVehicleProfiles(state(profile));
    expect(raw).not.toContain("latitude");
    const parsed = selectedProfile(parseVehicleProfiles(raw).profiles);
    expect(
      parsed.kind === "electric" && parsed.electric.tariffs[0].pricePerKwh,
    ).toBeNull();
  });

  it("no serializa estados imposibles", () => {
    expect(() =>
      serializeVehicleProfiles({ selectedId: "x", profiles: [] }),
    ).toThrow(RangeError);
    expect(() =>
      serializeVehicleProfiles({ ...state(car("a", "A")), selectedId: "b" }),
    ).toThrow(RangeError);
    expect(() =>
      serializeVehicleProfiles(state(car("a", "A"), car("a", "B"))),
    ).toThrow(RangeError);
    expect(() => serializeVehicleProfiles(state(car("a", " A ")))).toThrow(
      RangeError,
    );
  });
});
