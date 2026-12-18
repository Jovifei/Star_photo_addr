"use client";

import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import dynamic from "next/dynamic";
import { ChevronDown, ChevronUp } from "lucide-react";
import { useMobilePanelViewport } from "@/hooks/useMobilePanelViewport";
import { APP_VERSION_LABEL } from "@/lib/appVersion";

const ChangelogModal = dynamic(() => import("@/components/ChangelogModal"));

export type MobileSheetLevel = "peek" | "half" | "full";
const LEVELS: MobileSheetLevel[] = ["peek", "half", "full"];

/** A persistent, non-modal map companion. Only its handle owns the vertical drag. */
export default function MobileDataSheet({
  title,
  conclusion,
  bestTime,
  status,
  previewStatus,
  selectionKey,
  collapseToPeek = false,
  children,
}: {
  title: string;
  conclusion: string;
  bestTime?: string | null;
  status?: string | null;
  previewStatus?: string;
  selectionKey?: string | null;
  collapseToPeek?: boolean;
  children: ReactNode | ((level: MobileSheetLevel) => ReactNode);
}) {
  const mobile = useMobilePanelViewport();
  const [level, setLevel] = useState<MobileSheetLevel>("peek");
  const [bodyMounted, setBodyMounted] = useState(false);
  const [changelogOpen, setChangelogOpen] = useState(false);
  const lastSelection = useRef(selectionKey);
  const dragStart = useRef<number | null>(null);
  const handleRef = useRef<HTMLDivElement>(null);
  const collapseButtonRef = useRef<HTMLButtonElement>(null);
  const expandButtonRef = useRef<HTMLButtonElement>(null);
  const pendingFocus = useRef<"peek" | "full" | null>(null);

  useEffect(() => {
    if (pendingFocus.current !== level) return;
    pendingFocus.current = null;
    const target = level === "full" ? collapseButtonRef : expandButtonRef;
    const frame = window.requestAnimationFrame(() => (target.current ?? handleRef.current)?.focus({ preventScroll: true }));
    return () => window.cancelAnimationFrame(frame);
  }, [level]);

  useEffect(() => {
    if (selectionKey && selectionKey !== lastSelection.current) {
      setBodyMounted(true);
      setLevel("half");
    }
    lastSelection.current = selectionKey;
  }, [selectionKey]);

  const step = (direction: -1 | 1) => {
    if (direction === 1) setBodyMounted(true);
    setLevel((current) => LEVELS[Math.max(0, Math.min(2, LEVELS.indexOf(current) + direction))]);
  };
  const stepFromButton = (direction: -1 | 1) => {
    const destination = direction === -1 && collapseToPeek
      ? "peek"
      : LEVELS[Math.max(0, Math.min(2, LEVELS.indexOf(level) + direction))];
    if (destination !== "peek") setBodyMounted(true);
    // Move focus after the new level commits and the previous button unmounts.
    pendingFocus.current = destination === "peek" || destination === "full" ? destination : null;
    setLevel(destination);
  };
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    dragStart.current = event.clientY;
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const start = dragStart.current;
    dragStart.current = null;
    if (start === null) return;
    const travel = event.clientY - start;
    if (Math.abs(travel) >= 36) step(travel < 0 ? 1 : -1);
  };

  // CSS selects the viewport; render the real summary before hydration.
  return (
    <section className="mobile-data-sheet" data-level={level} data-testid="mobile-data-sheet" aria-label={`${title}数据面板`}>
      <div
        ref={handleRef}
        className="mobile-data-sheet-handle"
        role="separator"
        aria-label="拖动调整数据面板高度"
        aria-orientation="horizontal"
        aria-valuemin={0}
        aria-valuemax={2}
        aria-valuenow={LEVELS.indexOf(level)}
        tabIndex={0}
        onPointerDown={onPointerDown}
        onPointerUp={onPointerUp}
        onPointerCancel={() => { dragStart.current = null; }}
        onKeyDown={(event) => {
          if (event.key === "ArrowUp") { event.preventDefault(); step(1); }
          if (event.key === "ArrowDown") { event.preventDefault(); step(-1); }
          if (event.key === "Escape") { event.preventDefault(); setLevel("peek"); }
        }}
      ><span /></div>
      <div className="mobile-data-sheet-summary">
        <div className="mobile-data-sheet-copy">
          <span className="mobile-data-sheet-location">{title}</span>
          <strong>{conclusion}</strong>
          <small role={level === "peek" && previewStatus ? "status" : undefined}>
            {level === "peek" && status ? previewStatus ?? status : bestTime || "选择地图上的地点查看条件"}
          </small>
        </div>
        <div className="mobile-data-sheet-actions">
          {level !== "peek" ? (
            <button ref={collapseButtonRef} type="button" aria-label="收起数据面板" onClick={() => stepFromButton(-1)}>
              <ChevronDown size={18} aria-hidden="true" />{collapseToPeek ? <span>收起</span> : null}
            </button>
          ) : null}
          {level !== "full" ? (
            <button ref={expandButtonRef} type="button" aria-label="展开数据面板" onClick={() => stepFromButton(1)}>
              <ChevronUp size={18} aria-hidden="true" />{collapseToPeek ? <span>展开</span> : null}
            </button>
          ) : null}
        </div>
      </div>
      {status && level !== "peek" ? <p className="mobile-data-sheet-status" role="status"><span className="mobile-data-sheet-status-text">{status}</span></p> : null}
      {mobile && bodyMounted ? <div className="mobile-data-sheet-body" data-testid="mobile-data-sheet-body">
        {typeof children === "function" ? children(level) : children}
        <button type="button" className="mobile-sheet-version" aria-label={`查看版本更新记录 ${APP_VERSION_LABEL}`}
          onClick={() => setChangelogOpen(true)}>更新记录 · {APP_VERSION_LABEL}</button>
        {changelogOpen ? <ChangelogModal open onClose={() => setChangelogOpen(false)} /> : null}
      </div> : null}
    </section>
  );
}
