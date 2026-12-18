"use client";

import { ChevronDown, Monitor, Moon, Sun } from "lucide-react";
import { useSyncExternalStore } from "react";
import { themeEvent, type ThemePreference } from "@/lib/theme";

function subscribe(onChange: () => void) {
  window.addEventListener(themeEvent, onChange);
  return () => window.removeEventListener(themeEvent, onChange);
}

function getPreference(): ThemePreference {
  const value = document.documentElement.dataset.themePreference;
  return value === "light" || value === "dark" ? value : "auto";
}

export function ThemeControl() {
  const preference = useSyncExternalStore(subscribe, getPreference, () => "auto");
  const Icon = preference === "auto" ? Monitor : preference === "light" ? Sun : Moon;
  return (
    <label className="theme-control" title="Appearance">
      <Icon size={17} aria-hidden="true" />
      <ChevronDown size={12} aria-hidden="true" />
      <select
        aria-label="Appearance"
        value={preference}
        onChange={event => window.dispatchEvent(new CustomEvent(themeEvent, { detail: event.target.value }))}
      >
        <option value="auto">Automatic</option>
        <option value="light">Light</option>
        <option value="dark">Dark</option>
      </select>
    </label>
  );
}
