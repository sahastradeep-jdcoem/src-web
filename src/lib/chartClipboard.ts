export interface ChartDataItem {
  label: string;
  count: number;
  pct: number;
  color?: string;
}

export interface ChartRenderOptions {
  title: string;
  subtitle?: string;
  kind: "pie" | "column" | "bar";
  items: ChartDataItem[];
  totalAnswered: number;
  scaleMinLabel?: string;
  scaleMaxLabel?: string;
}

export const CHART_PALETTE = [
  "#3366CC", // Blue
  "#DC3912", // Red-Orange
  "#FF9900", // Amber
  "#109618", // Green
  "#990099", // Purple
  "#0099C6", // Cyan
  "#DD4477", // Pink
  "#66AA00", // Lime
  "#B82E2E", // Crimson
  "#316395", // Steel Blue
];

export function getChartColor(index: number, customColor?: string): string {
  if (customColor) return customColor;
  return CHART_PALETTE[index % CHART_PALETTE.length];
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines = 4
): string[] {
  const words = (text || "").trim().split(/\s+/);
  if (words.length === 0 || (words.length === 1 && words[0] === "")) return [];
  const lines: string[] = [];
  let current = words[0];

  for (let i = 1; i < words.length; i++) {
    const test = `${current} ${words[i]}`;
    if (ctx.measureText(test).width <= maxWidth) {
      current = test;
    } else {
      lines.push(current);
      current = words[i];
      if (lines.length >= maxLines) break;
    }
  }
  if (lines.length < maxLines && current) {
    lines.push(current);
  }
  return lines;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

export async function renderChartToPngBlob(options: ChartRenderOptions): Promise<Blob> {
  const { title, subtitle, kind, items, totalAnswered, scaleMinLabel, scaleMaxLabel } = options;
  const scale = 2; // 2x Retina DPI for crisp pasting in Word / Docs / PPT
  const width = 900;

  // Pre-measure height dynamically
  const tempCanvas = document.createElement("canvas");
  const tempCtx = tempCanvas.getContext("2d");
  if (!tempCtx) throw new Error("Canvas 2D context unavailable");

  const padX = 40;
  const padY = 34;
  const contentWidth = width - padX * 2;

  tempCtx.font = "600 20px -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";
  const titleLines = wrapTextLines(tempCtx, title, contentWidth, 3);
  const headerHeight = titleLines.length * 28 + (subtitle ? 26 : 0) + 24;

  let bodyHeight = 280;
  if (kind === "pie") {
    const legendRows = Math.max(items.length, 1);
    bodyHeight = Math.max(250, legendRows * 26 + 24);
  } else if (kind === "column") {
    bodyHeight = scaleMinLabel || scaleMaxLabel ? 292 : 270;
  } else if (kind === "bar") {
    bodyHeight = Math.max(200, items.length * 42 + 24);
  }

  const height = padY * 2 + headerHeight + bodyHeight;

  const canvas = document.createElement("canvas");
  canvas.width = width * scale;
  canvas.height = height * scale;

  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D context unavailable");

  ctx.scale(scale, scale);

  // Clean white card background
  ctx.fillStyle = "#FFFFFF";
  ctx.fillRect(0, 0, width, height);

  // Subtle outer frame for clean document pasting
  ctx.strokeStyle = "#E2E8F0";
  ctx.lineWidth = 1;
  ctx.strokeRect(0.5, 0.5, width - 1, height - 1);

  // Draw Header: Title & Subtitle
  let curY = padY + 20;
  ctx.fillStyle = "#0F172A";
  ctx.font = "600 20px -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";

  for (const line of titleLines) {
    ctx.fillText(line, padX, curY);
    curY += 28;
  }

  if (subtitle) {
    ctx.fillStyle = "#475569";
    ctx.font = "400 13px -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";
    ctx.fillText(subtitle, padX, curY + 2);
    curY += 24;
  }

  const bodyTop = padY + headerHeight;

  if (kind === "pie") {
    const nonZeroItems = items.filter((item) => item.count > 0);
    const total = nonZeroItems.reduce((acc, i) => acc + i.count, 0) || totalAnswered || 1;
    const radius = Math.min(115, (bodyHeight - 20) / 2);
    const centerX = padX + 185;
    const centerY = bodyTop + Math.max(radius + 10, bodyHeight / 2);

    if (nonZeroItems.length === 1) {
      const item = nonZeroItems[0];
      const idx = items.indexOf(item);
      ctx.beginPath();
      ctx.arc(centerX, centerY, radius, 0, Math.PI * 2);
      ctx.fillStyle = getChartColor(idx >= 0 ? idx : 0, item.color);
      ctx.fill();

      ctx.fillStyle = "#FFFFFF";
      ctx.font = "600 13px -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("100%", centerX, centerY);
    } else {
      let startAngle = -Math.PI / 2;
      items.forEach((item, idx) => {
        if (item.count <= 0) return;
        const sliceAngle = (item.count / total) * Math.PI * 2;
        const endAngle = startAngle + sliceAngle;

        ctx.beginPath();
        ctx.moveTo(centerX, centerY);
        ctx.arc(centerX, centerY, radius, startAngle, endAngle);
        ctx.closePath();
        ctx.fillStyle = getChartColor(idx, item.color);
        ctx.fill();

        // Crisp white slice separator
        ctx.strokeStyle = "#FFFFFF";
        ctx.lineWidth = 2;
        ctx.stroke();

        // Slice percentage label if slice >= ~18 degrees
        if (sliceAngle >= 0.32) {
          const midAngle = startAngle + sliceAngle / 2;
          const labelR = radius * 0.62;
          const lx = centerX + Math.cos(midAngle) * labelR;
          const ly = centerY + Math.sin(midAngle) * labelR;
          const pctStr = `${((item.count / total) * 100).toFixed(1).replace(/\.0$/, "")}%`;
          ctx.fillStyle = "#FFFFFF";
          ctx.font = "600 12px -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(pctStr, lx, ly);
        }

        startAngle = endAngle;
      });
    }

    // Legend on the right
    const legendX = padX + 355;
    const legendMaxWidth = width - legendX - padX;
    let legendY = bodyTop + 18;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";

    items.forEach((item, idx) => {
      const color = getChartColor(idx, item.color);
      ctx.beginPath();
      ctx.arc(legendX + 6, legendY, 5.5, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();

      ctx.fillStyle = "#1E293B";
      ctx.font = "500 13px -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";
      const labelText = `${item.label} (${item.count})`;
      const wrapped = wrapTextLines(ctx, labelText, legendMaxWidth - 20, 1);
      ctx.fillText(wrapped[0] || labelText, legendX + 20, legendY);
      legendY += 25;
    });
  } else if (kind === "column") {
    const chartLeft = padX + 44;
    const chartRight = width - padX - 16;
    const chartTop = bodyTop + 26;
    const hasEndpointLabels = Boolean(scaleMinLabel || scaleMaxLabel);
    const chartBottom = bodyTop + bodyHeight - (hasEndpointLabels ? 58 : 36);
    const chartW = chartRight - chartLeft;
    const chartH = chartBottom - chartTop;

    const maxCount = Math.max(...items.map((i) => i.count), 1);
    const yMax = Math.max(4, Math.ceil(maxCount * 1.15));
    const gridSteps = 4;

    // Horizontal gridlines + Y-axis labels
    ctx.font = "500 12px -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    for (let s = 0; s <= gridSteps; s++) {
      const val = Math.round((yMax / gridSteps) * s);
      const gy = chartBottom - (s / gridSteps) * chartH;

      ctx.beginPath();
      ctx.moveTo(chartLeft, gy);
      ctx.lineTo(chartRight, gy);
      ctx.strokeStyle = s === 0 ? "#475569" : "#E2E8F0";
      ctx.lineWidth = s === 0 ? 1.5 : 1;
      ctx.stroke();

      ctx.fillStyle = "#64748B";
      ctx.fillText(String(val), chartLeft - 10, gy);
    }

    // Bars
    const slotW = chartW / Math.max(items.length, 1);
    const barW = Math.min(72, slotW * 0.56);

    items.forEach((item, idx) => {
      const barH = yMax > 0 ? (item.count / yMax) * chartH : 0;
      const bx = chartLeft + slotW * idx + (slotW - barW) / 2;
      const by = chartBottom - barH;

      if (barH > 0) {
        ctx.fillStyle = "#94A3B8";
        drawRoundedRect(ctx, bx, by, barW, barH, 4);
        ctx.fill();
      }

      // Value label: count (pct%)
      const pctStr = totalAnswered > 0 ? ((item.count / totalAnswered) * 100).toFixed(1).replace(/\.0$/, "") : "0";
      const valLabel = `${item.count} (${pctStr}%)`;
      ctx.fillStyle = "#0F172A";
      ctx.font = "600 11px -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "bottom";

      const labelY = barH > 24 ? by + 18 : by - 6;
      ctx.fillText(valLabel, bx + barW / 2, labelY);

      // X-axis label
      ctx.fillStyle = "#334155";
      ctx.font = "600 12px -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";
      ctx.textBaseline = "top";
      ctx.fillText(item.label, bx + barW / 2, chartBottom + 10);

      // Optional endpoint labels below first & last scale numbers
      if (idx === 0 && scaleMinLabel) {
        ctx.fillStyle = "#64748B";
        ctx.font = "500 11px -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";
        ctx.fillText(scaleMinLabel, bx + barW / 2, chartBottom + 29);
      } else if (idx === items.length - 1 && scaleMaxLabel) {
        ctx.fillStyle = "#64748B";
        ctx.font = "500 11px -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";
        ctx.fillText(scaleMaxLabel, bx + barW / 2, chartBottom + 29);
      }
    });
  } else if (kind === "bar") {
    const labelColW = 240;
    const barStartX = padX + labelColW + 16;
    const barMaxW = width - barStartX - padX - 90;
    let rowY = bodyTop + 16;

    items.forEach((item, idx) => {
      ctx.fillStyle = "#1E293B";
      ctx.font = "500 13px -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      const wrapped = wrapTextLines(ctx, item.label, labelColW, 1);
      ctx.fillText(wrapped[0] || item.label, padX, rowY + 12);

      // Track
      ctx.fillStyle = "#F1F5F9";
      drawRoundedRect(ctx, barStartX, rowY + 4, barMaxW, 16, 6);
      ctx.fill();

      // Fill
      const fillW = Math.max(0, (item.pct / 100) * barMaxW);
      if (fillW > 0) {
        ctx.fillStyle = getChartColor(idx, item.color);
        drawRoundedRect(ctx, barStartX, rowY + 4, fillW, 16, 6);
        ctx.fill();
      }

      // Count & pct
      ctx.fillStyle = "#475569";
      ctx.font = "600 12px -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";
      ctx.fillText(`${item.count} (${item.pct}%)`, barStartX + barMaxW + 12, rowY + 12);

      rowY += 40;
    });
  }

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("Failed to encode PNG chart"));
    }, "image/png");
  });
}

export async function copyChartToClipboard(
  options: ChartRenderOptions
): Promise<"copied" | "downloaded" | "failed"> {
  try {
    if (
      typeof navigator !== "undefined" &&
      navigator.clipboard &&
      typeof navigator.clipboard.write === "function" &&
      typeof ClipboardItem !== "undefined"
    ) {
      try {
        // Passing Promise<Blob> directly preserves user-gesture activation in Safari & Chrome
        const clipboardItem = new ClipboardItem({
          "image/png": renderChartToPngBlob(options),
        });
        await navigator.clipboard.write([clipboardItem]);
        return "copied";
      } catch {
        // Retry with awaited Blob for browsers that require a resolved Blob
        const blob = await renderChartToPngBlob(options);
        const clipboardItem = new ClipboardItem({ "image/png": blob });
        await navigator.clipboard.write([clipboardItem]);
        return "copied";
      }
    }

    // Fallback: download PNG file if Clipboard API image write is unavailable
    const blob = await renderChartToPngBlob(options);
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${options.title.slice(0, 40).replace(/[^a-z0-9]+/gi, "_") || "chart"}.png`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    return "downloaded";
  } catch (err) {
    console.error("Failed to copy chart:", err);
    return "failed";
  }
}
