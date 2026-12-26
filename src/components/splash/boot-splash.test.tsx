import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { BootSplash, type SplashProgress } from "./boot-splash";
import { PARTIAL_TEXT, SPLASH_TIMING } from "./splash-controller";

const noop = () => undefined;
const render = (
  phase: Parameters<typeof BootSplash>[0]["phase"],
  {
    error = null,
    progress = null,
    completed = false,
  }: {
    error?: string | null;
    progress?: SplashProgress | null;
    completed?: boolean;
  } = {},
) =>
  renderToStaticMarkup(
    <BootSplash
      phase={phase}
      completed={completed}
      error={error}
      progress={progress}
      onRetry={noop}
      onSkip={noop}
    />,
  );

const measured: SplashProgress = {
  value: 46,
  text: "Cargando precios de carburantes",
  steps: { fuel: "active", charging: "done", map: "pending" },
};

/** `stroke-dashoffset` en línea del trazo de progreso. */
const dashOffset = (html: string) =>
  /class="boot-splash__progress"[^>]*stroke-dashoffset:(-?[\d.]+)/.exec(
    html,
  )?.[1];

describe("BootSplash (HTML estático)", () => {
  const html = render("waiting");

  it("lleva su CSS crítico en línea y retrasa el contenido 300 ms", () => {
    expect(html).toContain("<style>");
    expect(html).toContain(".boot-splash{position:fixed");
    expect(html).toMatch(/boot-splash-in 200ms ease-out 300ms/);
    // Fondo azul noche, el de la barra superior.
    expect(html).toContain("background:#0b1f3a");
  });

  it("si JavaScript no hidrata, el CSS la retira a la espera máxima", () => {
    // Solo en modo indeterminado, que es el del HTML estático: al hidratar
    // manda el controlador, con la misma espera contada desde el pintado.
    expect(html).toContain(
      `.boot-splash[data-mode=indeterminate]{animation:boot-splash-escape ${SPLASH_TIMING.exitMs}ms ease-out ${SPLASH_TIMING.maxWaitMs}ms forwards}`,
    );
    expect(html).toContain(
      "@keyframes boot-splash-escape{99%,to{opacity:0;visibility:hidden}}",
    );
    expect(SPLASH_TIMING.maxWaitMs).toBe(20_000);
    expect(render("waiting", { progress: measured })).toContain(
      'data-mode="determinate"',
    );
  });

  it("se oculta sin JavaScript", () => {
    expect(html).toContain(
      "<noscript><style>.boot-splash{display:none}</style></noscript>",
    );
  });

  it("el indicador es el icono del logotipo, indeterminado antes de hidratar", () => {
    expect(html).toContain('data-mode="indeterminate"');
    expect(html).toContain('viewBox="0 0 64 64"');
    expect(html).toContain('d="M12 40.5H21C28 40.5 30 24.5 37 24.5H40"');
    expect(html).toContain('rx="14.5"');
    expect(html).toContain('fill="#0B1F3A"');
    // Pista translúcida y trazo de progreso con longitud normalizada.
    expect(html).toContain('stroke-opacity="0.14"');
    expect(html).toContain('pathLength="100"');
    // Tramo del 26 % que recorre la ruta cada 1,4 s, solo con CSS.
    expect(html).toMatch(
      /data-mode=indeterminate\] \.boot-splash__progress\{stroke-dasharray:26 100;[^}]*animation:boot-splash-run 1\.4s linear infinite/,
    );
    // Destino que late y punto verde preparado para el cierre.
    expect(html).toMatch(/cx="51.5" cy="24.5" r="3.9"/);
    expect(html).toContain("boot-splash-beat 1.4s");
    expect(html).toMatch(/r="4.6" fill="#22C55E"/);
  });

  it("es accesible: sin valor inventado antes de medir y estado anunciado", () => {
    expect(html).toContain('role="progressbar"');
    expect(html).not.toContain("aria-valuenow");
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain("Preparando el mapa energético de España");
    expect(html).toContain('alt="FuelShift"');
    // Sin cifras en pantalla.
    expect(html).not.toMatch(/\d+ ?%</);
  });

  it("muestra los tres pasos, pendientes antes de hidratar", () => {
    for (const label of ["Gasolineras", "Cargadores", "Mapa"]) {
      expect(html).toMatch(
        new RegExp(`data-state="pending">${label}<span[^>]*>: pendiente`),
      );
    }
  });

  it("respeta el movimiento reducido: sin latido, onda, rebote ni tramo móvil", () => {
    const reduced = /prefers-reduced-motion:reduce\)\{(.*)\}\s*$/m.exec(html);
    expect(reduced).not.toBeNull();
    const rules = reduced![1]!;
    expect(rules).toMatch(/boot-splash__target[^{]*\{animation:none/);
    expect(rules).toMatch(/boot-splash__wave\{display:none\}/);
    expect(rules).toMatch(/boot-splash__dot\{animation:none/);
    expect(rules).toMatch(
      /data-mode=indeterminate\] \.boot-splash__progress\{animation:none/,
    );
  });

  it("avisa de la espera larga y ofrece entrar", () => {
    const slow = render("slow");
    expect(slow).toContain("Está tardando más de lo normal…");
    expect(slow).toContain("Entrar sin esperar");
  });

  it("muestra el fallo crítico con reintento", () => {
    const failed = render("error", { error: "HTTP 503", progress: measured });
    expect(failed).toContain('role="alert"');
    expect(failed).toContain(
      "No se pudieron cargar los precios de carburantes",
    );
    expect(failed).toContain("HTTP 503");
    expect(failed).toContain("Reintentar");
    expect(failed).toContain("Continuar sin precios");
    expect(failed).not.toContain('role="progressbar"');
    // El destino deja de latir: no hay actividad que indicar.
    expect(failed).toContain(
      "[data-phase=error] .boot-splash__target{animation:none",
    );
  });

  it("al salir deja de ser un diálogo para las tecnologías de apoyo", () => {
    const leaving = render("leaving");
    expect(leaving).toContain('data-phase="leaving"');
    expect(leaving).toContain('aria-hidden="true"');
    expect(leaving).not.toContain('role="dialog"');
  });
});

describe("BootSplash tras hidratar", () => {
  it("el trazo refleja el avance medido sin mostrar números", () => {
    const html = render("waiting", { progress: measured });
    expect(html).toContain('data-mode="determinate"');
    expect(dashOffset(html)).toBe("54");
    expect(html).toContain('aria-valuenow="46"');
    expect(html).toContain('aria-valuetext="Cargando precios de carburantes"');
    expect(html).toContain("Cargando precios de carburantes");
    expect(html).toContain(
      'data-state="active">Gasolineras<span class="boot-splash__sr">: en curso',
    );
    expect(html).toContain(
      'data-state="done">Cargadores<span class="boot-splash__sr">: listo',
    );
    // Transición lineal de 180 ms.
    expect(html).toContain("transition:stroke-dashoffset 180ms linear");
    expect(html).not.toMatch(/>\s*46\s*%?\s*</);
  });

  it("sin avance, el trazo no se dibuja", () => {
    const html = render("waiting", {
      progress: { ...measured, value: 0 },
    });
    expect(dashOffset(html)).toBe("100");
    expect(html).toMatch(/class="boot-splash__progress"[^>]*data-empty=""/);
  });

  it("un paso fallido se marca como no disponible", () => {
    const html = render("waiting", {
      progress: {
        ...measured,
        steps: { fuel: "done", charging: "failed", map: "active" },
      },
    });
    expect(html).toContain(
      'data-state="failed">Cargadores<span class="boot-splash__sr">: no disponible',
    );
  });

  it("una carga parcial se marca como incompleta, sin cierre verde", () => {
    const html = render("leaving", {
      progress: {
        value: 100,
        text: PARTIAL_TEXT,
        steps: { fuel: "partial", charging: "done", map: "done" },
      },
    });
    expect(html).toContain(
      'data-state="partial">Gasolineras<span class="boot-splash__sr">: incompleto',
    );
    expect(html).toContain(PARTIAL_TEXT);
    expect(html).not.toContain("Todo listo");
    expect(html).not.toContain('data-complete=""');
    // Mismo color de aviso que un paso fallido.
    expect(html).toContain(
      ".boot-splash__step[data-state=failed],.boot-splash__step[data-state=partial]{",
    );
  });

  it("el cierre muestra el punto verde con rebote y onda, también al salir", () => {
    const done = {
      value: 100,
      text: "Todo listo",
      steps: { fuel: "done", charging: "done", map: "done" },
    } as const;
    const complete = render("complete", { progress: done, completed: true });
    expect(complete).toContain('data-complete=""');
    expect(complete).toContain("Todo listo");
    expect(complete).toContain("boot-splash-bounce 420ms");
    expect(complete).toContain("boot-splash-wave 900ms");
    const leaving = render("leaving", { progress: done, completed: true });
    expect(leaving).toContain('data-complete=""');
    // Sin cierre (paso fallido o retirada temprana), no hay punto verde.
    expect(render("leaving", { progress: measured })).not.toContain(
      'data-complete=""',
    );
  });
});
