"use client";

import Link, { useLinkStatus } from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useContext, useEffect, useRef, useState, useSyncExternalStore, type Dispatch, type SetStateAction } from "react";
import { locationIdentity, sameLocationIdentity } from "@/lib/locationIdentity";
import { StoreContext } from "@/lib/storeContext";
import { buildProductHref, readProductLinkContext, type ProductLinkContext } from "@/lib/productRoutes";

import "./navigation-feedback.css";

/** Prerender skeleton: same four entries so header width never jumps. */
export function NavTabsFallback() {
  return (
    <nav className="nav-tabs" aria-label="页面导航">
      {["今夜观测", "暗夜选址", "火烧云", "云海"].map((label, index) => (
        <Link
          key={label}
          href={index === 0 ? "/" : "#"}
          className={`nav-tab${index === 0 ? " active" : ""}`}
          aria-current={index === 0 ? "page" : undefined}
        >
          <span>{label}</span>
        </Link>
      ))}
    </nav>
  );
}

/** The framework owns navigation; the notice is only shown for slow links. */
function PendingLinkFeedback({ active, label, setNotice }: {
  active: boolean;
  label: string;
  setNotice: Dispatch<SetStateAction<string | null>>;
}) {
  const { pending } = useLinkStatus();

  useEffect(() => {
    if (!pending || active) return;
    let shown = false;
    const timer = window.setTimeout(() => {
      shown = true;
      setNotice(label);
    }, 200);

    const dismiss = () => {
      window.clearTimeout(timer);
      if (shown) setNotice((current) => current === label ? null : current);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) dismiss();
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("popstate", dismiss);
    return () => {
      dismiss();
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("popstate", dismiss);
    };
  }, [active, label, pending, setNotice]);

  return null;
}

/** Shared navigation with explicit workspace purpose, not three look-alike labels. */
export default function NavTabs() {
  const navRef = useRef<HTMLElement>(null);
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => {
    const nav = navRef.current;
    const shell = nav?.closest<HTMLElement>(".app-shell");
    if (!nav || !shell) return;
    // The compact bar can grow when labels wrap or text size changes. Reserve
    // its measured height instead of covering the last data-sheet controls.
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const height = entry.borderBoxSize?.[0]?.blockSize ?? nav.getBoundingClientRect().height;
      const value = `${Math.ceil(height)}px`;
      if (shell.style.getPropertyValue("--product-navigation-height") !== value) {
        shell.style.setProperty("--product-navigation-height", value);
      }
    });
    observer.observe(nav, { box: "border-box" });
    return () => {
      observer.disconnect();
      shell.style.removeProperty("--product-navigation-height");
    };
  }, []);
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const store = useContext(StoreContext);
  const hydrated = useSyncExternalStore(
    () => () => undefined,
    () => true,
    () => false,
  );

  const navigationState = hydrated ? store?.state : null;
  const incomingContext = readProductLinkContext(searchParams);
  const selectedLocation = navigationState?.selectedLocation;
  // Keep scoped catalogue assertions through the coordinate-only home store,
  // but drop them as soon as a different point is selected.
  const navigationIdentity = selectedLocation
    ? incomingContext.identity && sameLocationIdentity(selectedLocation, incomingContext.identity)
      ? incomingContext.identity
      : locationIdentity(selectedLocation, selectedLocation.id.startsWith("finder-") ? "observing" : "coordinate")
    : null;
  const isTopic = pathname === "/fireglow" || pathname === "/cloudsea";
  const navigationContext: ProductLinkContext = isTopic
    ? incomingContext
    : navigationState
    ? {
        location: navigationState.selectedLocation,
        identity: navigationIdentity,
        phase: navigationState.cloudState.activeForecastTime
          ? Number(navigationState.cloudState.activeForecastTime.slice(11, 13)) < 12 ? "morning" : "evening"
          : incomingContext.phase,
        contextVersion: 2,
        night: navigationState.selectedNight,
        model: navigationState.cloudState.model,
        forecastTime: navigationState.cloudState.activeForecastTime,
        forecastEpoch: navigationState.cloudState.activeForecastEpoch,
        observationTime: navigationState.cloudState.activeObservationTime,
        overlay: navigationState.cloudState.overlayMode,
      }
    : {};

  const sitesHref = buildProductHref("/sites", navigationContext);
  const returnOverlay = navigationState?.cloudState.overlayMode;
  const homeContext: ProductLinkContext = {
    ...navigationContext,
    overlay: returnOverlay === "night-lights" ? "forecast-cloud" : returnOverlay,
  };
  const homeHref = buildProductHref("/", homeContext, {
    includeNight: navigationContext.contextVersion === 2,
  });

  const recommendationActive =
    pathname === "/sites" ||
    (pathname === "/" && searchParams.get("panel") === "sites");

  const tabs = [
    {
      id: "map",
      href: homeHref,
      label: "今夜观测",
      hint: "天气与窗口",
      active: pathname === "/" && !recommendationActive,
    },
    {
      id: "sites",
      href: sitesHref,
      label: "暗夜选址",
      hint: "长期暗空",
      active: recommendationActive,
    },
    {
      id: "fireglow",
      href: buildProductHref("/fireglow", navigationContext),
      label: "火烧云",
      hint: "晨晚霞窗口",
      active: pathname === "/fireglow",
    },
    {
      id: "cloudsea",
      href: buildProductHref("/cloudsea", navigationContext),
      label: "云海",
      hint: "云顶与日出",
      active: pathname === "/cloudsea",
    },
  ];

  return (
    <nav ref={navRef} className="nav-tabs product-nav-feedback" aria-label="页面导航">
      {tabs.map((tab) => (
        <Link
          key={tab.id}
          href={tab.href}
          prefetch={false}
          className={`nav-tab${tab.active ? " active" : ""}`}
          aria-current={tab.active ? "page" : undefined}
          title={`${tab.label}：${tab.hint}`}
        >
          <span>{tab.label}</span>
          <small className="nav-tab-hint">{tab.hint}</small>
          <PendingLinkFeedback active={tab.active} label={tab.label} setNotice={setNotice} />
        </Link>
      ))}
      <span className="nav-pending-status" role="status">
        {notice && !tabs.some((tab) => tab.active && tab.label === notice) ? <span>正在打开{notice}</span> : null}
      </span>
    </nav>
  );
}
