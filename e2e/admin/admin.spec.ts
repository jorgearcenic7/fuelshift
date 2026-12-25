import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  expect,
  test as base,
  type Page,
  type TestInfo,
} from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { createAdmin } from "../../workers/admin/src/index";
import { localDb } from "../../workers/admin/test/db";
import {
  providers,
  testEnv,
  testOrigin,
} from "../../workers/admin/test/providers";
import type { Env } from "../../workers/admin/src/types";

const title = "Revisar el filtro del mapa";
const sample = "buzon-sintetico@example.invalid";
const types = {
  html: "text/html",
  js: "text/javascript",
  css: "text/css",
  svg: "image/svg+xml",
  woff2: "font/woff2",
  txt: "text/plain",
};
const test = base.extend<{
  local: {
    authorized: (v: boolean) => void;
    calls: string[];
    partial: () => void;
  };
}>({
  local: async ({ context }, supply) => {
    const { db, sqlite, migrate } = localDb();
    const now = Date.now();
    const fixture = await providers(now);
    let allowed = true;
    let broken = false;
    const calls: string[] = [];
    const insert = sqlite.prepare(
      "INSERT INTO suggestions(id,created_at,category,message,status,email,context) VALUES (?,?,?,?,?,?,?)",
    );
    insert.run(
      "sample",
      now - 60_000,
      "idea",
      title,
      "revisada",
      sample,
      '{"view":"mapa","filters":["Gasolina 95"],"stationId":null}',
    );
    for (let i = 1; i <= 21; i++)
      insert.run(
        "synthetic-" + i,
        now - i * 3_600_000,
        i % 2 ? "other" : "data-error",
        "Sugerencia sintética " + i,
        "nueva",
        null,
        null,
      );
    migrate();
    const env: Env = {
      ...testEnv,
      FEEDBACK_DB: db,
      ASSETS: {
        async fetch(req) {
          const asset = new URL(req.url).pathname;
          const ext = asset.split(".").pop() as keyof typeof types;
          const body = await readFile(
            join("workers/admin/dist", asset.slice(1)),
          ).catch(() => null);
          return body
            ? new Response(new Uint8Array(body), {
                headers: { "content-type": types[ext] },
              })
            : new Response(null, { status: 404 });
        },
      },
    };
    const worker = createAdmin(
      async (url, init) => {
        if (broken && String(init?.body).includes("userAgentBrowser"))
          return new Response(null, { status: 429 });
        if (broken && String(url).includes("update-ripree.yml"))
          return new Response(null, { status: 403 });
        return fixture.network(url, init);
      },
      () => now,
    );
    const token = await fixture.issuer.token();
    await context.route("**/*", async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      if (url.origin !== testOrigin) {
        await route.abort();
        return;
      }
      calls.push(url.pathname);
      const headers = new Headers(await req.allHeaders());
      if (allowed) headers.set("cf-access-jwt-assertion", token);
      const bytes = req.postDataBuffer();
      const response = await worker.fetch(
        new Request(url, {
          method: req.method(),
          headers,
          body: bytes ? new Uint8Array(bytes) : undefined,
        }),
        env,
      );
      await route.fulfill({
        status: response.status,
        headers: Object.fromEntries(response.headers),
        body: Buffer.from(await response.arrayBuffer()),
      });
    });
    try {
      await supply({
        authorized(v) {
          allowed = v;
        },
        calls,
        partial() {
          broken = true;
        },
      });
    } finally {
      sqlite.close();
    }
  },
});
const nav = (page: Page) =>
  page.getByRole("navigation", { name: "Secciones de administración" });
async function capture(page: Page, info: TestInfo, name: string) {
  if (process.env.ADMIN_CAPTURE === "1")
    await page.screenshot({
      path: info.outputPath(name + ".png"),
      animations: "disabled",
    });
}
test("el acceso privado verifica la sesión antes de mostrar Administración", async ({
  page,
  local,
}, info) => {
  await page.goto(testOrigin + "/acceso");
  const admin = page.getByRole("link", { name: "Administración", exact: true });
  await expect(admin).toBeVisible();
  await expect(page.locator("[data-theme]")).toHaveAttribute(
    "data-theme",
    info.project.name === "movil" ? "dark" : "light",
  );
  expect(local.calls.filter((path) => path.startsWith("/api/"))).toEqual([]);
  await expect(
    page.getByRole("link", { name: "Cerrar sesión" }),
  ).toHaveAttribute("href", "/cdn-cgi/access/logout");
  await expect(page.getByRole("link", { name: "Mapa" })).toHaveAttribute(
    "href",
    "https://fuelshift.pages.dev/",
  );
  await page.reload();
  await expect(admin).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("link", { name: "Volver a FuelShift" }),
  ).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(admin).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("heading", { name: "Resumen", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Volver a FuelShift" }),
  ).toHaveAttribute("href", "https://fuelshift.pages.dev/");
  await page.goto(testOrigin + "/acceso");
  await expect(admin).toBeVisible();
  await page.route(testOrigin + "/cdn-cgi/access/logout", async (route) => {
    local.authorized(false);
    await route.fulfill({
      contentType: "text/plain; charset=utf-8",
      body: "Sesión cerrada",
    });
  });
  await page.getByRole("link", { name: "Cerrar sesión" }).click();
  await expect(page.getByText("Sesión cerrada")).toBeVisible();
  await page.goBack();
  await expect(page.getByText("Acceso denegado.")).toBeVisible();
  await expect(admin).toHaveCount(0);
  expect((await page.goto(testOrigin + "/"))?.status()).toBe(403);
});
test("oculta el enlace si falla la comprobación o caduca la sesión", async ({
  page,
  local,
}) => {
  const admin = page.getByRole("link", { name: "Administración", exact: true });
  await page.route(testOrigin + "/acceso", async (route) => {
    if (route.request().method() === "HEAD") await route.abort();
    else await route.fallback();
  });
  await page.goto(testOrigin + "/acceso");
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(admin).toHaveCount(0);
  await page.unroute(testOrigin + "/acceso");
  await page.route(testOrigin + "/acceso", async (route) => {
    if (route.request().method() === "HEAD")
      await route.fulfill({
        status: 204,
        headers: { "X-FuelShift-Session-Ttl": "2" },
      });
    else await route.fallback();
  });
  await page.reload();
  await expect(admin).toBeVisible();
  await expect(admin).toHaveCount(0);
  local.authorized(false);
  await page.evaluate(() => {
    const fake = document.createElement("a");
    fake.href = "/";
    fake.textContent = "Administración";
    document.body.append(fake);
  });
  await admin.click();
  await expect(page.getByText("Acceso denegado.")).toBeVisible();
});
test("resumen, teclado, tema y diseño adaptable", async ({
  page,
  local,
}, info) => {
  expect(local.calls).toHaveLength(0);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(testOrigin);
  await expect(
    page.getByRole("heading", { name: "Resumen", exact: true }),
  ).toBeVisible();
  await expect(page.getByText(title)).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Actividad de funcionalidades" }),
  ).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    await page.evaluate(() => document.documentElement.clientWidth),
  );
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("link", { name: "Saltar al contenido" }),
  ).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("main")).toBeFocused();
  expect(
    (
      await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze()
    ).violations,
  ).toEqual([]);
  await capture(page, info, "resumen");
  await page
    .getByRole("button", {
      name:
        info.project.name === "movil"
          ? "Activar modo claro"
          : "Activar modo oscuro",
    })
    .click();
  await expect(page.locator(".admin")).toHaveAttribute(
    "data-theme",
    info.project.name === "movil" ? "light" : "dark",
  );
  expect(errors).toEqual([]);
});
test("filtra y pagina, muestra los datos adjuntos bajo demanda, guarda y borra con confirmación", async ({
  page,
  local,
}, info) => {
  await page.goto(testOrigin + "#sugerencias");
  await expect(page.getByText("Página 1 de 2")).toBeVisible();
  await page.getByRole("button", { name: "Siguiente" }).click();
  await expect(page.getByText("Página 2 de 2")).toBeVisible();
  await page.getByRole("searchbox", { name: "Buscar" }).fill("filtro del mapa");
  await page
    .getByRole("combobox", { name: "Estado" })
    .selectOption("en_revision");
  await page.getByRole("button", { name: "Aplicar filtros" }).click();
  await expect(page.getByText("1 sugerencia", { exact: true })).toBeVisible();
  await capture(page, info, "sugerencias");
  await page.getByRole("link", { name: new RegExp(title) }).click();
  await expect(
    page.getByRole("heading", { name: "Detalle de la sugerencia" }),
  ).toBeFocused();
  await expect(page.getByText(sample)).toHaveCount(0);
  expect(local.calls).not.toContain("/api/suggestions/sample/email");
  await page.getByRole("button", { name: "Consultar correo" }).click();
  await expect(page.getByText(sample)).toBeVisible();
  await page.getByRole("button", { name: "Ocultar correo" }).click();
  await page.getByRole("button", { name: "Consultar contexto" }).click();
  await expect(page.getByText("Gasolina 95", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Ocultar contexto" }).click();
  await page.getByRole("combobox", { name: "Estado" }).selectOption("denegada");
  await expect(
    page.getByRole("button", { name: "Guardar cambios" }),
  ).toBeDisabled();
  await page.getByLabel("Motivo de denegación").fill("Caso de prueba");
  await page.getByLabel("Notas privadas").fill("Nota de prueba");
  await page.getByLabel("Respuesta preparada").fill("Borrador de prueba");
  await page.getByRole("button", { name: "Guardar cambios" }).click();
  await expect(page.getByText("Cambios guardados.")).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Respuesta preparada")).toHaveValue(
    "Borrador de prueba",
  );
  await page.getByRole("button", { name: "Eliminar sugerencia" }).click();
  await expect(page.getByRole("alertdialog")).toBeVisible();
  await expect(page.getByRole("button", { name: "Cancelar" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await page.getByRole("button", { name: "Eliminar sugerencia" }).click();
  await page.getByRole("button", { name: "Confirmar eliminación" }).click();
  await expect(
    page.getByRole("heading", { name: "Sugerencias", exact: true }),
  ).toBeVisible();
  await expect(page.getByText(title)).toHaveCount(0);
});
test("analítica con cambio de periodo, fallo parcial y evidencias de sistema", async ({
  page,
  local,
}, info) => {
  local.partial();
  await page.goto(testOrigin + "#analitica");
  await expect(
    page.getByText("La fuente ha alcanzado su límite de consultas."),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Errores funcionales" }),
  ).toBeVisible();
  await expect(
    page.getByRole("img", { name: /Evolución de páginas vistas/ }),
  ).toBeVisible();
  await page.getByRole("link", { name: "30 días" }).click();
  await expect(page.getByRole("link", { name: "30 días" })).toHaveAttribute(
    "aria-current",
    "true",
  );
  await expect(
    page.getByRole("img", { name: /Evolución de páginas vistas/ }),
  ).toBeVisible();
  await capture(page, info, "analitica");
  await nav(page).getByRole("link", { name: "Sistema" }).click();
  await expect(
    page.getByRole("heading", { name: "Sistema", exact: true }),
  ).toBeFocused();
  await expect(page.getByText("1.2.0", { exact: true })).toBeVisible();
  await expect(
    page.getByText("Sin evidencia concluyente", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText(/GitHub Actions denegó el acceso/)).toBeVisible();
  await expect(page.getByText("CORS verificado", { exact: true })).toHaveCount(
    3,
  );
  await expect(
    page.getByText("Funcionamiento sin verificar", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Las comprobaciones disponibles no comunican incidencias."),
  ).toHaveCount(0);
  await capture(page, info, "sistema");
});
test("sin Access se deniega el documento, JS y API; una sesión perdida se retira de la interfaz", async ({
  page,
  local,
}) => {
  local.authorized(false);
  for (const path of ["/", "/index.html", "/assets/app.js", "/api/inbox"])
    expect((await page.goto(testOrigin + path))?.status()).toBe(403);
  local.authorized(true);
  await page.goto(testOrigin);
  await expect(page.getByText(title)).toBeVisible();
  local.authorized(false);
  await nav(page).getByRole("link", { name: "Sistema" }).click();
  await expect(
    page.getByRole("heading", { name: "Acceso restringido" }),
  ).toBeVisible();
  await expect(page.getByText(title)).toHaveCount(0);
});
