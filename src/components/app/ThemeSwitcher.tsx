"use client";

import { Moon, Sun } from "lucide-react";
import { useSyncExternalStore } from "react";
import { cn } from "@/lib/utils";

export type GtTheme = "rosewood" | "practice" | "night";
export type GtMode = "light" | "dark";

// Keys and values must match the inline script in src/app/layout.tsx.
const THEME_KEY = "gt-theme";
const MODE_KEY = "gt-mode";

const THEMES: { value: GtTheme; label: string }[] = [
  { value: "rosewood", label: "Rosewood" },
  { value: "practice", label: "Practice room" },
  { value: "night", label: "Night" },
];

// The <html> data attributes are the source of truth. The inline script sets
// them before paint; this store reads them and re-renders when they change.
function subscribe(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-gt", "data-mode"],
  });
  return () => observer.disconnect();
}

function readTheme(): GtTheme {
  const t = document.documentElement.getAttribute("data-gt");
  return t === "practice" || t === "night" ? t : "rosewood";
}

function readMode(): GtMode {
  return document.documentElement.getAttribute("data-mode") === "dark"
    ? "dark"
    : "light";
}

function save(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage unavailable (private mode etc.); the choice lasts for this page only.
  }
}

export function setTheme(theme: GtTheme) {
  document.documentElement.setAttribute("data-gt", theme);
  save(THEME_KEY, theme);
}

export function setMode(mode: GtMode) {
  document.documentElement.setAttribute("data-mode", mode);
  save(MODE_KEY, mode);
}

export function ThemeSwitcher({ className }: { className?: string }) {
  const theme = useSyncExternalStore(subscribe, readTheme, () => "rosewood");
  const mode = useSyncExternalStore(subscribe, readMode, () => "light");
  const isNight = theme === "night";
  const isDark = isNight || mode === "dark";

  return (
    <div className={cn("flex items-center gap-2", className)}>
      <div
        role="group"
        aria-label="Theme"
        className="bg-muted inline-flex gap-0.5 rounded-lg p-[3px]"
      >
        {THEMES.map((t) => (
          <button
            key={t.value}
            type="button"
            aria-pressed={theme === t.value}
            onClick={() => setTheme(t.value)}
            className={cn(
              "text-muted-foreground cursor-pointer rounded-[calc(var(--radius)-3px)] px-2.5 py-1 text-[13px] font-medium whitespace-nowrap transition-colors outline-none",
              "focus-visible:ring-ring/50 focus-visible:ring-3",
              "aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-[0_1px_2px_rgb(0_0_0/0.1)]",
            )}
          >
            {t.label}
          </button>
        ))}
      </div>
      <button
        type="button"
        onClick={() => setMode(mode === "dark" ? "light" : "dark")}
        disabled={isNight}
        aria-label={
          isNight
            ? "Night is always dark"
            : isDark
              ? "Switch to light mode"
              : "Switch to dark mode"
        }
        title={isNight ? "Night is always dark" : undefined}
        className={cn(
          "border-border bg-background hover:bg-muted inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-[calc(var(--radius)-2px)] border transition-colors outline-none",
          "focus-visible:ring-ring/50 focus-visible:ring-3",
          "disabled:hover:bg-background disabled:cursor-not-allowed disabled:opacity-45",
          "[&_svg]:size-4",
        )}
      >
        {isDark ? <Sun aria-hidden /> : <Moon aria-hidden />}
      </button>
    </div>
  );
}
