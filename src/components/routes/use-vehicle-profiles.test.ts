import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { vehicle as electricVehicle } from "@/domain/electric-trip-plan/test-fixtures";
import { PLANNER_STORAGE_KEY } from "@/domain/routes/planner-preferences";
import {
  DEFAULT_ROUTE_VEHICLE,
  serializeVehicle,
  VEHICLE_STORAGE_KEY,
} from "@/domain/routes/vehicle";
import {
  DEFAULT_VEHICLE_PROFILES,
  saveVehicleProfile,
  selectVehicleProfile,
  serializeVehicleProfiles,
  type VehicleProfiles,
} from "@/domain/routes/vehicle-profiles";
import {
  localProfileId,
  readStoredProfiles,
  useVehicleProfiles,
  writeStoredProfiles,
} from "./use-vehicle-profiles";

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  };
}
const throwing = {
  getItem: () => {
    throw new DOMException("Bloqueado", "SecurityError");
  },
  setItem: () => {
    throw new DOMException("Sin espacio", "QuotaExceededError");
  },
};
const withElectric = (): VehicleProfiles =>
  saveVehicleProfile(
    DEFAULT_VEHICLE_PROFILES,
    {
      id: "",
      name: "Eléctrico",
      kind: "electric",
      electric: {
        vehicle: electricVehicle(),
        conditions: { initialStateOfCharge: 0.8, includeAc: false },
        tariffs: [],
      },
    },
    () => "ev1",
  );

describe("almacenamiento de los perfiles", () => {
  it("lee perfiles guardados y recuerda el seleccionado", () => {
    const saved = withElectric();
    const storage = memoryStorage({
      [PLANNER_STORAGE_KEY]: serializeVehicleProfiles(saved),
    });
    expect(readStoredProfiles(() => storage)).toEqual({
      profiles: saved,
      storage: "ok",
      future: false,
    });
    const other = selectVehicleProfile(saved, "mi-coche");
    writeStoredProfiles(() => storage, other, {
      explicit: false,
      future: false,
    });
    expect(readStoredProfiles(() => storage).profiles.selectedId).toBe(
      "mi-coche",
    );
  });

  it("migra el registro heredado al leer sin escribir nada", () => {
    const storage = memoryStorage({
      [VEHICLE_STORAGE_KEY]: serializeVehicle({
        ...DEFAULT_ROUTE_VEHICLE,
        tankCapacity: 64,
      }),
    });
    const { profiles } = readStoredProfiles(() => storage);
    expect(profiles.profiles[0]).toMatchObject({
      combustion: { tankCapacity: 64 },
    });
    expect(storage.data.has(PLANNER_STORAGE_KEY)).toBe(false);
  });

  it("no sobrescribe una versión futura salvo acción explícita", () => {
    const future = '{"version":3,"perfiles":[]}';
    const storage = memoryStorage({ [PLANNER_STORAGE_KEY]: future });
    const read = readStoredProfiles(() => storage);
    expect(read).toMatchObject({ future: true, storage: "ok" });
    const selected = withElectric();
    expect(
      writeStoredProfiles(() => storage, selected, {
        explicit: false,
        future: true,
      }),
    ).toBe("kept");
    expect(storage.getItem(PLANNER_STORAGE_KEY)).toBe(future);
    expect(
      writeStoredProfiles(() => storage, selected, {
        explicit: true,
        future: true,
      }),
    ).toBe("written");
    expect(JSON.parse(storage.getItem(PLANNER_STORAGE_KEY)!).version).toBe(2);
  });

  it("funciona en memoria si el almacenamiento está bloqueado", () => {
    expect(readStoredProfiles(() => throwing)).toEqual({
      profiles: DEFAULT_VEHICLE_PROFILES,
      storage: "blocked",
      future: false,
    });
    expect(
      readStoredProfiles(() => {
        throw new DOMException("Sin acceso", "SecurityError");
      }).storage,
    ).toBe("blocked");
    expect(
      writeStoredProfiles(() => throwing, withElectric(), {
        explicit: true,
        future: false,
      }),
    ).toBe("blocked");
  });

  it("no escribe estados imposibles", () => {
    expect(() =>
      writeStoredProfiles(
        () => memoryStorage(),
        { selectedId: "x", profiles: [] },
        { explicit: true, future: false },
      ),
    ).toThrow(RangeError);
  });

  it("genera ids locales cortos y válidos", () => {
    const id = localProfileId();
    expect(id).toMatch(/^[\w-]{1,40}$/);
    expect(id.length).toBeLessThanOrEqual(8);
  });

  it("parte del perfil predeterminado antes de leer el almacenamiento", () => {
    let snapshot: ReturnType<typeof useVehicleProfiles> | null = null;
    function Probe() {
      snapshot = useVehicleProfiles();
      return null;
    }
    renderToStaticMarkup(createElement(Probe));
    expect(snapshot).toMatchObject({
      loaded: false,
      storage: "ok",
      selected: { id: "mi-coche", name: "Mi coche" },
      preferences: {
        kind: "combustion",
        combustion: DEFAULT_ROUTE_VEHICLE,
        electric: null,
      },
    });
  });
});
