import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DEFAULT_PLANNER_PREFERENCES } from "@/domain/routes/planner-preferences";
import { vehicle } from "@/domain/electric-trip-plan/test-fixtures";
import { PlannerVehicleDialog } from "./planner-vehicle-dialog";

const noop = () => {};
describe("configuración unificada del vehículo", () => {
  it("reutiliza el diálogo de combustión con el selector de energía", () => {
    const html = renderToStaticMarkup(
      <PlannerVehicleDialog
        open
        preferences={DEFAULT_PLANNER_PREFERENCES}
        onClose={noop}
        onSave={noop}
      />,
    );
    expect(html).toContain("Tipo de vehículo");
    expect(html).toContain("Combustible");
    expect(html).toContain("Depósito");
    expect(html.match(/<dialog/g)).toHaveLength(1);
  });
  it("no inventa capacidad, consumo ni potencia para un primer perfil eléctrico", () => {
    const html = renderToStaticMarkup(
      <PlannerVehicleDialog
        open
        preferences={{ ...DEFAULT_PLANNER_PREFERENCES, kind: "electric" }}
        onClose={noop}
        onSave={noop}
      />,
    );
    expect(html).toContain("Batería útil (kWh)<input");
    expect(html).toContain('value=""');
    expect(html).toContain("Completa los datos de tu vehículo");
    expect(html).toContain(
      "Tiempo estimado sin dato 10–80 %; referencia basada en la potencia máxima indicada.",
    );
    expect(html).toContain("Configuración avanzada");
    expect(html.match(/<dialog/g)).toHaveLength(1);
  });
  it("explica supuestos y autonomía sin abrir avanzada", () => {
    const html = renderToStaticMarkup(
      <PlannerVehicleDialog
        open
        preferences={{
          ...DEFAULT_PLANNER_PREFERENCES,
          kind: "electric",
          electric: {
            vehicle: vehicle(),
            conditions: { initialStateOfCharge: 0.8, includeAc: false },
            tariffs: [],
          },
        }}
        onClose={noop}
        onSave={noop}
      />,
    );
    expect(html).toContain("210 km");
    expect(html).toContain("rendimiento de carga del 90 %");
    expect(html).toContain("3 minutos");
    expect(html).not.toContain("<details open");
  });
  it("solicita corregir magnitudes extremas sin romper el formulario", () => {
    const html = renderToStaticMarkup(
      <PlannerVehicleDialog
        open
        preferences={{
          ...DEFAULT_PLANNER_PREFERENCES,
          kind: "electric",
          electric: {
            vehicle: vehicle({
              usableCapacityKwh: 1e308,
              consumptionKwhPer100Km: 1e-308,
            }),
            conditions: { initialStateOfCharge: 0.8, includeAc: false },
            tariffs: [],
          },
        }}
        onClose={noop}
        onSave={noop}
      />,
    );
    expect(html).toContain("Completa los datos de tu vehículo");
  });
});
