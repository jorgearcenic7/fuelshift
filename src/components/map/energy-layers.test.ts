import type { LayerSpecification } from "maplibre-gl";
import { describe, expect, it } from "vitest";

import {
  CHARGING_CLUSTER_FILTER,
  CLUSTER_LAYER_IDS,
  CLUSTER_MAX_ZOOM,
  ENERGY_LAYER_IDS,
  energyLayers,
  FUEL_CLUSTER_FILTER,
  MIXED_CLUSTER_FILTER,
  PRICE_COLOR_LAYER_IDS,
  PRICE_LABEL_FILTER,
  PRICE_LABEL_MIN_ZOOM,
  PRICE_LABEL_TEXT,
  selectionFilters,
} from "./energy-layers";

const layers = energyLayers("#1f62b0");
const byId = new Map(layers.map((layer) => [layer.id, layer]));
const layout = (id: string) =>
  (byId.get(id) as { layout?: Record<string, unknown> }).layout ?? {};

// Evaluador mínimo de los filtros usados por las capas, para comprobar qué
// entidades acepta cada una sin cargar MapLibre (necesita un navegador).
type Props = Record<string, unknown>;
function evaluate(expression: unknown, props: Props): unknown {
  if (!Array.isArray(expression)) return expression;
  const [operator, ...args] = expression as [string, ...unknown[]];
  switch (operator) {
    case "all":
      return args.every((arg) => evaluate(arg, props) === true);
    case "!":
      return !evaluate(args[0], props);
    case "has":
      return (args[0] as string) in props;
    case "get":
      return props[args[0] as string] ?? null;
    case "==":
      return evaluate(args[0], props) === evaluate(args[1], props);
    case "!=":
      return evaluate(args[0], props) !== evaluate(args[1], props);
    case ">":
      return (
        (evaluate(args[0], props) as number) >
        (evaluate(args[1], props) as number)
      );
    default:
      throw new Error(`Operador no previsto: ${operator}`);
  }
}

const fuelPoint = { id: "1234", kind: "fuel", price: 1.459 };
const fuelWithoutPrice = { id: "99", kind: "fuel", price: null };
const charger = { id: "c:ES-1", kind: "charging", power: 150, pclass: 2 };
const cluster = (fuel: number, charging: number) => ({
  point_count: fuel + charging,
  fuel,
  charging,
});

describe("orden y visibilidad de las capas", () => {
  it("crea exactamente las capas declaradas y en el mismo orden", () => {
    expect(layers.map((layer) => layer.id)).toEqual([...ENERGY_LAYER_IDS]);
  });

  it("ya no usa una insignia desplazada sobre el número del grupo", () => {
    for (const layer of layers) {
      const paint = (layer as { paint?: Record<string, unknown> }).paint ?? {};
      if (layer.id.includes("cluster")) {
        expect(paint["circle-translate"]).toBeUndefined();
        expect(paint["text-translate"]).toBeUndefined();
      }
    }
  });

  it("dibuja la selección por encima de todos los marcadores", () => {
    const index = (id: string) =>
      (ENERGY_LAYER_IDS as readonly string[]).indexOf(id);
    for (const id of ["station-points", "charging-points"]) {
      expect(index("selection-halo")).toBeGreaterThan(index(id));
    }
    expect(index("station-point-selected")).toBeGreaterThan(
      index("selection-halo"),
    );
    expect(index("charging-point-selected")).toBeGreaterThan(
      index("selection-halo"),
    );
  });

  it("colorea con la escala de precios la gasolinera elegida y las demás", () => {
    for (const id of PRICE_COLOR_LAYER_IDS) {
      const paint = (byId.get(id) as { paint: Record<string, unknown> }).paint;
      expect(paint["circle-color"]).toBe("#1f62b0");
    }
  });

  it("responde al clic de los dos tipos de grupo", () => {
    expect(CLUSTER_LAYER_IDS).toEqual([
      "station-clusters",
      "charging-clusters",
    ]);
    for (const id of CLUSTER_LAYER_IDS) expect(byId.has(id)).toBe(true);
  });
});

describe("grupos", () => {
  it("distingue gasolineras, cargadores y mezcla sin depender del color", () => {
    const onlyFuel = cluster(120, 0);
    const onlyCharging = cluster(0, 8);
    const mixed = cluster(120, 8);

    expect(evaluate(FUEL_CLUSTER_FILTER, onlyFuel)).toBe(true);
    expect(evaluate(MIXED_CLUSTER_FILTER, onlyFuel)).toBe(false);
    expect(evaluate(CHARGING_CLUSTER_FILTER, onlyFuel)).toBe(false);

    expect(evaluate(FUEL_CLUSTER_FILTER, mixed)).toBe(true);
    expect(evaluate(MIXED_CLUSTER_FILTER, mixed)).toBe(true);
    expect(evaluate(CHARGING_CLUSTER_FILTER, mixed)).toBe(false);

    // Solo cargadores: cuadrado (la forma de su marcador), no círculo.
    expect(evaluate(FUEL_CLUSTER_FILTER, onlyCharging)).toBe(false);
    expect(evaluate(CHARGING_CLUSTER_FILTER, onlyCharging)).toBe(true);
    expect(layout("charging-clusters")["icon-image"]).toBe("charging-cluster");
  });

  it("ningún punto suelto entra en las capas de grupo", () => {
    for (const filter of [
      FUEL_CLUSTER_FILTER,
      MIXED_CLUSTER_FILTER,
      CHARGING_CLUSTER_FILTER,
    ]) {
      expect(evaluate(filter, fuelPoint)).toBe(false);
      expect(evaluate(filter, charger)).toBe(false);
    }
  });

  it("los totales nunca desaparecen y la etiqueta de recarga va debajo", () => {
    expect(layout("station-cluster-count")["text-allow-overlap"]).toBe(true);
    expect(layout("charging-clusters")["text-allow-overlap"]).toBe(true);
    const label = layout("cluster-charging-label");
    expect(label["text-anchor"]).toBe("top");
    // Puede omitirse si choca: el tooltip conserva el recuento.
    expect(label["text-allow-overlap"]).toBeUndefined();
    expect(JSON.stringify(label["text-field"])).toContain("cluster-bolt");
  });

  it("formatea los recuentos en español, sin la abreviatura «k»", () => {
    const field = layout("station-cluster-count")["text-field"];
    expect(field).toEqual([
      "number-format",
      ["get", "point_count"],
      { locale: "es-ES" },
    ]);
  });
});

describe("etiquetas de precio", () => {
  it("aparecen solo desde el zoom de barrio, en gasolineras sueltas con precio", () => {
    expect(PRICE_LABEL_MIN_ZOOM).toBeGreaterThanOrEqual(13);
    expect(PRICE_LABEL_MIN_ZOOM).toBeGreaterThanOrEqual(CLUSTER_MAX_ZOOM);
    expect(byId.get("station-price-labels")?.minzoom).toBe(
      PRICE_LABEL_MIN_ZOOM,
    );
    expect(evaluate(PRICE_LABEL_FILTER, fuelPoint)).toBe(true);
    expect(evaluate(PRICE_LABEL_FILTER, fuelWithoutPrice)).toBe(false);
    expect(evaluate(PRICE_LABEL_FILTER, charger)).toBe(false);
    expect(
      evaluate(PRICE_LABEL_FILTER, { ...cluster(3, 0), kind: "fuel" }),
    ).toBe(false);
  });

  it("usan coma decimal y tres decimales", () => {
    expect(PRICE_LABEL_TEXT).toEqual([
      "number-format",
      ["get", "price"],
      { locale: "es-ES", "min-fraction-digits": 3, "max-fraction-digits": 3 },
    ]);
    // El mismo formato que aplica MapLibre con Intl en su Worker.
    expect(
      new Intl.NumberFormat("es-ES", {
        minimumFractionDigits: 3,
        maximumFractionDigits: 3,
      }).format(1.459),
    ).toBe("1,459");
  });

  it("se recolocan o se omiten antes que solaparse", () => {
    const labels = layout("station-price-labels");
    expect(labels["text-variable-anchor"]).toEqual([
      "left",
      "right",
      "top",
      "bottom",
    ]);
    expect(labels["text-allow-overlap"]).toBeUndefined();
    // Los iconos de recarga ocupan sitio: el precio no los tapa.
    expect(layout("charging-points")["icon-ignore-placement"]).toBeUndefined();
  });
});

describe("selección", () => {
  it("sin selección, las capas superiores no muestran nada", () => {
    const filters = selectionFilters(null);
    for (const filter of Object.values(filters)) {
      expect(evaluate(filter, fuelPoint)).toBe(false);
      expect(evaluate(filter, charger)).toBe(false);
    }
  });

  it("muestra solo la instalación elegida y en la capa de su tipo", () => {
    const fuel = selectionFilters("1234");
    expect(evaluate(fuel["selection-halo"], fuelPoint)).toBe(true);
    expect(evaluate(fuel["station-point-selected"], fuelPoint)).toBe(true);
    expect(evaluate(fuel["charging-point-selected"], fuelPoint)).toBe(false);
    expect(evaluate(fuel["station-point-selected"], fuelWithoutPrice)).toBe(
      false,
    );

    const charging = selectionFilters("c:ES-1");
    expect(evaluate(charging["charging-point-selected"], charger)).toBe(true);
    expect(evaluate(charging["station-point-selected"], charger)).toBe(false);
  });

  it("no resalta un grupo aunque comparta identificador", () => {
    const filters = selectionFilters("1234");
    expect(
      evaluate(filters["selection-halo"], { ...cluster(2, 0), id: "1234" }),
    ).toBe(false);
  });

  it("parte de las mismas capas que se actualizan con setFilter", () => {
    const initial = selectionFilters(null);
    for (const [id, filter] of Object.entries(initial)) {
      expect(
        (byId.get(id) as LayerSpecification & { filter: unknown }).filter,
      ).toEqual(filter);
    }
  });
});
