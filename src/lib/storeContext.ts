"use client";

import { createContext } from "react";
import type { StoreContextValue } from "@/lib/store";

export const StoreContext = createContext<StoreContextValue | null>(null);
