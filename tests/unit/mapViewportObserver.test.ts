import { afterEach, expect, it, vi } from "vitest";
import type { Map as LeafletMap } from "leaflet";
import { observeMapViewport } from "@/lib/mapViewportObserver";

afterEach(() => vi.unstubAllGlobals());

function harness(initial: [number, number], css: [number, number] = initial, hasObserver = true) {
  let scheduled: (() => void) | undefined;
  let notify: (() => void) | undefined;
  const listeners = new Map<string, () => void>();
  const win = { requestAnimationFrame: (cb: () => void) => { scheduled = cb; return 1; }, cancelAnimationFrame: vi.fn(),
    addEventListener: (name: string, cb: () => void) => listeners.set(name, cb),
    removeEventListener: (name: string) => listeners.delete(name) };
  const el = { clientWidth: initial[0], clientHeight: initial[1], ownerDocument: { defaultView: win },
    getBoundingClientRect: () => ({ width: el.clientWidth ? el.clientWidth + css[0] - initial[0] : 0,
      height: el.clientHeight ? el.clientHeight + css[1] - initial[1] : 0 }) };
  const disconnect = vi.fn();
  vi.stubGlobal("ResizeObserver", hasObserver ? class { constructor(cb: () => void) { notify = cb; } observe() {} disconnect() { disconnect(); } } : undefined);
  const map = { getContainer: () => el, getSize: () => ({ x: initial[0], y: initial[1] }), invalidateSize: vi.fn() };
  const release = observeMapViewport(map as unknown as LeafletMap);
  const flush = () => { const cb = scheduled; scheduled = undefined; cb?.(); };
  return { el, map, release, flush, notify: () => notify?.(), resize: () => listeners.get("resize")?.(), disconnect, listeners, cancel: win.cancelAnimationFrame };
}

it("does not invalidate unchanged initial size or fractional CSS changes", () => {
  const h = harness([390, 566], [390.4, 566.4]);
  h.flush(); h.notify(); h.flush();
  expect(h.map.invalidateSize).not.toHaveBeenCalled();
  h.release(); expect(h.disconnect).toHaveBeenCalledOnce(); expect(h.listeners.size).toBe(0);
});

it("uses the window resize fallback and cancels pending work on cleanup", () => {
  const h = harness([390, 566], [390, 566], false); h.flush();
  h.el.clientWidth = 400; h.resize(); h.flush();
  expect(h.map.invalidateSize).toHaveBeenCalledOnce();
  h.resize(); h.release();
  expect(h.cancel).toHaveBeenCalledWith(1);
  expect(h.listeners.size).toBe(0);
});

it("invalidates real size changes and handles hidden then visible", () => {
  const h = harness([0, 0]); h.flush();
  expect(h.map.invalidateSize).not.toHaveBeenCalled();
  h.el.clientWidth = 390; h.el.clientHeight = 566; h.notify(); h.flush();
  expect(h.map.invalidateSize).toHaveBeenCalledWith({ pan: false, debounceMoveend: true });
  h.el.clientWidth = 566; h.el.clientHeight = 390; h.resize(); h.flush();
  expect(h.map.invalidateSize).toHaveBeenCalledTimes(2);
  h.el.clientWidth = 0; h.el.clientHeight = 0; h.notify(); h.flush();
  h.el.clientWidth = 566; h.el.clientHeight = 390; h.notify(); h.flush();
  expect(h.map.invalidateSize).toHaveBeenCalledTimes(3);
  h.release();
});
