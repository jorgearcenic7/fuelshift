import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import type { StatisticsPageData } from "@/data/statistics-page";
import { StatisticsDashboard } from "./statistics-dashboard";

describe("estadísticas sin una vista actual validada", () => {
  const cases: StatisticsPageData[] = [
    { status: "empty" },
    { status: "error", message: "referencia de prueba inválida" },
  ];
  it.each(cases)(
    "mantiene independientes el diario y las fotografías mensuales ($status)",
    (data) => {
      const html = renderToStaticMarkup(<StatisticsDashboard data={data} />);
      expect(html).toContain('id="history-title"');
      expect(html).toContain('id="monthly-history-title"');
      expect(html).toContain('name="statistics-fuel"');
      expect(html).not.toContain('id="history-province"');
      expect(html).not.toContain("Precio medio nacional");
      if (data.status === "error") expect(html).toContain(data.message);
    },
  );
});
