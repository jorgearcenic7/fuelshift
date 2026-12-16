import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import {
  FavoritesList,
  missingFavoriteText,
  type FavoritesSourceState,
} from "./favorites-list";

// Favoritos que no están en los datos cargados: solo se afirma que han
// desaparecido (y se ofrece quitarlos) cuando los datos están completos.

const noop = () => undefined;

function render(fuelState: FavoritesSourceState) {
  return renderToStaticMarkup(
    <FavoritesList
      keys={["520"]}
      blocked={false}
      stationsById={new Map()}
      chargingByKey={new Map()}
      fuel="gasoline_95_e5"
      unit="€/L"
      fuelState={fuelState}
      chargingState="ready"
      selectedId={null}
      onSelect={noop}
      onRemove={noop}
    />,
  );
}

describe("favoritos ausentes", () => {
  it("con los datos completos dice que ya no aparece y permite quitarlo", () => {
    const html = render("ready");
    expect(html).toContain(
      "Esta gasolinera ya no aparece en los datos publicados.",
    );
    expect(html).toContain('aria-label="Quitar de favoritos"');
  });

  it("con provincias sin cargar no lo da por desaparecido ni ofrece quitarlo", () => {
    // Regresión: un fallo provincial mostraba «ya no aparece» y «Quitar».
    const html = render("partial");
    expect(html).toContain("No se pudo comprobar: algunas provincias");
    expect(html).not.toContain("ya no aparece");
    expect(html).not.toContain("Quitar");
  });

  it("en respaldo deja el cargador ausente guardado sin afirmar una baja", () => {
    const html = renderToStaticMarkup(
      <FavoritesList
        keys={["c:123"]}
        blocked={false}
        stationsById={new Map()}
        chargingByKey={new Map()}
        fuel="gasoline_95_e5"
        unit="€/L"
        fuelState="ready"
        chargingState="discovery"
        selectedId={null}
        onSelect={noop}
        onRemove={noop}
      />,
    );
    expect(html).toContain("Este cargador sigue guardado");
    expect(html).not.toContain("Quitar");
    expect(html).not.toContain("ya no aparece");
  });

  it("distingue cada estado sin afirmar una baja salvo con datos completos", () => {
    for (const state of ["loading", "partial", "failed"] as const) {
      expect(missingFavoriteText(false, state)).not.toContain("ya no aparece");
      expect(missingFavoriteText(true, state)).not.toContain("ya no aparece");
    }
    expect(missingFavoriteText(true, "ready")).toBe(
      "Este cargador ya no aparece en los datos publicados.",
    );
  });
});
