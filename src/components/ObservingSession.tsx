"use client";

import { Suspense, type ReactNode } from "react";
import ProductStateBridge from "@/components/ProductStateBridge";
import { StoreProvider } from "@/lib/store";

export default function ObservingSession({
  children,
  initialNow,
  initialClock,
}: {
  children: ReactNode;
  initialNow: string;
  initialClock: { night: string; forecastTime: string };
}) {
  return (
    <StoreProvider initialNow={initialNow} initialClock={initialClock}>
      <Suspense fallback={null}>
        <ProductStateBridge />
      </Suspense>
      {children}
    </StoreProvider>
  );
}
