import { createRemoteJWKSet, customFetch, jwtVerify } from "jose";
import type { Env, Fetcher } from "./types";
import { HttpError } from "./http";

function deny(): never {
  throw new HttpError(403, "Acceso denegado.");
}

export function accessGuard(network: Fetcher) {
  let team: string | undefined;
  let keys: ReturnType<typeof createRemoteJWKSet> | undefined;
  return async (request: Request, env: Env) => {
    const {
      ADMIN_ORIGIN: origin,
      ACCESS_TEAM_DOMAIN: issuer,
      ACCESS_AUD: audience,
      OWNER_EMAIL: owner,
    } = env;
    if (
      !origin ||
      !/^https:\/\/[a-z0-9.-]+$/.test(origin) ||
      new URL(request.url).origin !== origin ||
      !issuer ||
      !/^https:\/\/[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.cloudflareaccess\.com$/.test(
        issuer,
      ) ||
      !audience ||
      !/^[a-f0-9]{64}$/.test(audience) ||
      !owner ||
      !/^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/.test(owner)
    )
      deny();
    const token = request.headers.get("Cf-Access-Jwt-Assertion");
    if (!token || token.length > 16384) deny();
    if (team !== issuer || !keys) {
      keys = createRemoteJWKSet(new URL("/cdn-cgi/access/certs", issuer), {
        [customFetch]: (url, init) =>
          network(url, { ...init, redirect: "error" }),
        timeoutDuration: 4000,
        cooldownDuration: 30000,
        cacheMaxAge: 300000,
      });
      team = issuer;
    }
    try {
      const { payload } = await jwtVerify(token, keys, {
        issuer,
        audience,
        algorithms: ["RS256"],
        requiredClaims: ["exp", "iat", "sub", "email", "type"],
      });
      if (
        typeof payload.exp !== "number" ||
        !Number.isFinite(payload.exp) ||
        payload.type !== "app" ||
        typeof payload.sub !== "string" ||
        !payload.sub.trim() ||
        typeof payload.iat !== "number" ||
        payload.iat > Date.now() / 1000 + 5 ||
        typeof payload.email !== "string" ||
        payload.email.toLowerCase() !== owner.toLowerCase()
      )
        deny();
      return payload.exp;
    } catch {
      deny();
    }
  };
}
