"use client";

import React, { useState, useEffect, useMemo, useDeferredValue } from "react";
import Image from "next/image";
import { 
  Maximize2, 
  Search, 
  X, 
  Camera 
} from "lucide-react";
import { getStoredGalleryPhotos } from "@/lib/galleryStore";
import { fetchPublicCatalog } from "@/lib/publicCatalog";
import { GalleryCardSkeleton } from "@/components/ui/SkeletonCard";
import { LightboxModal } from "@/components/gallery/LightboxModal";
import { GalleryPhoto } from "@/types";
import { cn } from "@/lib/utils";

export default function GalleryPage() {
  const [photos, setPhotos] = useState<GalleryPhoto[]>(() => {
    if (typeof window !== "undefined") {
      try {
        const cached = getStoredGalleryPhotos();
        if (cached && cached.length > 0) return cached;
      } catch {}
    }
    return [];
  });
  const [selectedCategory, setSelectedCategory] = useState("All");
  const [searchQuery, setSearchQuery] = useState("");
  const deferredSearch = useDeferredValue(searchQuery);
  const [activePhotoIndex, setActivePhotoIndex] = useState<number | null>(null);
  const [isLoading, setIsLoading] = useState(() => {
    if (typeof window !== "undefined") {
      try {
        return getStoredGalleryPhotos().length === 0;
      } catch {}
    }
    return true;
  });

  const categories = useMemo(() => {
    const existing = Array.from(new Set(photos.map((p) => p.category).filter(Boolean)));
    const priority = ["Events", "Clubs", "SRC", "Prarambh", "Behind the Scenes"];
    existing.sort((a, b) => {
      const idxA = priority.indexOf(a);
      const idxB = priority.indexOf(b);
      if (idxA !== -1 && idxB !== -1) return idxA - idxB;
      if (idxA !== -1) return -1;
      if (idxB !== -1) return 1;
      return a.localeCompare(b);
    });
    return ["All", ...existing];
  }, [photos]);

  useEffect(() => {
    if (selectedCategory !== "All" && !categories.includes(selectedCategory)) {
      setSelectedCategory("All");
    }
  }, [categories, selectedCategory]);

  useEffect(() => {
    let isCurrent = true;
    const cached = getStoredGalleryPhotos();
    setPhotos(cached);
    if (cached.length > 0) setIsLoading(false);

    fetchPublicCatalog("gallery")
      .then((cat) => {
        if (isCurrent && Array.isArray(cat.gallery) && cat.gallery.length > 0) {
          setPhotos(cat.gallery);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (isCurrent) setIsLoading(false);
      });

    const handleUpdate = () => {
      const stored = getStoredGalleryPhotos();
      setPhotos(stored);
      setIsLoading(false);
    };

    window.addEventListener("src_gallery_updated", handleUpdate);
    window.addEventListener("storage", handleUpdate);

    return () => {
      isCurrent = false;
      window.removeEventListener("src_gallery_updated", handleUpdate);
      window.removeEventListener("storage", handleUpdate);
    };
  }, []);

  const filteredPhotos = useMemo(() => {
    return photos.filter((p) => {
      const matchesCategory = selectedCategory === "All" || p.category === selectedCategory;
      const q = deferredSearch.trim().toLowerCase();
      const matchesSearch =
        !q ||
        p.title.toLowerCase().includes(q) ||
        (p.caption && p.caption.toLowerCase().includes(q)) ||
        (p.category && p.category.toLowerCase().includes(q)) ||
        (p.date && p.date.toLowerCase().includes(q));

      return matchesCategory && matchesSearch;
    });
  }, [photos, selectedCategory, deferredSearch]);

  const activePhoto = activePhotoIndex !== null ? filteredPhotos[activePhotoIndex] : null;

  const handlePrev = () => {
    if (activePhotoIndex !== null) {
      setActivePhotoIndex((prev) =>
        prev !== null ? (prev > 0 ? prev - 1 : filteredPhotos.length - 1) : 0
      );
    }
  };

  const handleNext = () => {
    if (activePhotoIndex !== null) {
      setActivePhotoIndex((prev) =>
        prev !== null ? (prev < filteredPhotos.length - 1 ? prev + 1 : 0) : 0
      );
    }
  };

  const getAspectClass = (ratio?: string) => {
    switch (ratio) {
      case "portrait":
        return "aspect-[3/4]";
      case "square":
        return "aspect-square";
      case "landscape":
      default:
        return "aspect-[16/10]";
    }
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A] py-8 sm:py-12 px-4 sm:px-6 lg:px-8 font-sans">
      <div className="max-w-7xl mx-auto space-y-6 sm:space-y-8">

        {/* Minimalist VSCO Filter & View Controls Toolbar */}
        <div className="p-3 sm:p-4 rounded-3xl bg-white border border-slate-200/80 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-3">
          
          {/* Horizontal Category Pills with smooth touch scroll */}
          <div className="relative flex-1 min-w-0">
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5 pr-6 sm:pr-2">
              {categories.map((cat) => {
                const isSelected = selectedCategory === cat;
                return (
                  <button
                    key={cat}
                    onClick={() => setSelectedCategory(cat)}
                    className={cn(
                      "px-3.5 py-2 sm:py-1.5 rounded-full text-xs font-semibold whitespace-nowrap transition-all cursor-pointer font-sans shrink-0 min-h-[44px] sm:min-h-[36px]",
                      isSelected
                        ? "bg-[#0F172A] text-white shadow-xs"
                        : "bg-slate-100 hover:bg-slate-200 text-slate-700"
                    )}
                  >
                    {cat}
                  </button>
                );
              })}
            </div>
            <div className="pointer-events-none absolute right-0 top-0 bottom-0 w-8 bg-gradient-to-l from-white via-white/80 to-transparent sm:hidden" />
          </div>

          {/* Right Tools: Search Input */}
          <div className="flex items-center gap-2 pt-2 md:pt-0 border-t md:border-t-0 border-slate-100 shrink-0">
            {/* Minimalist Search Box */}
            <div className="relative w-full sm:w-64">
              <Search className="absolute left-3.5 sm:left-3 top-1/2 -translate-y-1/2 w-4 h-4 sm:w-3.5 sm:h-3.5 text-slate-400" />
              <input
                type="text"
                placeholder="Search collection..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full h-11 sm:h-9 pl-9 sm:pl-8 pr-11 sm:pr-8 rounded-full bg-slate-100 hover:bg-slate-150 focus:bg-white border border-transparent focus:border-slate-300 text-base sm:text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none transition-all"
              />
              {searchQuery && (
                <button
                  onClick={() => setSearchQuery("")}
                  className="absolute right-0 top-1/2 -translate-y-1/2 min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 sm:right-2.5 flex items-center justify-center text-slate-400 hover:text-slate-600 cursor-pointer"
                  title="Clear search"
                >
                  <X className="w-4 h-4 sm:w-3 sm:h-3" />
                </button>
              )}
            </div>
          </div>

        </div>

        {/* FEED CONTENT CONTAINER */}
        {isLoading && filteredPhotos.length === 0 ? (
          <div className="columns-2 sm:columns-3 lg:columns-4 gap-3 sm:gap-5 [column-fill:_balance]">
            {[1, 2, 3, 4, 5, 6, 7, 8].map((i) => (
              <div key={i} className="break-inside-avoid mb-3 sm:mb-5">
                <GalleryCardSkeleton />
              </div>
            ))}
          </div>
        ) : filteredPhotos.length === 0 ? (
          /* VSCO Empty State */
          <div className="py-24 text-center space-y-4 max-w-md mx-auto">
            <div className="w-16 h-16 rounded-3xl bg-slate-100 border border-slate-200 flex items-center justify-center mx-auto text-slate-400">
              <Camera className="w-8 h-8" />
            </div>
            <div className="space-y-1">
              <h3 className="font-heading font-bold text-lg text-[#0F172A]">
                {photos.length === 0 ? "No photographs in visual archives" : "No photographs in this collection"}
              </h3>
              <p className="text-xs text-slate-500">
                {photos.length === 0
                  ? "New campus photographs and visual archives will appear here."
                  : "Try switching the category filter or clearing your search term."}
              </p>
            </div>
            {(selectedCategory !== "All" || searchQuery) && (
              <button
                onClick={() => {
                  setSelectedCategory("All");
                  setSearchQuery("");
                }}
                className="px-4 py-2 rounded-full bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold uppercase tracking-wider shadow-sm transition-all cursor-pointer"
              >
                Reset All Filters
              </button>
            )}
          </div>
        ) : (
          /* MASONRY GRID LAYOUT (VSCO Signature Flow: 2-col on mobile, 3-col on tablet, 4-col on desktop) */
          <div className="columns-2 sm:columns-3 lg:columns-4 gap-3 sm:gap-5 [column-fill:_balance]">
            {filteredPhotos.map((photo, index) => {
              const aspectClass = getAspectClass(photo.aspectRatio);

              return (
                <div
                  key={photo.id}
                  onClick={() => setActivePhotoIndex(index)}
                  className="break-inside-avoid mb-3 sm:mb-5 group relative rounded-2xl overflow-hidden bg-slate-100 border border-slate-200/60 shadow-2xs hover:shadow-xl transition-all duration-300 cursor-pointer flex flex-col"
                >
                  {/* Photo Frame */}
                  <div className={cn("relative w-full overflow-hidden bg-slate-200", aspectClass)}>
                    <Image
                      src={photo.imageUrl}
                      alt={photo.title}
                      fill
                      sizes="(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 25vw"
                      unoptimized={true}
                      className="object-cover transition-transform duration-700 ease-out group-hover:scale-[1.03]"
                    />

                    {/* Subtle VSCO Hover Vignette */}
                    <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/20 to-transparent opacity-0 group-hover:opacity-100 transition-opacity duration-300 pointer-events-none" />

                    {/* Top Right Expand Trigger */}
                    <div className="absolute top-2.5 right-2.5 opacity-0 group-hover:opacity-100 transition-all duration-300 transform translate-y-1 group-hover:translate-y-0 pointer-events-none">
                      <div className="p-2 rounded-full bg-black/50 text-white backdrop-blur-md border border-white/20 shadow-md">
                        <Maximize2 className="w-3.5 h-3.5" />
                      </div>
                    </div>

                    {/* Bottom Metadata Revealed on Hover */}
                    <div className="absolute bottom-0 inset-x-0 p-3 sm:p-4 space-y-1 opacity-0 group-hover:opacity-100 transition-all duration-300 transform translate-y-1 group-hover:translate-y-0 pointer-events-none">
                      <span className="text-[9px] sm:text-[10px] font-mono font-bold uppercase tracking-wider text-[#E78023] block line-clamp-1">
                        {photo.category} • {photo.date}
                      </span>
                      <h3 className="font-heading font-bold text-xs sm:text-sm text-white line-clamp-1 tracking-tight">
                        {photo.title}
                      </h3>
                      {photo.caption && (
                        <p className="text-[10px] text-slate-300 line-clamp-2 font-sans font-normal leading-snug">
                          {photo.caption}
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Clean Minimal Underline Caption for Mobile / Touch Viewers */}
                  <div className="p-2 sm:p-2.5 bg-white flex items-center justify-between gap-2 border-t border-slate-100">
                    <div className="min-w-0 flex-1">
                      <p className="text-[11px] font-semibold text-slate-900 truncate leading-tight">
                        {photo.title}
                      </p>
                      <p className="text-[9px] font-mono text-slate-400 uppercase tracking-wide truncate mt-0.5">
                        {photo.category}
                      </p>
                    </div>
                    <span className="hidden sm:inline-block text-[9px] font-mono text-slate-400 shrink-0">
                      {photo.date ? photo.date.split(" ").slice(-2).join(" ") : ""}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Lightbox Modal with Index & Darkroom Studio Controls */}
        <LightboxModal
          photo={activePhoto}
          onClose={() => setActivePhotoIndex(null)}
          onPrev={handlePrev}
          onNext={handleNext}
          currentIndex={activePhotoIndex !== null ? activePhotoIndex : undefined}
          totalCount={filteredPhotos.length}
        />

      </div>
    </div>
  );
}
