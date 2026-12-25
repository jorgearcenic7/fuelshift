import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { installationCount, InstallationToggles } from "./charging-controls";

const noop = () => {};

function render(props: Partial<Parameters<typeof InstallationToggles>[0]>) {
  return renderToStaticMarkup(
    <InstallationToggles
      showFuel
      showCharging
      chargingAvailable
      fuelCount={1234}
      chargingCount={56}
      onToggleFuel={noop}
      onToggleCharging={noop}
      {...props}
    />,
  );
}

describe("installationCount", () => {
  it("muestra solo el filtrado si coincide con el total o no hay total", () => {
    expect(installationCount(11495, 11495)).toEqual({
      shown: "11.495",
      total: null,
    });
    expect(installationCount(42, null)).toEqual({ shown: "42", total: null });
  });

  it("añade el total cuando un filtro reduce el recuento", () => {
    expect(installationCount(1234, 11495)).toEqual({
      shown: "1234",
      total: "11.495",
    });
  });

  it("sin recuento no inventa una cifra", () => {
    expect(installationCount(null, 11495)).toBeNull();
  });
});

describe("InstallationToggles", () => {
  it("anuncia «N de total» al lector y mantiene aria-pressed", () => {
    const html = render({ fuelTotal: 11495, chargingTotal: 56 });
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('<span class="sr-only">, 1234 de 11.495</span>');
    // Sin filtro efectivo en recarga, sin «de».
    expect(html).toContain('<span class="sr-only">, 56</span>');
    expect(html).toContain("type-toggle-total");
  });

  it("sin totales conserva el recuento filtrado", () => {
    const html = render({});
    expect(html).not.toContain("type-toggle-total");
    expect(html).toContain('<span class="sr-only">, 1234</span>');
  });

  it("sin catálogo de recarga, el botón queda deshabilitado y sin cifra", () => {
    const html = render({ chargingAvailable: false, chargingTotal: 9 });
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*data-kind="charging"/);
    expect(html).not.toContain(", 56");
  });

  it("el nombre accesible empieza por el tipo de instalación", () => {
    const html = render({ fuelTotal: 11495 });
    const fuelButton = html.slice(0, html.indexOf("</button>"));
    expect(fuelButton).toContain('aria-hidden="true"');
    expect(fuelButton).toContain(
      '<span class="type-toggle-text"><span class="optical">Gasolineras</span>' +
        '<span class="num type-toggle-count" aria-hidden="true">1234' +
        '<span class="type-toggle-total"> de 11.495</span></span>' +
        '<span class="sr-only">, 1234 de 11.495</span></span>',
    );
  });
});
