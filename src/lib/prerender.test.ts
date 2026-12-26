import { afterEach, expect, it, vi } from "vitest";

import { isPrerendering, onceVisited } from "./prerender";

afterEach(() => vi.unstubAllGlobals());

it("en una visita normal se ejecuta al momento", () => {
  vi.stubGlobal("document", {});
  const callback = vi.fn();
  onceVisited(callback);
  expect(isPrerendering()).toBe(false);
  expect(callback).toHaveBeenCalledTimes(1);
});

it("en una página precargada espera a que se muestre, y se puede cancelar", () => {
  const target = Object.assign(new EventTarget(), { prerendering: true });
  vi.stubGlobal("document", target);
  const shown = vi.fn();
  const cancelled = vi.fn();
  onceVisited(shown);
  onceVisited(cancelled)();
  expect(shown).not.toHaveBeenCalled();
  target.prerendering = false;
  target.dispatchEvent(new Event("prerenderingchange"));
  expect(shown).toHaveBeenCalledTimes(1);
  expect(cancelled).not.toHaveBeenCalled();
});
