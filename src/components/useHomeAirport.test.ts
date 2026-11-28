import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ORIGIN_STORAGE_KEY } from "./originHelpers";
import { canUseGeolocation, rememberOrigin, subscribeRememberedOrigin } from "./useHomeAirport";

// Navegador de mentira (sem DOM nem rede): localStorage em memória, eventos da aba
// e uma geolocalização espiã que acusa qualquer pedido de permissão.

function fakeBrowser(initial: Record<string, string> = {}, secure = true) {
  const data = new Map(Object.entries(initial));
  const target = new EventTarget();
  const getCurrentPosition = vi.fn();
  const win = {
    isSecureContext: secure,
    localStorage: {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => void data.set(key, value),
    },
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
    dispatchEvent: target.dispatchEvent.bind(target),
  };
  vi.stubGlobal("window", win);
  vi.stubGlobal("navigator", { geolocation: { getCurrentPosition } });
  vi.stubGlobal("document", {});
  return { data, getCurrentPosition };
}

describe("origem do assistente ao abrir a página", () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("usa a última origem lembrada e nunca pede a localização", () => {
    const browser = fakeBrowser({ [ORIGIN_STORAGE_KEY]: "VIX" });
    const found = vi.fn();
    const stop = subscribeRememberedOrigin(found);
    expect(found).toHaveBeenCalledExactlyOnceWith("VIX");
    expect(browser.getCurrentPosition).not.toHaveBeenCalled();
    stop();
  });

  it("sem origem lembrada não inventa uma nem pede a localização", () => {
    const browser = fakeBrowser();
    const found = vi.fn();
    subscribeRememberedOrigin(found)();
    expect(found).not.toHaveBeenCalled();
    expect(browser.getCurrentPosition).not.toHaveBeenCalled();
  });

  it("rememberOrigin guarda o código e avisa os campos da página", () => {
    const browser = fakeBrowser();
    const found = vi.fn();
    const stop = subscribeRememberedOrigin(found);
    rememberOrigin("cnf");
    expect(browser.data.get(ORIGIN_STORAGE_KEY)).toBe("CNF");
    expect(found).toHaveBeenCalledExactlyOnceWith("CNF");
    stop();
    rememberOrigin("GRU");
    expect(found).toHaveBeenCalledTimes(1); // depois de desligar, não ouve mais
  });

  it("código inválido não é guardado nem anunciado", () => {
    const browser = fakeBrowser();
    const found = vi.fn();
    const stop = subscribeRememberedOrigin(found);
    rememberOrigin("vitória");
    expect(browser.data.has(ORIGIN_STORAGE_KEY)).toBe(false);
    expect(found).not.toHaveBeenCalled();
    stop();
  });

  it("em página não segura (HTTP pela rede local) o botão de localização some", () => {
    fakeBrowser({}, false);
    expect(canUseGeolocation()).toBe(false);
    fakeBrowser({}, true);
    expect(canUseGeolocation()).toBe(true);
  });
});
