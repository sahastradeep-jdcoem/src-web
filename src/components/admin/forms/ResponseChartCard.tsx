"use client";

import React, { useState } from "react";
import { Copy, Check, Loader2 } from "lucide-react";
import {
  ChartDataItem,
  copyChartToClipboard,
  getChartColor,
} from "@/lib/chartClipboard";
import { cn } from "@/lib/utils";

export interface ResponseChartCardProps {
  title: string;
  subtitle?: string;
  description?: string;
  badges?: React.ReactNode;
  answeredLabel?: string;
  kind: "pie" | "column" | "bar";
  items: ChartDataItem[];
  totalAnswered: number;
  scaleMinLabel?: string;
  scaleMaxLabel?: string;
  emptyText?: string;
  onCopied?: (result: "copied" | "downloaded" | "failed") => void;
  className?: string;
}

export function ResponseChartCard({
  title,
  subtitle,
  description,
  badges,
  answeredLabel,
  kind,
  items,
  totalAnswered,
  scaleMinLabel,
  scaleMaxLabel,
  emptyText = "No responses recorded yet.",
  onCopied,
  className,
}: ResponseChartCardProps) {
  const [copyState, setCopyState] = useState<"idle" | "copying" | "copied">("idle");
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const hasData = items.some((i) => i.count > 0);

  const handleCopy = async () => {
    if (!hasData || copyState === "copying") return;
    setCopyState("copying");
    const result = await copyChartToClipboard({
      title,
      subtitle: subtitle || `${totalAnswered} ${totalAnswered === 1 ? "response" : "responses"}`,
      kind,
      items,
      totalAnswered,
      scaleMinLabel,
      scaleMaxLabel,
    });
    if (result === "copied" || result === "downloaded") {
      setCopyState("copied");
      setTimeout(() => setCopyState("idle"), 2000);
    } else {
      setCopyState("idle");
    }
    onCopied?.(result);
  };

  // Compute SVG Pie slices
  const renderPieChart = () => {
    const nonZero = items.filter((i) => i.count > 0);
    const total = nonZero.reduce((sum, i) => sum + i.count, 0) || totalAnswered || 1;
    const cx = 100;
    const cy = 100;
    const r = 86;

    let currentAngle = -Math.PI / 2;
    const slices = items.map((item, idx) => {
      if (item.count <= 0) return null;
      const angle = (item.count / total) * Math.PI * 2;
      const start = currentAngle;
      const end = currentAngle + angle;
      currentAngle = end;

      const mid = start + angle / 2;
      const labelR = r * 0.62;
      const lx = cx + Math.cos(mid) * labelR;
      const ly = cy + Math.sin(mid) * labelR;
      const pctText = `${((item.count / total) * 100).toFixed(1).replace(/\.0$/, "")}%`;
      const color = getChartColor(idx, item.color);

      if (nonZero.length === 1) {
        return (
          <g key={item.label}>
            <circle
              cx={cx}
              cy={cy}
              r={r}
              fill={color}
              onMouseEnter={() => setHoveredIdx(idx)}
              onMouseLeave={() => setHoveredIdx(null)}
              className="transition-opacity cursor-pointer"
            />
            <text
              x={cx}
              y={cy}
              textAnchor="middle"
              dominantBaseline="central"
              fill="#FFFFFF"
              fontSize="12"
              fontWeight="700"
              className="pointer-events-none select-none"
            >
              100%
            </text>
          </g>
        );
      }

      const x1 = cx + r * Math.cos(start);
      const y1 = cy + r * Math.sin(start);
      const x2 = cx + r * Math.cos(end);
      const y2 = cy + r * Math.sin(end);
      const largeArc = angle > Math.PI ? 1 : 0;
      const d = `M ${cx} ${cy} L ${x1} ${y1} A ${r} ${r} 0 ${largeArc} 1 ${x2} ${y2} Z`;

      return (
        <g
          key={item.label}
          onMouseEnter={() => setHoveredIdx(idx)}
          onMouseLeave={() => setHoveredIdx(null)}
          className="cursor-pointer transition-transform duration-150"
          style={{
            transform: hoveredIdx === idx ? "scale(1.03)" : "scale(1)",
            transformOrigin: `${cx}px ${cy}px`,
          }}
        >
          <path d={d} fill={color} stroke="#FFFFFF" strokeWidth="2" />
          {angle >= 0.32 && (
            <text
              x={lx}
              y={ly}
              textAnchor="middle"
              dominantBaseline="central"
              fill="#FFFFFF"
              fontSize="11"
              fontWeight="700"
              className="pointer-events-none select-none"
            >
              {pctText}
            </text>
          )}
        </g>
      );
    });

    const hoveredItem = hoveredIdx !== null ? items[hoveredIdx] : null;

    return (
      <div className="flex flex-col sm:flex-row items-center gap-5 sm:gap-7 pt-1">
        <div className="relative w-44 h-44 sm:w-48 sm:h-48 shrink-0">
          <svg viewBox="0 0 200 200" className="w-full h-full overflow-visible">
            {slices}
          </svg>
          {hoveredItem && (
            <div className="absolute left-1/2 -bottom-2 -translate-x-1/2 px-2.5 py-1 rounded-lg bg-slate-900 text-white text-[10px] font-bold whitespace-nowrap shadow-md pointer-events-none z-10">
              {hoveredItem.label}: {hoveredItem.count} ({hoveredItem.pct}%)
            </div>
          )}
        </div>

        {/* Color-coded Legend */}
        <div className="w-full flex-1 space-y-1.5 max-h-52 overflow-y-auto pr-1">
          {items.map((item, idx) => {
            const color = getChartColor(idx, item.color);
            const isHovered = hoveredIdx === idx;
            return (
              <div
                key={item.label}
                onMouseEnter={() => setHoveredIdx(idx)}
                onMouseLeave={() => setHoveredIdx(null)}
                className={cn(
                  "flex items-center justify-between gap-2 px-2 py-1 rounded-lg text-xs transition-colors cursor-default",
                  isHovered ? "bg-slate-100" : "hover:bg-slate-50"
                )}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: color }}
                  />
                  <span className="font-semibold text-slate-800 truncate">{item.label}</span>
                </div>
                <span className="text-[11px] font-mono font-bold text-slate-500 shrink-0">
                  {item.count} ({item.pct}%)
                </span>
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  // Vertical Column Chart (Linear Scale)
  const renderColumnChart = () => {
    const maxCount = Math.max(...items.map((i) => i.count), 1);
    const yMax = Math.max(4, Math.ceil(maxCount * 1.15));

    return (
      <div className="pt-2 space-y-2">
        <div className="relative h-48 flex items-end gap-2 sm:gap-3 pt-7 pb-1 px-2 border-b-2 border-slate-300">
          {/* Subtle horizontal gridlines */}
          {[0.25, 0.5, 0.75, 1].map((ratio) => (
            <div
              key={ratio}
              className="absolute left-0 right-0 border-t border-slate-100 pointer-events-none"
              style={{ bottom: `${ratio * 100}%` }}
            />
          ))}

          {items.map((item) => {
            const heightPct = yMax > 0 ? (item.count / yMax) * 100 : 0;
            const pctStr =
              totalAnswered > 0
                ? ((item.count / totalAnswered) * 100).toFixed(1).replace(/\.0$/, "")
                : "0";
            return (
              <div
                key={item.label}
                className="relative flex-1 h-full flex flex-col justify-end items-center group z-10"
              >
                <span className="text-[10px] sm:text-[11px] font-bold text-slate-700 mb-1 whitespace-nowrap">
                  {item.count} ({pctStr}%)
                </span>
                <div
                  className="w-full max-w-[54px] rounded-t-md bg-slate-400 group-hover:bg-[#17458F] transition-all duration-300"
                  style={{ height: `${Math.max(item.count > 0 ? 6 : 0, heightPct)}%` }}
                />
              </div>
            );
          })}
        </div>

        {/* X-Axis Scale Labels */}
        <div className="flex items-start gap-2 sm:gap-3 px-2">
          {items.map((item, idx) => (
            <div
              key={item.label}
              className="flex-1 text-center space-y-0.5"
            >
              <div className="text-xs font-bold text-slate-700">{item.label}</div>
              {idx === 0 && scaleMinLabel && (
                <div className="text-[11px] font-medium text-slate-500 leading-tight break-words">
                  {scaleMinLabel}
                </div>
              )}
              {idx === items.length - 1 && scaleMaxLabel && (
                <div className="text-[11px] font-medium text-slate-500 leading-tight break-words">
                  {scaleMaxLabel}
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    );
  };

  // Horizontal Bar Chart (Checkboxes)
  const renderBarChart = () => {
    return (
      <div className="space-y-2.5 pt-1">
        {items.map((item, idx) => (
          <div key={item.label} className="space-y-1">
            <div className="flex items-center justify-between text-xs font-semibold gap-2">
              <span className="text-slate-800 truncate">{item.label}</span>
              <span className="text-slate-500 font-mono shrink-0">
                {item.count} ({item.pct}%)
              </span>
            </div>
            <div className="w-full bg-slate-100 rounded-full h-2.5 overflow-hidden">
              <div
                className="h-full rounded-full transition-all duration-500"
                style={{
                  width: `${item.pct}%`,
                  backgroundColor: getChartColor(idx, item.color),
                }}
              />
            </div>
          </div>
        ))}
      </div>
    );
  };

  return (
    <div
      className={cn(
        "p-5 sm:p-6 rounded-3xl bg-white border border-slate-200 shadow-xs space-y-4",
        className
      )}
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3">
        <div className="space-y-1 min-w-0">
          {badges && <div className="flex items-center gap-2 flex-wrap">{badges}</div>}
          <h4 className="font-heading font-extrabold text-sm sm:text-base text-slate-900 leading-snug">
            {title}
          </h4>
          {description && <p className="text-[11px] text-slate-500">{description}</p>}
          {subtitle && !description && (
            <p className="text-[11px] text-slate-500 font-medium">{subtitle}</p>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {answeredLabel && (
            <span className="hidden sm:inline-flex text-[11px] font-mono font-bold text-slate-600 bg-slate-100 px-2.5 py-1 rounded-full">
              {answeredLabel}
            </span>
          )}
          <button
            type="button"
            onClick={handleCopy}
            disabled={!hasData || copyState === "copying"}
            className={cn(
              "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed",
              copyState === "copied"
                ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                : "text-[#17458F] hover:bg-blue-50 border border-transparent hover:border-blue-100"
            )}
            title="Copy chart image to clipboard (pasteable in Word, Docs, PowerPoint)"
          >
            {copyState === "copying" ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : copyState === "copied" ? (
              <Check className="w-3.5 h-3.5 stroke-[2.5]" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
            <span>{copyState === "copied" ? "Copied!" : "Copy chart"}</span>
          </button>
        </div>
      </div>

      {/* Chart Body */}
      {!hasData ? (
        <p className="text-xs text-slate-400 italic py-4 text-center">{emptyText}</p>
      ) : kind === "pie" ? (
        renderPieChart()
      ) : kind === "column" ? (
        renderColumnChart()
      ) : (
        renderBarChart()
      )}
    </div>
  );
}
