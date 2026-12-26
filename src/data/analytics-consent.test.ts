import { describe, expect, it, vi } from "vitest";

import { ANALYTICS_CONSENT_KEY } from "@/domain/analytics-consent";

import { createAnalyticsConsentStore } from "./analytics-consent";

const NOW = Date.UTC(2026, 11, 13, 12);

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  };
}

function store(
  options: {
    configured?: boolean;
    signal?: boolean;
    storage?: ReturnType<typeof memoryStorage> | null;
  } = {},
) {
  const storage =
    options.storage === undefined ? memoryStorage() : options.storage;
  return {
    storage,
    consent: createAnalyticsConsentStore({
      configured: options.configured ?? true,
      storage: () => storage,
      signal: () => options.signal ?? false,
      now: () => NOW,
    }),
  };
}

describe("estado del consentimiento de analítica", () => {
  it("sin servicios configurados no pregunta ni guarda nada", () => {
    const { consent, storage } = store({ configured: false });
    expect(consent.get()).toBe("off");
    consent.choose("granted");
    expect(consent.granted()).toBe(false);
    expect(storage?.data.size).toBe(0);
  });

  it("con DNT o GPC no pregunta, no guarda y no mide", () => {
    const { consent, storage } = store({ signal: true });
    expect(consent.get()).toBe("signal");
    expect(consent.countable()).toBe(false);
    consent.choose("granted");
    expect(consent.granted()).toBe(false);
    expect(storage?.data.size).toBe(0);
  });

  it("cuenta por defecto, pero Web Analytics espera a aceptar; rechazar detiene todo", () => {
    const { consent, storage } = store();
    const listener = vi.fn();
    consent.subscribe(listener);
    expect(consent.get()).toBe("unknown");
    expect(consent.countable()).toBe(true);
    expect(consent.granted()).toBe(false);

    consent.choose("granted");
    expect(consent.granted()).toBe(true);
    expect(storage?.data.get(ANALYTICS_CONSENT_KEY)).toContain('"granted"');

    consent.choose("denied");
    expect(consent.granted()).toBe(false);
    expect(consent.countable()).toBe(false);
    expect(storage?.data.get(ANALYTICS_CONSENT_KEY)).toContain('"denied"');
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it("recuerda la elección guardada y se sincroniza con otras pestañas", () => {
    const storage = memoryStorage();
    store({ storage }).consent.choose("denied");
    const { consent } = store({ storage });
    expect(consent.get()).toBe("denied");
    storage.data.clear();
    consent.refresh();
    expect(consent.get()).toBe("unknown");
  });

  it("con el almacenamiento bloqueado la elección vale para la página", () => {
    const blocked = createAnalyticsConsentStore({
      configured: true,
      storage: () => {
        throw new Error("bloqueado");
      },
      signal: () => false,
      now: () => NOW,
    });
    expect(blocked.get()).toBe("unknown");
    blocked.choose("granted");
    expect(blocked.granted()).toBe(true);
    // verify() no revoca por no poder leer: conserva la elección de la página.
    expect(blocked.verify()).toBe(true);
  });

  it("verify relee la elección guardada antes de cada envío", () => {
    const storage = memoryStorage();
    const { consent } = store({ storage });
    consent.choose("granted");
    const listener = vi.fn();
    consent.subscribe(listener);
    expect(consent.verify()).toBe(true);
    expect(listener).not.toHaveBeenCalled();

    // Otra pestaña retira sin que llegue el evento `storage`.
    store({ storage }).consent.choose("denied");
    expect(consent.granted()).toBe(true);
    expect(consent.verify()).toBe(false);
    expect(consent.get()).toBe("denied");
    expect(listener).toHaveBeenCalledOnce();

    // Elección borrada o caducada: vuelve al recuento propio por defecto.
    storage.data.clear();
    expect(consent.verify()).toBe(true);
    expect(consent.granted()).toBe(false);
    expect(consent.get()).toBe("unknown");
  });

  it("verify aplica DNT/GPC aunque la elección guardada sea aceptar", () => {
    let signal = false;
    const storage = memoryStorage();
    const consent = createAnalyticsConsentStore({
      configured: true,
      storage: () => storage,
      signal: () => signal,
      now: () => NOW,
    });
    consent.choose("granted");
    signal = true;
    expect(consent.granted()).toBe(false);
    expect(consent.verify()).toBe(false);
    expect(consent.get()).toBe("signal");
    expect(store({ configured: false }).consent.verify()).toBe(false);
  });
});
