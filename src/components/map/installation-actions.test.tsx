import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import {
  BLOCKED_MESSAGE,
  copyText,
  favoriteMessage,
  InstallationActions,
  InstallationActionsView,
  shareLink,
} from "./installation-actions";

const data = { title: "Estación", url: "https://f.example/?gasolinera=520" };
const noop = () => undefined;

const view = (
  props: Partial<Parameters<typeof InstallationActionsView>[0]> = {},
) =>
  renderToStaticMarkup(
    <InstallationActionsView
      kind="fuel"
      favorite={false}
      hasAddress
      feedback={null}
      onToggleFavorite={noop}
      onShare={noop}
      onCopyAddress={noop}
      {...props}
    />,
  );

describe("shareLink", () => {
  it("usa Web Share si existe", async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    const writeText = vi.fn();
    expect(await shareLink({ share, clipboard: { writeText } }, data)).toBe(
      "shared",
    );
    expect(share).toHaveBeenCalledWith(data);
    expect(writeText).not.toHaveBeenCalled();
  });

  it("si la persona cancela no copia nada", async () => {
    const share = vi
      .fn()
      .mockRejectedValue(new DOMException("cancelado", "AbortError"));
    const writeText = vi.fn();
    expect(await shareLink({ share, clipboard: { writeText } }, data)).toBe(
      "cancelled",
    );
    expect(writeText).not.toHaveBeenCalled();
  });

  it("si Web Share falla por otro motivo, copia el enlace", async () => {
    const share = vi
      .fn()
      .mockRejectedValue(new DOMException("no", "NotAllowedError"));
    const writeText = vi.fn().mockResolvedValue(undefined);
    expect(await shareLink({ share, clipboard: { writeText } }, data)).toBe(
      "copied",
    );
    expect(writeText).toHaveBeenCalledWith(data.url);
  });

  it("sin Web Share copia el enlace al portapapeles", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    expect(await shareLink({ clipboard: { writeText } }, data)).toBe("copied");
    expect(writeText).toHaveBeenCalledWith(data.url);
  });

  it("sin portapapeles, o si falla, pide copiarlo a mano", async () => {
    expect(await shareLink({}, data)).toBe("manual");
    expect(await shareLink(undefined, data)).toBe("manual");
    const writeText = vi.fn().mockRejectedValue(new Error("denegado"));
    expect(await shareLink({ clipboard: { writeText } }, data)).toBe("manual");
  });
});

describe("copyText", () => {
  it("copia la dirección o informa del fallo", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    expect(await copyText({ clipboard: { writeText } }, "Calle Mayor 1")).toBe(
      true,
    );
    expect(writeText).toHaveBeenCalledWith("Calle Mayor 1");
    expect(await copyText({}, "Calle Mayor 1")).toBe(false);
    expect(
      await copyText(
        { clipboard: { writeText: vi.fn().mockRejectedValue(new Error()) } },
        "x",
      ),
    ).toBe(false);
  });
});

describe("favoriteMessage", () => {
  it("explica cada resultado", () => {
    expect(favoriteMessage("added", "ready")).toBe("Guardado en favoritos");
    expect(favoriteMessage("removed", "ready")).toBe("Quitado de favoritos");
    expect(favoriteMessage("full", "ready")).toBe(
      "Favoritos llenos: elimina alguno",
    );
    expect(favoriteMessage("added", "blocked")).toBe(BLOCKED_MESSAGE);
    expect(favoriteMessage("full", "blocked")).toBe(
      "Favoritos llenos: elimina alguno",
    );
  });
});

describe("InstallationActionsView", () => {
  it("favorito no pulsado", () => {
    const html = view();
    expect(html).toContain('aria-pressed="false"');
    expect(html).toContain("Guardar en favoritos");
    expect(html).toContain("Compartir");
    expect(html).toContain("Copiar dirección");
    expect(html).toContain('role="status"');
    // Objetivos táctiles de 44 px.
    expect(html.match(/min-h-11/g)).toHaveLength(3);
  });

  it("favorito pulsado", () => {
    const html = view({ favorite: true });
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain("Quitar de favoritos");
    expect(html).not.toContain("Guardar en favoritos");
  });

  it("sin dirección no ofrece copiarla", () => {
    expect(view({ hasAddress: false })).not.toContain("Copiar dirección");
  });

  it("muestra el mensaje y el enlace seleccionable si no hay portapapeles", () => {
    const html = view({
      feedback: {
        text: "Copia este enlace:",
        manualUrl: "https://f.example/?gasolinera=520&lat=40&lng=-3",
      },
    });
    expect(html).toContain("Copia este enlace:");
    expect(html).toContain(
      'value="https://f.example/?gasolinera=520&amp;lat=40&amp;lng=-3"',
    );
    expect(html).toMatch(/readonly=""/i);
    expect(html).toContain('aria-label="Enlace para compartir"');
  });

  it("los cargadores usan el acento violeta", () => {
    const html = view({ kind: "charging", favorite: true });
    expect(html).toContain("bg-[#5a37a6]");
    expect(html).not.toContain("bg-accent ");
  });
});

describe("InstallationActions", () => {
  it("en el render estático parte sin favoritos", () => {
    const html = renderToStaticMarkup(
      <InstallationActions
        installationKey="520"
        name="Estación"
        address={null}
        kind="fuel"
      />,
    );
    expect(html).toContain('aria-pressed="false"');
    expect(html).not.toContain("Copiar dirección");
  });
});
