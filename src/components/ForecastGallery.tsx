"use client";

import { useRef, useState, useCallback, type ReactNode } from "react";
import { ArrowUpDown, ChartNoAxesColumn, ChevronDown, MapPin, Search, Sunrise, Sunset, X } from "lucide-react";
import { createPortal } from "react-dom";
import "./forecast-gallery.css";

type Phase = "morning" | "evening";
export type GallerySite = { id: string; name: string; province?: string; altitude?: number | null };
export type GalleryValue = { score: number; time?: string | null; facts?: string; clouds?: (number | null | undefined)[] };
export type GalleryDay = {
  date: string;
  values: Map<string, GalleryValue>;
  reason: (id: string) => string;
  status: string;
  layers?: number;
  collectedAt?: string | null;
  retainedAt?: string | null;
};
export type GalleryProps = {
  topic: "cloudsea" | "fireglow";
  sites: GallerySite[];
  days: GalleryDay[];
  phase: Phase;
  onPhase: (phase: Phase) => void;
  initialId?: string | null;
  initialDay: 0 | 1;
  source: string;
  historical?: boolean;
  navigation: ReactNode;
  onMap: (id: string, offset: 1 | 2) => void;
  close?: () => void;
};

export function ForecastGallery({ topic, sites, days, phase, onPhase, initialDay, initialId,
  source, historical = false, navigation, onMap, close }: GalleryProps) {
  const [index, setIndex] = useState(initialDay);
  const [pinned, select] = useState(initialId);
  const [query, search] = useState("");
  const focus = useRef<HTMLDivElement>(null);
  const isCloud = topic === "cloudsea";
  const active = days[index];
  const other = days[index === 0 ? 1 : 0];
  const noData = !days.some(day => day.values.size > 0);
  const filtered = sites.filter(site => (site.name + (site.province ?? "")).includes(query.trim()));
  const empty = noData && !query.trim();
  const commonCount = [...active.values.keys()].filter(id => other.values.has(id)).length;
  const strongest = Math.max(-1, ...Array.from(active.values.values(), entry => entry.score));
  const score = (id: string) => active.values.get(id)?.score ?? -1;
  const ranked = filtered.sort((a, b) => score(b.id) - score(a.id));
  const top = ranked.find(site => score(site.id) >= 0);
  const selected = sites.find(s => s.id === pinned) ?? top;
  const value = selected && active.values.get(selected.id);
  const labels = ["明天", "后天"];
  const moment = isCloud ? ["晨间", "傍晚"] : ["朝霞", "晚霞"];
  const title = isCloud ? "云海" : "火烧云";
  const period = moment[phase === "morning" ? 0 : 1];
  const shortDate = (date: string) => date.slice(5).replace("-", ".");
  function collection(day: GalleryDay) {
    return day.collectedAt ?? (day.retainedAt ? "旧 " + day.retainedAt : "时间未知");
  }
  function showSelection() {
    const panel = focus.current;
    if (!panel || getComputedStyle(panel).position !== "static") return;
    const far = panel.getBoundingClientRect().top < -window.innerHeight;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    panel.scrollIntoView({ block: "start", behavior: far || reduced ? "instant" : "smooth" });
  }
  function chooseDay(day: number) {
    setIndex(day === 0 ? 0 : 1);
    showSelection();
  }
  return <div className="fg" data-topic={topic}>
    <div className="fg-nav">{navigation}</div>
    <div className="fg-wrap">
      <div className="fg-tools">
        <div className="fg-switch" role="group" aria-label="选择日期">
          {days.map((d, i) => <button type="button" key={d.date} aria-pressed={index === i}
            onClick={() => chooseDay(i)}>{labels[i]} <small>{shortDate(d.date)}</small></button>)}
        </div>
        <div className="fg-switch" role="group" aria-label="选择时段">
          {(["morning","evening"] as const).map((key, i) =>
            <button type="button" key={key} aria-pressed={phase === key} onClick={() => { onPhase(key); showSelection(); }}>
              {i === 0 ? <Sunrise/> : <Sunset/>}{moment[i]}</button>)}
        </div>
        {close && <button type="button" className="fg-close" onClick={close} aria-label="关闭对比，返回地图"><X/></button>}
      </div>
      <div className="fg-grid">
        <div className="fg-left" ref={focus}>
          <div className="fg-photo">
            <div className="fg-stamp">{source}{historical && " · 历史参考"}</div>
            <span className="fg-credit">示意图</span>
            <div aria-live="polite" aria-atomic="true">
              <div className="fg-subject" key={active.date + phase + selected?.id}>
                <div className="fg-meta">{selected?.province} {selected?.altitude != null && "· " + selected.altitude + " m"}</div>
                <h2>{selected?.name ?? (query ? (ranked.length ? "暂无可比分数" : "未找到地点") : "暂无可比分数")}</h2>
                {selected ? <div className="fg-facts">
                  <div><span>{isCloud ? "云海均分" : "火烧云指数"}</span><strong>{value?.score ?? "—"}</strong><small> / 100</small></div>
                  <div><span>{period}峰值</span><b>{value?.time || "—"}</b></div>
                  <button type="button" onClick={() => { close?.(); onMap(selected.id, index === 0 ? 1 : 2); }}
                    aria-label={"在地图查看" + selected.name}><MapPin/>地图</button>
                </div> : !query && <div className="fg-empty">
                  <span className="fg-note" role="status">{active.status}</span>
                  {other.values.size > 0
                    ? <button type="button" onClick={() => setIndex(index === 0 ? 1 : 0)}>查看{labels[1-index]} {other.values.size} 个地点</button>
                    : close && <button type="button" onClick={close}>返回地图</button>}
                </div>}
              </div>
            </div>
          </div>
          <div className="fg-stats">
            <span>{historical ? "历史评分" : "当日有效"} <b>{active.values.size}</b> / {sites.length}</span>
            <span>两日可比 <b>{commonCount}</b></span>
            {active.layers != null && <span>完整 17 层 <b>{active.layers}</b> / {sites.length}</span>}
          </div>
          {!value && selected && <p className="fg-note" role="status">{active.reason(selected.id)}</p>}
          <div className="fg-source">
          <details className="fg-detail">
            <summary>采集时间 · {collection(active)} <ChevronDown/></summary>
            <div>
              {days.map((day,i) => <p key={day.date} className="fg-time">
                {labels[i]} · {collection(day)} · {day.status}
              </p>)}
              <p>北京时间，取各日最早采集时间。{historical ? "同批预报已超过 30 分钟，仅供回看。" : "两日可比只统计两天均有有效分的地点。"}</p>
              {value?.clouds?.some(Number.isFinite) && <div className="fg-clouds" aria-label="分层云量">
              {value.clouds.map((cover,i) => <div key={i}><span>{["高云","中云","低云"][i]}</span>
                <meter min="0" max="100" value={cover ?? 0} aria-hidden="true"/>
                <b>{cover == null ? "—" : cover + "%"}</b></div>)}
            </div>}{value?.facts && <p>{value.facts}</p>}
              <p>{source} · 条件指数，非发生概率。风景图来自 Unsplash，与选中地点无关。</p></div>
          </details>
          {pinned && <button type="button" onClick={() => {select(null);search("");}}>看最高分</button>}
          </div>
        </div>
        <section className="fg-list" aria-label={title + "两日排名"}>
          <div className="fg-heading">
            <h3>{title}对比</h3>
            <label><Search/><input type="search" value={query} placeholder={isCloud ? "搜山峰或省份" : "搜地点或省份"}
              aria-label="搜索对比地点" onChange={e => search(e.target.value)}/></label>
          </div>
          {empty ? <div className="fg-summary">{days.map((day,i) => <div key={day.date}>
            <b>{labels[i]} {shortDate(day.date)}</b><span>{day.status} · {collection(day)}</span>
          </div>)}</div> : <><div className="fg-cols fg-labels">
            <span>{query ? filtered.length + " 个结果" : period + (historical ? " · 历史参考" : " · 按分数排序")}</span>
            {days.map((d, i) => <button type="button" key={d.date} aria-pressed={index === i}
              onClick={() => chooseDay(i)}>
              {labels[i]}{index === i && <ArrowUpDown/>}</button>)}
          </div>
          <div className="fg-rows" key={active.date + phase}>
            {!ranked.length && <p className="fg-note">{query ? "无匹配地点" : active.status}</p>}
            {ranked.map(site => <button className="fg-cols fg-row" type="button" key={site.id}
              aria-pressed={site.id === selected?.id} onClick={() => { select(site.id); showSelection(); }}>
              <span className="fg-site">{site.name}
                {site.province && <small>{site.province}{!historical && strongest >= 0 && strongest === score(site.id) && " · 最高"}</small>}
              </span>
              {days.map((day, i) => {
                const entry = day.values.get(site.id);
                return <span key={day.date} className="fg-number" data-active={i === index}
                  title={entry ? day.date + " " + (entry.time ?? "") : day.reason(site.id)}
                  aria-label={labels[i] + (entry ? entry.score + "分" : day.reason(site.id))}>
                  {entry?.score ?? "—"}
                  <span className="fg-track"><span style={{width: (entry?.score ?? 0) + "%"}}/></span>
                </span>;
              })}
            </button>)}
          </div></>}
        </section>
      </div>
    </div>
  </div>;
}

export function GalleryButton({ render }: {render: () => Omit<GalleryProps,"close">}) {
  const dialog = useRef<HTMLDialogElement | null>(null);
  const [open, setOpen] = useState(false);
  const show = useCallback((node: HTMLDialogElement | null) => {
    dialog.current = node;
    if (node && !node.open) node.showModal();
  }, []);
  return <>
    <button className="fg-open" type="button" aria-haspopup="dialog"
      aria-label="两日图览" title="对比明天和后天的地点评分" onClick={event => {
        // WebKit does not focus tapped buttons. Give the native dialog a return target.
        event.currentTarget.focus({ preventScroll: true });
        setOpen(true);
      }}>
      <ChartNoAxesColumn size={17}/><span>对比</span>
    </button>
    {open && createPortal(<dialog className="fg-dialog" aria-label="明后日多地点对比" ref={show} onClose={() => setOpen(false)}>
      <ForecastGallery {...render()} close={() => dialog.current?.close()}/>
    </dialog>, document.body)}
  </>;
}
