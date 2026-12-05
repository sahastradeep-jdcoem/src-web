"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";

/**
 * Ensures every forward route transition resets the viewport scroll position to (0, 0)
 * across desktop and mobile browsers, while preserving browser Back/Forward restoration
 * and explicit #hash anchor navigation.
 */
export default function ScrollManager() {
  const pathname = usePathname();
  const prevPathnameRef = useRef<string | null>(null);
  const isPopStateRef = useRef(false);

  useEffect(() => {
    const handlePopState = () => {
      isPopStateRef.current = true;
    };
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  useEffect(() => {
    const prev = prevPathnameRef.current;
    prevPathnameRef.current = pathname;

    // Skip initial mount and same-pathname query/state updates
    if (prev === null || prev === pathname) {
      isPopStateRef.current = false;
      return;
    }

    // Preserve natural browser scroll restoration on Back/Forward navigation
    if (isPopStateRef.current) {
      isPopStateRef.current = false;
      return;
    }

    // Respect explicit #hash fragment navigation
    if (typeof window !== "undefined" && window.location.hash) {
      const targetId = decodeURIComponent(window.location.hash.slice(1));
      const targetEl = targetId ? document.getElementById(targetId) : null;
      if (targetEl) {
        requestAnimationFrame(() => {
          targetEl.scrollIntoView({ behavior: "auto", block: "start" });
        });
      }
      return;
    }

    const resetToTop = () => {
      const htmlEl = document.documentElement;
      const prevBehavior = htmlEl.style.scrollBehavior;
      htmlEl.style.scrollBehavior = "auto";
      window.scrollTo(0, 0);
      htmlEl.scrollTop = 0;
      document.body.scrollTop = 0;
      htmlEl.style.scrollBehavior = prevBehavior;
    };

    resetToTop();
    // Second frame catches post-hydration layout shifts & mobile drawer overflow unlock
    const rafId = requestAnimationFrame(resetToTop);
    return () => cancelAnimationFrame(rafId);
  }, [pathname]);

  return null;
}
