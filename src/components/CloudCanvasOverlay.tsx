"use client";

import { useEffect, useRef, useState } from "react";
import { useMap } from "react-leaflet";
import type { CloudDisplayMode, CloudGridData } from "@/lib/types";
import {
  bilinearInterpolate,
  getCloudCoverAtTime,
  getValuesAtTime,
  getWeatherValuesAtTime,
} from "@/lib/cloudGrid";

interface CloudCanvasOverlayProps {
  gridData: CloudGridData | null;
  timeIndex: number;
  activeForecastTime?: string | null;
  activeForecastEpoch?: number | null;
  displayMode: CloudDisplayMode;
  showPrecipitation?: boolean;
  showWind?: boolean;
}

/**
 * Render one forecast channel as a continuous, neutral raster.
 *
 * This intentionally does not look like satellite imagery: observed tiles
 * are rendered by SatelliteLayer. Forecast values are sampled on a regular
 * grid, bilinearly interpolated, and composited with source-over so individual
 * provider sample points cannot become bright halos.
 */
export default function CloudCanvasOverlay({
  gridData,
  timeIndex,
  activeForecastTime,
  activeForecastEpoch,
  displayMode,
  showPrecipitation = false,
  showWind = false,
}: CloudCanvasOverlayProps) {
  const map = useMap();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const statusFrameRef = useRef<number | null>(null);
  const renderStatusRef = useRef<"waiting" | "unavailable" | null>(null);
  const [renderStatus, setRenderStatus] = useState<"waiting" | "unavailable" | null>(null);
  const updateRenderStatus = (next: "waiting" | "unavailable" | null) => {
    if (renderStatusRef.current === next) return;
    renderStatusRef.current = next;
    if (statusFrameRef.current != null) cancelAnimationFrame(statusFrameRef.current);
    statusFrameRef.current = requestAnimationFrame(() => {
      statusFrameRef.current = null;
      setRenderStatus(next);
    });
  };
  const propsRef = useRef({ gridData, timeIndex, activeForecastTime, activeForecastEpoch, displayMode, showPrecipitation, showWind });

  useEffect(() => {
    propsRef.current = { gridData, timeIndex, activeForecastTime, activeForecastEpoch, displayMode, showPrecipitation, showWind };
  }, [activeForecastEpoch, activeForecastTime, displayMode, gridData, showPrecipitation, showWind, timeIndex]);

  const draw = () => {
    const { gridData: data, timeIndex: ti, activeForecastTime: activeTime, activeForecastEpoch: activeEpoch, displayMode: mode, showPrecipitation: rainEnabled, showWind: windEnabled } = propsRef.current;
    const canvas = canvasRef.current;
    if (!map || !data || !canvas) return;

    const size = map.getSize();
    if (size.x === 0 || size.y === 0) {
      updateRenderStatus("waiting");
      return;
    }

    // Render at half resolution and let the browser smooth the display-sized
    // canvas. This keeps map panning responsive without blocky 5px squares.
    const scale = 0.5;
    canvas.width = Math.max(1, Math.ceil(size.x * scale));
    canvas.height = Math.max(1, Math.ceil(size.y * scale));
    canvas.style.width = `${size.x}px`;
    canvas.style.height = `${size.y}px`;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingEnabled = true;
    ctx.globalCompositeOperation = "source-over";

    const samplePoints = data.samples.map((sample) => {
      const point = map.latLngToContainerPoint([sample.latitude, sample.longitude] as [number, number]);
      return { x: point.x * scale, y: point.y * scale };
    });
    const minX = Math.min(...samplePoints.map((point) => point.x));
    const maxX = Math.max(...samplePoints.map((point) => point.x));
    const minY = Math.min(...samplePoints.map((point) => point.y));
    const maxY = Math.max(...samplePoints.map((point) => point.y));
    const rows = data.rows ?? 5;
    const cols = data.cols ?? 6;
    const time = activeTime ?? ti;
    const values = mode === "total"
      ? getCloudCoverAtTime(data, time, activeEpoch)
      : getValuesAtTime(data, time, activeEpoch)[mode];

    const validSamples = values.filter((value): value is number => typeof value === "number" && Number.isFinite(value));
    if (validSamples.length < 2 || maxX <= minX || maxY <= minY) {
      updateRenderStatus("unavailable");
      return;
    }
    updateRenderStatus(null);

    const spanX = Math.max(1, maxX - minX);
    const spanY = Math.max(1, maxY - minY);
    const [red, green, blue] = mode === "high"
      ? [121, 207, 226]
      : mode === "mid"
        ? [212, 178, 115]
        : mode === "low"
          ? [169, 155, 247]
          : [190, 213, 222];
    const pixels = ctx.createImageData(canvas.width, canvas.height);
    // A preloaded grid stays at its real coordinates as the camera moves. Rows run south to north.
    const fixedGrid = data.forecasts?.[0]?.metadata?.manualNight;
    function gridRow(py: number) {
      const y = py + 0.5;
      if (!fixedGrid) return (y - minY) / spanY * (rows - 1);
      // Mercator rows are not equally spaced in pixels.
      for (let i = 1; i < rows; i++) {
        const south = samplePoints[(i - 1) * cols].y;
        const north = samplePoints[i * cols].y;
        if (y >= north && y <= south && south > north) return i - 1 + (south - y) / (south - north);
      }
      return -1;
    }
    for (let py = 0; py < canvas.height; py += 1) {
      const v = gridRow(py);
      if (fixedGrid && (v < 0 || v > rows - 1)) continue;
      for (let px = 0; px < canvas.width; px += 1) {
        const u = ((px + 0.5 - minX) / spanX) * (cols - 1);
        if (fixedGrid && (u < 0 || u > cols - 1)) continue;
        const value = bilinearInterpolate(u, v, values, rows, cols);
        if (value == null || value < 5) continue;
        const normalized = Math.max(0, Math.min(100, value)) / 100;
        const alpha = Math.min(0.68, Math.max(0.08, (normalized - 0.03) * 0.64));
        const offset = (py * canvas.width + px) * 4;
        pixels.data[offset] = red;
        pixels.data[offset + 1] = green;
        pixels.data[offset + 2] = blue;
        pixels.data[offset + 3] = Math.round(alpha * 255);
      }
    }
    ctx.putImageData(pixels, 0, 0);

    const weather = rainEnabled || windEnabled ? getWeatherValuesAtTime(data, time, activeEpoch) : null;
    if (rainEnabled && weather) {
      for (let py = 0; py < canvas.height; py += 2) {
        const v = gridRow(py);
        if (fixedGrid && (v < 0 || v > rows - 1)) continue;
        for (let px = 0; px < canvas.width; px += 2) {
          const u = ((px + 0.5 - minX) / spanX) * (cols - 1);
          if (fixedGrid && (u < 0 || u > cols - 1)) continue;
          const rain = bilinearInterpolate(u, v, weather.precipitation, rows, cols);
          if (rain == null || rain < 0.1) continue;
          const intensity = Math.max(0, Math.min(1, rain / 5));
          const color = intensity > 0.65 ? "238, 120, 101" : intensity > 0.3 ? "230, 194, 105" : "96, 196, 224";
          ctx.fillStyle = `rgba(${color}, ${(0.12 + intensity * 0.22).toFixed(3)})`;
          ctx.fillRect(px, py, 2, 2);
        }
      }
    }

    if (windEnabled && weather) {
      ctx.save();
      ctx.strokeStyle = "rgba(232, 246, 246, .72)";
      ctx.fillStyle = "rgba(232, 246, 246, .72)";
      ctx.lineWidth = 1.2;
      for (let index = 0; index < samplePoints.length; index += Math.max(1, Math.floor(samplePoints.length / 28))) {
        const point = samplePoints[index];
        const speed = weather.windSpeed[index];
        const direction = weather.windDirection[index];
        if (speed == null || direction == null || !Number.isFinite(speed) || !Number.isFinite(direction)) continue;
        const radians = ((direction + 180) * Math.PI) / 180;
        const length = Math.min(30, 8 + speed * 3) * scale;
        const dx = Math.sin(radians) * length;
        const dy = -Math.cos(radians) * length;
        ctx.beginPath();
        ctx.moveTo(point.x, point.y);
        ctx.lineTo(point.x + dx, point.y + dy);
        ctx.stroke();
        const head = 4 * scale;
        ctx.beginPath();
        ctx.moveTo(point.x + dx, point.y + dy);
        ctx.lineTo(point.x + dx - Math.sin(radians - 0.55) * head, point.y + dy + Math.cos(radians - 0.55) * head);
        ctx.lineTo(point.x + dx - Math.sin(radians + 0.55) * head, point.y + dy + Math.cos(radians + 0.55) * head);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    }
  };

  useEffect(() => {
    draw();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeForecastEpoch, activeForecastTime, displayMode, gridData, map, showPrecipitation, showWind, timeIndex]);

  useEffect(() => {
    if (!map) return;
    const schedule = () => {
      if (rafRef.current != null) return;
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = null;
        draw();
      });
    };
    map.on("move", schedule);
    map.on("zoom", schedule);
    map.on("resize", schedule);
    return () => {
      map.off("move", schedule);
      map.off("zoom", schedule);
      map.off("resize", schedule);
      if (rafRef.current != null) cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
      if (statusFrameRef.current != null) cancelAnimationFrame(statusFrameRef.current);
      statusFrameRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map]);

  if (!gridData) return null;

  return (
    <>
      <div
        className="cloud-canvas-overlay"
        data-time-iso={activeForecastTime ?? ""}
        data-cloud-mode={displayMode}
        data-precipitation={showPrecipitation ? "on" : "off"}
        data-wind={showWind ? "on" : "off"}
        aria-hidden="true"
        style={{
          position: "absolute",
          inset: 0,
          pointerEvents: "none",
          zIndex: 450,
        }}
      >
        <canvas ref={canvasRef} style={{ display: "block" }} />
      </div>
      {renderStatus ? (
        <div className="cloud-canvas-status" role="status">
          {renderStatus === "waiting"
            ? "地图尺寸尚未就绪，正在等待重绘…"
            : "当前时次没有足够的云量数值可绘制；请切换时次或重试。"}
        </div>
      ) : null}
    </>
  );
}
