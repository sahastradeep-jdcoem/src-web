"use client";

import React, { useRef, useState } from "react";
import { ImagePlus, Loader2, X } from "lucide-react";
import { compressImage } from "@/lib/imageCompression";
import { uploadImageToStorage, deleteImageFromStorage } from "@/lib/firebase/storage";
import { toast } from "@/lib/toastStore";

interface TicketAttachmentUploaderProps {
  attachments: string[];
  onChange: (urls: string[]) => void;
  maxFiles?: number;
  disabled?: boolean;
}

export function TicketAttachmentUploader({
  attachments,
  onChange,
  maxFiles = 2,
  disabled = false,
}: TicketAttachmentUploaderProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [isUploading, setIsUploading] = useState(false);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = "";
    if (files.length === 0) return;

    const remaining = maxFiles - attachments.length;
    if (remaining <= 0) {
      toast.warning(`Maximum ${maxFiles} screenshots allowed.`);
      return;
    }

    const targets = files.slice(0, remaining);
    setIsUploading(true);
    try {
      const uploadedUrls: string[] = [];
      for (const file of targets) {
        if (!file.type.startsWith("image/")) {
          toast.error("Only image files (PNG, JPG, WebP) are supported.");
          continue;
        }
        const compressed = await compressImage(file, {
          maxWidth: 1200,
          maxHeight: 1200,
          quality: 0.78,
        });
        const cloudUrl = await uploadImageToStorage(
          compressed.dataUrl,
          "uploads/support_tickets"
        );
        if (cloudUrl.startsWith("http")) {
          uploadedUrls.push(cloudUrl);
        } else {
          toast.error("Cloud upload failed. Please try again.");
        }
      }
      if (uploadedUrls.length > 0) {
        onChange([...attachments, ...uploadedUrls]);
      }
    } catch (err) {
      console.warn("Attachment upload failed:", err);
      toast.error("Could not upload screenshot.");
    } finally {
      setIsUploading(false);
    }
  };

  const handleRemove = (urlToRemove: string) => {
    onChange(attachments.filter((u) => u !== urlToRemove));
    deleteImageFromStorage(urlToRemove).catch(() => {});
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        {attachments.map((url, idx) => (
          <div
            key={url}
            className="relative group h-16 w-16 rounded-xl overflow-hidden border border-slate-200 bg-slate-100 shrink-0"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={url}
              alt={`Attachment ${idx + 1}`}
              className="h-full w-full object-cover"
            />
            {!disabled && (
              <button
                type="button"
                onClick={() => handleRemove(url)}
                aria-label="Remove attachment"
                className="absolute top-1 right-1 h-5 w-5 rounded-full bg-slate-900/75 text-white flex items-center justify-center hover:bg-rose-600 transition-colors cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
        ))}

        {attachments.length < maxFiles && !disabled && (
          <>
            <input
              ref={inputRef}
              type="file"
              accept="image/*"
              multiple={maxFiles - attachments.length > 1}
              onChange={handleFileChange}
              className="hidden"
            />
            <button
              type="button"
              disabled={isUploading}
              onClick={() => inputRef.current?.click()}
              className="min-h-[44px] px-3.5 py-2 rounded-xl border border-dashed border-slate-300 hover:border-[#17458F] bg-slate-50 hover:bg-blue-50/40 text-slate-600 hover:text-[#17458F] text-xs font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer disabled:opacity-60"
            >
              {isUploading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Compressing &amp; Uploading...</span>
                </>
              ) : (
                <>
                  <ImagePlus className="w-4 h-4" />
                  <span>Attach Screenshot ({attachments.length}/{maxFiles})</span>
                </>
              )}
            </button>
          </>
        )}
      </div>
      <p className="text-[11px] text-slate-400">
        Optional: Up to {maxFiles} screenshots (auto-compressed to WebP).
      </p>
    </div>
  );
}
