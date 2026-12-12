// Solo amplía la CSP de out/ cuando el propietario activa un servicio en el build.
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

function origin(value) {
  const parsed = new URL(value);
  if (
    parsed.protocol !== "https:" ||
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash ||
    parsed.pathname !== "/"
  ) {
    throw new Error(
      "El servicio necesita un origen HTTPS exacto, sin credenciales ni ruta.",
    );
  }
  return parsed.origin;
}

export function serviceHeaders(base, env = process.env) {
  const line = /^  Content-Security-Policy: (.+)$/m;
  const match = base.match(line);
  if (!match) throw new Error("No se encontró la CSP base.");
  const directives = new Map(
    match[1].split(";").map((part) => {
      const [key, ...values] = part.trim().split(/\s+/);
      return [key, new Set(values)];
    }),
  );
  const allow = (directive, value) => {
    if (!directives.has(directive)) directives.set(directive, new Set());
    directives.get(directive).add(value);
  };
  let changed = false;
  if (env.NEXT_PUBLIC_WEB_ANALYTICS_ENABLED === "true") {
    if (!/^[a-f0-9]{32}$/.test(env.NEXT_PUBLIC_WEB_ANALYTICS_TOKEN ?? ""))
      throw new Error("Falta el token público válido de Web Analytics.");
    allow("script-src", "https://static.cloudflareinsights.com");
    allow("connect-src", "https://cloudflareinsights.com");
    changed = true;
  }
  if (env.NEXT_PUBLIC_ANALYTICS_ENABLED === "true") {
    allow("connect-src", origin(env.NEXT_PUBLIC_ANALYTICS_URL));
    changed = true;
  }
  if (env.NEXT_PUBLIC_FEEDBACK_URL || env.NEXT_PUBLIC_TURNSTILE_SITE_KEY) {
    if (!/^[\w-]{1,100}$/.test(env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? ""))
      throw new Error("Falta la clave pública de Turnstile.");
    allow("connect-src", origin(env.NEXT_PUBLIC_FEEDBACK_URL));
    allow("script-src", "https://challenges.cloudflare.com");
    allow("frame-src", "https://challenges.cloudflare.com");
    changed = true;
  }
  if (!changed) return base;
  const policy = [...directives]
    .map(([key, values]) => [key, ...values].join(" "))
    .join("; ");
  if (`  Content-Security-Policy: ${policy}`.length > 2_000)
    throw new Error("La CSP supera el límite de Pages.");
  return base.replace(line, `  Content-Security-Policy: ${policy}`);
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const base = await readFile("public/_headers", "utf8");
  await writeFile("out/_headers", serviceHeaders(base), "utf8");
}
