import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DEFAULT_PLANNER_PREFERENCES } from "@/domain/routes/planner-preferences";
import { vehicle } from "@/domain/electric-trip-plan/test-fixtures";
import { tariff } from "@/domain/electric-trip-plan/test-fixtures";
import {
  decimal,
  input,
  optionalDecimal,
  PlannerVehicleDialog,
} from "./planner-vehicle-dialog";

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
    const html = renderToStaticMarkup(
      <PlannerVehicleDialog
        open
        preferences={{
          ...DEFAULT_PLANNER_PREFERENCES,
          kind: "electric",
          electric: {
            vehicle: vehicle(),
            conditions: { initialStateOfCharge: 0.8, includeAc: false },
            tariffs: [tariff({ pricePerKwh: 0.45, sessionFeeEuros: 0 })],
          },
        }}
        onClose={noop}
        onSave={noop}
      />,
    );
    expect(html).toContain('value="0,45"');
    // Sin intentar guardar no se marca ningún importe como inválido.
    expect(html).not.toContain('aria-invalid="true"');
  });
});
