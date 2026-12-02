"use client";

import { usePathname } from "next/navigation";
import { lazy, useState, type ComponentProps } from "react";

const ObservingSession = lazy(() => import("./ObservingSession"));

export default function AppSession(props: ComponentProps<typeof ObservingSession>) {
  const observing = usePathname() === "/";
  const [hasObserved, setHasObserved] = useState(observing);
  if (observing && !hasObserved) setHasObserved(true);
  // Keep the live store mounted after the first visit so browser Back keeps its selection.
  return observing || hasObserved ? <ObservingSession {...props} /> : props.children;
}
