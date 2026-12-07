"use client";

import React, { useState, useEffect, useRef } from "react";
import { Calendar } from "lucide-react";
import { cn } from "@/lib/utils";

interface FormattedDateInputProps {
  value: string; // ISO YYYY-MM-DD
  onChange: (isoDate: string) => void;
  min?: string;
  required?: boolean;
  className?: string;
  placeholder?: string;
}

function isoToDisplay(iso?: string): string {
  if (!iso || typeof iso !== "string") return "";
  const match = iso.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return "";
  return `${match[3]}/${match[2]}/${match[1]}`;
}

function displayToIso(display: string): string | null {
  const trimmed = display.trim();
  if (!trimmed) return "";
  const match = trimmed.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (!match) return null;
  const day = parseInt(match[1], 10);
  const month = parseInt(match[2], 10);
  const year = parseInt(match[3], 10);
  if (month < 1 || month > 12 || day < 1 || day > 31 || year < 1900 || year > 2100) {
    return null;
  }
  const d = new Date(year, month - 1, day);
  if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day) {
    return null;
  }
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/**
 * Locale-independent DD/MM/YYYY date input with native calendar picker overlay.
 * Always displays DD/MM/YYYY (e.g. 07/12/2026) regardless of Safari/macOS/browser locale.
 */
export function FormattedDateInput({
  value,
  onChange,
  min,
  required,
  className,
  placeholder = "dd/mm/yyyy",
}: FormattedDateInputProps) {
  const [text, setText] = useState(() => isoToDisplay(value));
  const nativePickerRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setText(isoToDisplay(value));
  }, [value]);

  const handleTextChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    setText(val);
    const parsed = displayToIso(val);
    if (parsed !== null) {
      onChange(parsed);
    }
  };

  const handleBlur = () => {
    const parsed = displayToIso(text);
    if (parsed !== null) {
      if (parsed !== value) onChange(parsed);
      setText(isoToDisplay(parsed));
    } else {
      // Revert invalid partial input back to current valid value
      setText(isoToDisplay(value));
    }
  };

  return (
    <div className="relative w-full">
      <input
        type="text"
        inputMode="numeric"
        required={required}
        value={text}
        onChange={handleTextChange}
        onBlur={handleBlur}
        placeholder={placeholder}
        maxLength={10}
        className={cn(
          "w-full pr-10 px-4 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-slate-900 text-sm font-semibold focus:outline-none focus:border-[#17458F]",
          className
        )}
      />
      <div
        className="absolute right-0 top-0 bottom-0 w-10 flex items-center justify-center text-slate-500 hover:text-[#17458F] transition-colors"
        title="Open calendar picker"
      >
        <Calendar className="w-4 h-4 pointer-events-none" />
        <input
          ref={nativePickerRef}
          type="date"
          tabIndex={-1}
          aria-label="Pick date from calendar"
          min={min}
          value={value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : ""}
          onChange={(e) => {
            onChange(e.target.value);
          }}
          onClick={(e) => {
            try {
              (e.currentTarget as any).showPicker?.();
            } catch {}
          }}
          className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
        />
      </div>
    </div>
  );
}
