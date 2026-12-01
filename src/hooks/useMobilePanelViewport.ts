"use client";

import { createContext, createElement, useContext, useSyncExternalStore, type ReactNode } from "react";

const InitialMobileViewport = createContext(false);

export function MobileViewportProvider({ initialMobile, children }: { initialMobile: boolean; children: ReactNode }) {
  return createElement(InitialMobileViewport.Provider, { value: initialMobile }, children);
}

/** Phones and tablets use the same map-first docked control UI. */
export const MOBILE_MAP_PANEL_QUERY =
  "(max-width: 1199px), (max-height: 520px) and (max-width: 1199px)";

export function getMobilePanelSnapshot(): boolean {
  return window.matchMedia(MOBILE_MAP_PANEL_QUERY).matches;
}

function subscribeMobilePanel(onChange: () => void): () => void {
  const query = window.matchMedia(MOBILE_MAP_PANEL_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

export function useMobilePanelViewport(): boolean {
  const initialMobile = useContext(InitialMobileViewport);
  return useSyncExternalStore(subscribeMobilePanel, getMobilePanelSnapshot, () => initialMobile);
}
