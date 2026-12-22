import { describe, expect, it } from "vitest";

import {
  describeDiscount,
  discountedPrice,
  discountFor,
  parseDiscounts,
} from "./brand-discounts";

describe("descuentos por marca", () => {
  it("aplica céntimos o porcentaje con tres decimales y sin bajar de cero", () => {
    expect(
      discountedPrice(1.459, { brand: "REPSOL", kind: "cents", value: 5 }),
    ).toBe(1.409);
    expect(
      discountedPrice(1.5, { brand: "GALP", kind: "percent", value: 3 }),
    ).toBe(1.455);
    expect(discountedPrice(0.2, { brand: "X", kind: "cents", value: 50 })).toBe(
      0,
    );
  });

  it("lee lo guardado descartando lo inválido y los duplicados", () => {
    const raw = JSON.stringify([
      { brand: "REPSOL", kind: "cents", value: 5 },
      { brand: "REPSOL", kind: "percent", value: 2 },
      { brand: "GALP", kind: "percent", value: 40 },
      { brand: "", kind: "cents", value: 3 },
      { brand: "CEPSA", kind: "euros", value: 3 },
      "texto",
      { brand: "BP", kind: "percent", value: 2.5, extra: true },
    ]);
    expect(parseDiscounts(raw)).toEqual([
      { brand: "REPSOL", kind: "cents", value: 5 },
      { brand: "BP", kind: "percent", value: 2.5 },
    ]);
    expect(parseDiscounts("{roto")).toEqual([]);
    expect(parseDiscounts(null)).toEqual([]);
  });

  it("busca el descuento por rótulo exacto y lo describe", () => {
    const list = parseDiscounts(
      JSON.stringify([{ brand: "REPSOL", kind: "cents", value: 4.5 }]),
    );
    expect(discountFor(list, "REPSOL")).toEqual(list[0]);
    expect(discountFor(list, "CEPSA")).toBeNull();
    expect(discountFor(list, null)).toBeNull();
    expect(describeDiscount(list[0]!)).toBe("4,5 cént./L");
    expect(describeDiscount({ brand: "B", kind: "percent", value: 3 })).toBe(
      "3 %",
    );
  });
});
