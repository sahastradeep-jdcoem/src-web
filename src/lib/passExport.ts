/**
 * Client-Side Delegate Pass Image Downloader (Zero Server Cost)
 * Captures the HTML delegate pass element using native browser SVG foreignObject
 * rasterization (modern-screenshot) with html2canvas fallback, and saves it
 * directly to the student's phone/laptop.
 */

export interface ExportPassResult {
  success: boolean;
  imageUrl?: string;
  blob?: Blob;
  isMobile?: boolean;
}

function applyDesktopPassLayout(clonedEl: HTMLElement) {
  clonedEl.style.transform = "none";
  clonedEl.style.boxShadow = "none";
  clonedEl.style.width = "720px";
  clonedEl.style.minWidth = "720px";
  clonedEl.style.maxWidth = "720px";
  clonedEl.style.height = "auto";
  clonedEl.style.margin = "0 auto";

  // Enforce desktop landscape layout on the exported card regardless of device screen width
  const bodyEl = clonedEl.querySelector<HTMLElement>("[data-pass-body]");
  if (bodyEl) {
    bodyEl.style.display = "flex";
    bodyEl.style.flexDirection = "row";
    bodyEl.style.alignItems = "flex-start";
    bodyEl.style.justifyContent = "space-between";
    bodyEl.style.gap = "24px";
    bodyEl.style.padding = "24px 28px";
  }

  const qrBlockEl = clonedEl.querySelector<HTMLElement>("[data-pass-qr-block]");
  if (qrBlockEl) {
    qrBlockEl.style.width = "176px";
    qrBlockEl.style.minWidth = "176px";
    qrBlockEl.style.maxWidth = "176px";

    const qrCaptionEl = qrBlockEl.querySelector<HTMLElement>("p");
    if (qrCaptionEl) {
      qrCaptionEl.style.whiteSpace = "nowrap";
    }
  }

  const footerEl = clonedEl.querySelector<HTMLElement>("[data-pass-footer]");
  if (footerEl) {
    footerEl.style.display = "flex";
    footerEl.style.flexDirection = "row";
    footerEl.style.justifyContent = "space-between";
    footerEl.style.textAlign = "left";
    footerEl.style.padding = "14px 28px";
    footerEl.querySelectorAll<HTMLElement>("p").forEach((p) => {
      p.style.whiteSpace = "nowrap";
    });
  }

  const eventLabelEl = clonedEl.querySelector<HTMLElement>("[data-pass-event-label]");
  if (eventLabelEl) {
    eventLabelEl.style.whiteSpace = "nowrap";
  }

  const headerEl = clonedEl.querySelector<HTMLElement>("[data-pass-header]");
  if (headerEl) {
    headerEl.style.padding = "18px 28px";
  }

  const passIdBlockEl = clonedEl.querySelector<HTMLElement>("[data-pass-id-block]");
  if (passIdBlockEl) {
    passIdBlockEl.style.whiteSpace = "nowrap";
    passIdBlockEl.querySelectorAll<HTMLElement>("p, span").forEach((el) => {
      el.style.whiteSpace = "nowrap";
    });
  }

  // Ensure all text elements have visible overflow to avoid clipping
  const allText = clonedEl.querySelectorAll<HTMLElement>("p, span, h1, h2, h3, h4, h5, h6, strong");
  allText.forEach((node) => {
    node.style.overflow = "visible";
  });

  // Ensure logo img tags are rendered with explicit dimensions and no distortion
  const images = clonedEl.querySelectorAll("img");
  images.forEach((img) => {
    img.style.objectFit = "contain";
    img.style.display = "block";
    if (img.alt === "SRC Logo") {
      img.style.width = "44px";
      img.style.height = "44px";
      img.style.minWidth = "44px";
      img.style.minHeight = "44px";
    }
  });
}

async function inlineCloneAssets(sourceEl: HTMLElement, clonedEl: HTMLElement): Promise<void> {
  // cloneNode(true) leaves <canvas> elements blank; snapshot each source canvas into an <img>
  const sourceCanvases = Array.from(sourceEl.querySelectorAll("canvas"));
  const clonedCanvases = Array.from(clonedEl.querySelectorAll("canvas"));
  sourceCanvases.forEach((srcCanvas, idx) => {
    const dstCanvas = clonedCanvases[idx];
    if (!dstCanvas || !dstCanvas.parentNode) return;
    try {
      const img = document.createElement("img");
      img.src = srcCanvas.toDataURL("image/png");
      img.className = dstCanvas.className;
      const rect = srcCanvas.getBoundingClientRect();
      img.style.width = rect.width ? `${rect.width}px` : `${srcCanvas.width}px`;
      img.style.height = rect.height ? `${rect.height}px` : `${srcCanvas.height}px`;
      img.style.display = "block";
      dstCanvas.parentNode.replaceChild(img, dstCanvas);
    } catch {
      // Ignore tainted canvas; keep original node
    }
  });

  // Pre-inline same-origin / relative images as data URLs for reliable Safari foreignObject rendering
  const clonedImages = Array.from(clonedEl.querySelectorAll("img"));
  await Promise.all(
    clonedImages.map(async (img) => {
      const src = img.getAttribute("src") || "";
      if (!src || src.startsWith("data:") || src.startsWith("blob:")) return;
      try {
        const res = await fetch(src, { credentials: "same-origin" });
        if (!res.ok) return;
        const blob = await res.blob();
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onloadend = () => resolve(String(reader.result || ""));
          reader.onerror = reject;
          reader.readAsDataURL(blob);
        });
        if (dataUrl) {
          img.setAttribute("src", dataUrl);
        }
      } catch {
        // Leave original src if fetch fails
      }
    })
  );
}

async function captureWithModernScreenshot(element: HTMLElement): Promise<HTMLCanvasElement> {
  const { domToCanvas } = await import("modern-screenshot");

  const host = document.createElement("div");
  host.setAttribute("aria-hidden", "true");
  host.style.position = "fixed";
  host.style.left = "-99999px";
  host.style.top = "0";
  host.style.width = "720px";
  host.style.pointerEvents = "none";
  host.style.zIndex = "-1";

  const clone = element.cloneNode(true) as HTMLElement;
  clone.removeAttribute("id");
  applyDesktopPassLayout(clone);
  await inlineCloneAssets(element, clone);

  host.appendChild(clone);
  document.body.appendChild(host);

  try {
    // Allow two animation frames for layout and inlined images to settle
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
    );

    return await domToCanvas(clone, {
      scale: 3,
      backgroundColor: null,
      width: 720,
      height: clone.offsetHeight,
      onCloneEachNode: (clonedNode) => {
        if (clonedNode instanceof HTMLElement) {
          const tag = clonedNode.tagName;
          if (
            tag === "P" ||
            tag === "SPAN" ||
            tag === "STRONG" ||
            tag === "H1" ||
            tag === "H2" ||
            tag === "H3" ||
            tag === "H4" ||
            tag === "H5" ||
            tag === "H6" ||
            clonedNode.hasAttribute("data-pass-id-block")
          ) {
            clonedNode.style.removeProperty("width");
            clonedNode.style.removeProperty("height");
            clonedNode.style.removeProperty("inline-size");
            clonedNode.style.removeProperty("block-size");
          }
        }
      },
    });
  } finally {
    if (host.parentNode) {
      host.parentNode.removeChild(host);
    }
  }
}

async function captureWithHtml2CanvasFallback(
  element: HTMLElement,
  elementId: string
): Promise<HTMLCanvasElement> {
  const html2canvas = (await import("html2canvas")).default;
  return html2canvas(element, {
    scale: 3,
    useCORS: true,
    allowTaint: true,
    backgroundColor: null,
    logging: false,
    imageTimeout: 8000,
    removeContainer: true,
    windowWidth: 1200,
    onclone: (clonedDoc) => {
      const clonedEl = clonedDoc.getElementById(elementId);
      if (clonedEl) {
        applyDesktopPassLayout(clonedEl);
      }
    },
  });
}

export async function downloadPassAsImage(
  elementId: string,
  filename = "SRC-JDCOEM-Delegate-Pass.png"
): Promise<ExportPassResult> {
  try {
    const element = document.getElementById(elementId);
    if (!element) {
      console.error(`Element #${elementId} not found`);
      return { success: false };
    }

    // Ensure all web fonts and document fonts are fully loaded before capturing
    if (typeof document !== "undefined" && document.fonts) {
      try {
        await document.fonts.ready;
      } catch (e) {
        console.warn("Font loading wait notice", e);
      }
    }

    // Small delay to ensure any layout calculations or SVG/canvas QR codes are flushed
    await new Promise((resolve) => setTimeout(resolve, 80));

    let canvas: HTMLCanvasElement;
    try {
      canvas = await captureWithModernScreenshot(element);
    } catch (primaryError) {
      console.warn("modern-screenshot export failed, falling back to html2canvas", primaryError);
      canvas = await captureWithHtml2CanvasFallback(element, elementId);
    }

    const dataUrl = canvas.toDataURL("image/png");

    // Convert to Blob
    const blob: Blob = await new Promise((resolve) => {
      canvas.toBlob((b) => resolve(b || new Blob()), "image/png", 1.0);
    });

    const isMobile =
      typeof navigator !== "undefined" &&
      (/Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
        (typeof window !== "undefined" && window.innerWidth < 768));

    // Desktop or Android Chrome direct download
    try {
      const blobUrl = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = blobUrl;
      link.download = filename;
      link.target = "_blank";
      document.body.appendChild(link);
      link.click();
      setTimeout(() => {
        document.body.removeChild(link);
        URL.revokeObjectURL(blobUrl);
      }, 2000);
    } catch (e) {
      console.warn("Direct link download failed", e);
    }

    return {
      success: true,
      imageUrl: dataUrl,
      blob,
      isMobile,
    };
  } catch (error) {
    console.error("Pass export error:", error);
    return { success: false };
  }
}
