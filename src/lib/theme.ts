export type ThemePreference = "auto" | "light" | "dark";

export const themeEvent = "qfl:theme-change";

// The root layout runs this function before the body is painted. Keep it
// self-contained so it can also serve as the runtime for the theme controls.
function initializeTheme(eventName: string) {
  const key = "qfl-theme";
  const root = document.documentElement;
  const system = window.matchMedia("(prefers-color-scheme: dark)");
  let choice: ThemePreference = "auto";
  let timer: number;

  function readPreference(value: unknown): ThemePreference {
    return value === "light" || value === "dark" ? value : "auto";
  }

  try { choice = readPreference(localStorage.getItem(key)); } catch {}

  function applyTheme() {
    window.clearTimeout(timer);
    const now = new Date();
    const hour = now.getHours();
    const night = hour >= 19 || hour < 7;
    root.dataset.themePreference = choice;
    root.dataset.theme = choice === "auto" ? (night || system.matches ? "dark" : "light") : choice;
    if (choice === "auto") {
      const boundary = new Date(now);
      if (hour >= 19) boundary.setDate(boundary.getDate() + 1);
      boundary.setHours(night ? 7 : 19, 0, 0, 0);
      // Recheck periodically to handle time zone changes without a reload.
      timer = window.setTimeout(applyTheme, Math.min(60_000, boundary.getTime() - now.getTime()));
    }
  }

  window.addEventListener(eventName, (event) => {
    const value = (event as CustomEvent<ThemePreference>).detail;
    if (value === undefined) return;
    choice = readPreference(value);
    try { localStorage.setItem(key, choice); } catch {}
    applyTheme();
  });

  window.addEventListener("storage", (event) => {
    if (event.key !== key && event.key !== null) return;
    choice = readPreference(event.newValue);
    applyTheme();
    window.dispatchEvent(new Event(eventName));
  });

  system.addEventListener("change", applyTheme);
  document.addEventListener("visibilitychange", applyTheme);
  window.addEventListener("pageshow", applyTheme);
  applyTheme();
}

export const themeScript = `(${initializeTheme.toString()})(${JSON.stringify(themeEvent)})`;
