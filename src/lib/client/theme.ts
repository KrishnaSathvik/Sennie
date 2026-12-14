/** The look they chose for this browser. "auto" follows the device. */
export type Theme = "auto" | "light" | "dark";

const KEY = "lilt-theme";
const THEMED = "lilt:theme";
const BAR = { light: "#fbf8f3", dark: "#000000" }; // The browser's own bar, the same as --bg.

/** Runs in the head before anything is drawn, so a page never flashes in the other theme. */
export const THEME_FIRST = `try{const t=localStorage.getItem("${KEY}");if(t==="light"||t==="dark")document.documentElement.dataset.theme=t}catch{}`;

export function currentTheme(): Theme {
  const set = document.documentElement.dataset.theme;
  return set === "light" || set === "dark" ? set : "auto";
}

function show(theme: Theme) {
  if (theme === "auto") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = theme;
  paintBar();
  window.dispatchEvent(new Event(THEMED));
}

export function paintBar() {
  const theme = currentTheme();
  for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
    meta.content = BAR[theme === "auto" ? (meta.media.includes("dark") ? "dark" : "light") : theme];
  }
}

export function chooseTheme(theme: Theme) {
  show(theme);
  try {
    if (theme === "auto") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, theme);
  } catch {
    // Storage is blocked. The choice still holds until the page is loaded again.
  }
}

/** Calls back when the colours change: chosen here, chosen in another tab, or changed by the device. */
export function onTheme(changed: () => void): () => void {
  const device = matchMedia("(prefers-color-scheme: dark)");
  const elsewhere = (event: StorageEvent) => {
    if (event.key === KEY || event.key === null) show(event.newValue === "light" || event.newValue === "dark" ? event.newValue : "auto");
  };
  window.addEventListener(THEMED, changed);
  window.addEventListener("storage", elsewhere);
  device.addEventListener("change", changed);
  return () => {
    window.removeEventListener(THEMED, changed);
    window.removeEventListener("storage", elsewhere);
    device.removeEventListener("change", changed);
  };
}
