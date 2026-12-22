import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { PRIVACY_CONTROLLER } from "@/domain/privacy-controller";

import { describeContext, normalizeView, viewLabel } from "./feedback-context";
import { FeedbackForm } from "./feedback-dialog";
import { FeedbackProvider } from "./feedback-provider";
import { FeedbackHeaderButton, FeedbackLink } from "./feedback-triggers";

const config = { url: "https://sugerencias.e2e.test", turnstileSiteKey: "k" };

const triggers = (
  <>
    <FeedbackHeaderButton />
    <FeedbackLink>¿Ideas o fallos? Cuéntanoslo</FeedbackLink>
    <FeedbackLink options={{ category: "data-error", stationId: "1" }}>
      ¿Precio incorrecto? Avísanos
    </FeedbackLink>
  </>
);

describe("accesos a las sugerencias", () => {
  it("no se muestran sin servicio configurado", () => {
    const html = renderToStaticMarkup(
      <FeedbackProvider config={null}>{triggers}</FeedbackProvider>,
    );
    expect(html).toBe("");
  });

  it("con servicio, cabecera, pie y ficha abren el mismo diálogo", () => {
    const html = renderToStaticMarkup(
      <FeedbackProvider config={config}>{triggers}</FeedbackProvider>,
    );
    expect(html).toContain('aria-label="Sugerencias"');
    expect(html).toContain("¿Ideas o fallos? Cuéntanoslo");
    expect(html).toContain("¿Precio incorrecto? Avísanos");
    expect(html.match(/aria-haspopup="dialog"/g)).toHaveLength(3);
    // Un único diálogo por página, cerrado hasta que se abre.
    expect(html.match(/<dialog/g)).toHaveLength(1);
    expect(html).not.toMatch(/<dialog[^>]* open/);
  });
});

describe("FeedbackForm", () => {
  const html = renderToStaticMarkup(
    <FeedbackForm
      context={{
        view: "/",
        filters: ["Combustible: Gasóleo A"],
        stationId: "4321",
      }}
      initialCategory="data-error"
      turnstileSiteKey="k"
      submit={async () => undefined}
      onDone={() => undefined}
      titleId="t"
    />,
  );

  it("ofrece los tres tipos con el indicado preseleccionado", () => {
    for (const label of ["Idea", "Error en los datos", "Otro"]) {
      expect(html).toContain(label);
    }
    const checked = html.match(/<input[^>]*checked=""[^>]*>/g) ?? [];
    expect(checked.some((input) => input.includes('value="data-error"'))).toBe(
      true,
    );
  });

  it("marca el mensaje como obligatorio y el correo como opcional", () => {
    expect(html).toMatch(/<textarea[^>]*required/);
    expect(html).toContain("Correo (opcional)");
    expect(html).toContain('type="email"');
    expect(html).toContain("Entre 10 y 2000 caracteres.");
  });

  it("enseña el contexto que se enviará y permite quitarlo", () => {
    expect(html).toContain("Incluir el contexto de la página");
    expect(html).toMatch(/type="checkbox" checked=""/);
    expect(html).toContain("Combustible: Gasóleo A");
    expect(html).toContain("4321");
    expect(html).toContain("Sin tu ubicación ni lo que hayas buscado.");
  });

  it("no monta Turnstile hasta pulsar «Enviar» y ofrece el correo", () => {
    // El widget (su contenedor de 65 px) no existe antes de enviar; la
    // información de lo que hace Cloudflare está junto al botón.
    expect(html).not.toContain("min-h-[65px]");
    expect(html).not.toContain("Aceptar y verificar");
    expect(html).toContain(
      "Al pulsar «Enviar», Cloudflare Turnstile comprueba",
    );
    expect(html).toContain("challenges.cloudflare.com");
    expect(html).toContain(`mailto:${PRIVACY_CONTROLLER.contact}`);
  });

  it("pide una casilla propia para el correo, sin marcar por defecto", () => {
    const consent =
      html.match(/<input type="checkbox" class="mt-1"[^>]*>/)?.[0] ?? "";
    expect(consent).not.toBe("");
    expect(consent).not.toContain("checked");
    expect(html).toContain("acepto que FuelShift lo use solo para responder");
  });

  it("incluye una trampa para robots oculta a las tecnologías de apoyo", () => {
    const trap = html.match(/<input[^>]*name="website"[^>]*>/)?.[0] ?? "";
    expect(trap).toContain('tabindex="-1"');
    expect(trap).toContain('aria-hidden="true"');
  });
});

describe("contexto", () => {
  it("normaliza la ruta y descarta parámetros", () => {
    expect(normalizeView("/rutas")).toBe("/rutas/");
    expect(normalizeView("/?lat=40.4#x")).toBe("/");
    expect(normalizeView("/Ñ raro")).toBe("/");
    expect(viewLabel("/comparador/")).toBe("Comparador");
  });

  it("describe vista, filtros e instalación", () => {
    expect(
      describeContext({ view: "/", filters: [], stationId: null }),
    ).toEqual([
      { label: "Vista", value: "Mapa" },
      { label: "Filtros", value: "Ninguno" },
    ]);
  });
});
