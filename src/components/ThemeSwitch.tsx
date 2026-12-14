"use client";

import { useEffect, useSyncExternalStore } from "react";
import { AutoIcon, MoonIcon, SunIcon } from "@/components/icons";
import { chooseTheme, currentTheme, onTheme, paintBar, type Theme } from "@/lib/client/theme";

const THEMES: { id: Theme; name: string; Icon: () => React.ReactNode }[] = [
  { id: "auto", name: "Auto", Icon: AutoIcon },
  { id: "light", name: "Light", Icon: SunIcon },
  { id: "dark", name: "Dark", Icon: MoonIcon },
];

export function ThemeSwitch() {
  const theme = useSyncExternalStore<Theme | null>(onTheme, currentTheme, () => null);
  useEffect(paintBar, []);
  return (
    <div className="seg themes" role="group" aria-label="Theme">
      {THEMES.map(({ id, name, Icon }) => (
        <button key={id} type="button" aria-pressed={theme === id} onClick={() => chooseTheme(id)}>
          <Icon /> {name}
        </button>
      ))}
    </div>
  );
}
