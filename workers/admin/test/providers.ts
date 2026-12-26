// Exclusivo de pruebas. Todos los proveedores responden en memoria.
import { exportJWK, generateKeyPair, SignJWT, type JWTPayload } from "jose";
import type { Env, Fetcher } from "../src/types";

export const testOrigin = "https://admin.e2e.test";
export const testEnv: Env = {
  ADMIN_ORIGIN: testOrigin,
  ACCESS_TEAM_DOMAIN: "https://fuelshift-test.cloudflareaccess.com",
  ACCESS_AUD: "a".repeat(64),
  OWNER_EMAIL: "owner@example.invalid",
  CF_ACCOUNT_ID: "b".repeat(32),
  RUM_SITE_TAG: "c".repeat(32),
  RUM_READ_TOKEN: "synthetic-rum",
  EVENTS_READ_TOKEN: "synthetic-events",
};
export async function identity() {
  const keys = await generateKeyPair("RS256");
  const jwk = {
    ...(await exportJWK(keys.publicKey)),
    kid: "local",
    alg: "RS256",
    use: "sig",
  };
  const token = (overrides: JWTPayload = {}) => {
    const t = Math.floor(Date.now() / 1000);
    return new SignJWT({
      iss: testEnv.ACCESS_TEAM_DOMAIN,
      aud: testEnv.ACCESS_AUD,
      sub: "synthetic-owner",
      iat: t,
      exp: t + 3600,
      type: "app",
      email: testEnv.OWNER_EMAIL,
      ...overrides,
    })
      .setProtectedHeader({ alg: "RS256", kid: "local" })
      .sign(keys.privateKey);
  };
  return { jwk, token };
}
export async function providers(now: number) {
  const issuer = await identity();
  const stamp = new Date(now - 7200000).toISOString();
  const manifest = (source: string) =>
    JSON.stringify({
      schema_version: "1.2.0",
      retrieved_at: stamp,
      province_count: 1,
      provinces: [{ id: "28" }],
      ...(source === "miteco" ? { station_count: 120 } : { site_count: 48 }),
    });
  const hashes = await Promise.all(
    ["miteco", "recarga"].map(async (k) => {
      const hash = await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(manifest(k)),
      );
      return Array.from(new Uint8Array(hash), (v) =>
        v.toString(16).padStart(2, "0"),
      ).join("");
    }),
  );
  const stamps = hashes.map((hash) => ({
    manifest_sha256: hash,
    retrieved_at: stamp,
    status: "updated",
  }));
  const receipt = {
    version: 1,
    commit: "d".repeat(40),
    published_at: new Date(now - 3600000).toISOString(),
    sources: { miteco: stamps[0], recarga: stamps[1] },
  };
  const network: Fetcher = async (input, init) => {
    const url = new URL(String(input));
    if (url.href === testEnv.ACCESS_TEAM_DOMAIN + "/cdn-cgi/access/certs")
      return Response.json({ keys: [issuer.jwk] });
    if (url.hostname === "fuelshift.pages.dev") {
      if (url.pathname === "/data/publication.json")
        return Response.json(receipt);
      const dataset = /^\/data\/(miteco|recarga)\/manifest.json$/.exec(
        url.pathname,
      );
      if (dataset) return new Response(manifest(dataset[1]));
    }
    if (url.hostname === "raw.githubusercontent.com")
      return Response.json({ name: "fuelshift", version: "1.2.0" });
    if (init?.method === "OPTIONS" && url.hostname.endsWith(".workers.dev"))
      return new Response(null, {
        status: 204,
        headers: {
          "Access-Control-Allow-Origin": "https://fuelshift.pages.dev",
          "Access-Control-Allow-Methods": "POST, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type",
        },
      });
    if (url.hostname === "api.github.com")
      return Response.json({
        workflow_runs: [
          {
            head_branch: "main",
            status: "completed",
            conclusion: "success",
            updated_at: stamp,
          },
        ],
      });
    if (url.pathname === "/client/v4/graphql") {
      const { query, variables } = JSON.parse(String(init?.body)) as {
        query: string;
        variables: { filter: { datetime_geq: string; datetime_lt: string } };
      };
      let rows: unknown[];
      if (query.includes("quantiles"))
        rows = [{ quantiles: { lcp: 1380000, inp: 88000, cls: 0.03 } }];
      else if (query.includes("bucket:")) {
        const start = Date.parse(variables.filter.datetime_geq);
        const end = Date.parse(variables.filter.datetime_lt);
        rows = Array.from({ length: 7 }, (_, i) => ({
          count: [49, 61, 55, 83, 74, 96, 102][i],
          sum: { visits: [28, 39, 32, 49, 44, 58, 68][i] },
          dimensions: {
            bucket: new Date(start + ((end - start) * i) / 7).toISOString(),
          },
        }));
      } else {
        const samples: Record<string, string[]> = {
          requestPath: ["/", "/rutas/", "/comparador/"],
          countryName: ["España", "Portugal"],
          deviceType: ["Mobile", "Desktop"],
          userAgentBrowser: ["Chrome", "Safari"],
          refererHost: ["", "example.org"],
        };
        const dim = query.match(/label: (\w+)/)?.[1] ?? "";
        rows = samples[dim].map((label, i) => ({
          count: 160 / (i + 1),
          dimensions: { label },
        }));
      }
      return Response.json({ data: { viewer: { accounts: [{ rows }] } } });
    }
    if (
      url.pathname.endsWith("/analytics_engine/sql") &&
      String(init?.body).includes("blob3 AS country")
    )
      return Response.json({
        data: [
          { country: "ES", count: "90" },
          { country: "XX", count: 3 },
        ],
      });
    if (url.pathname.endsWith("/analytics_engine/sql"))
      return Response.json({
        data: [
          { event: "visit_source", page: "mapa", detail: "google", count: 40 },
          { event: "visit_device", page: "mapa", detail: "mobile", count: 70 },
          { event: "filter_used", page: "mapa", detail: "fuel", count: "68" },
          {
            event: "plan_completed",
            page: "rutas",
            detail: "electric",
            count: "36",
          },
          {
            event: "comparison_used",
            page: "comparador",
            detail: "updated",
            count: "22",
          },
          {
            event: "functional_error",
            page: "mapa",
            detail: "data",
            count: "2",
          },
        ],
      });
    throw new Error("Fuente fuera de la simulación local");
  };
  return { network, issuer, receipt };
}
