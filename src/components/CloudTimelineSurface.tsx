"use client";

import type { ComponentProps } from "react";
import "./cloud-timeline.css";

/** Load timeline presentation only where the controls are actually visible. */
export default function CloudTimelineSurface(props: ComponentProps<"section">) {
  return <section {...props} />;
}
