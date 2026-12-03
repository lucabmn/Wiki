import { createIsomorphicFn } from "@tanstack/react-start";
import { getCookie } from "@tanstack/react-start/server";

export const THEMES = ["dark", "light", "system"] as const;
export type Theme = (typeof THEMES)[number];
export const THEME_COOKIE = "octavo-theme";

const parse = (value: unknown): Theme => (THEMES.includes(value as Theme) ? (value as Theme) : "dark");

/** Server: read the cookie so SSR renders the right `data-theme` (no flash and no inline script). */
export const getTheme = createIsomorphicFn()
  .server((): Theme => parse(getCookie(THEME_COOKIE)))
  .client((): Theme => parse(document.documentElement.dataset.theme));

export function applyTheme(theme: Theme) {
  document.documentElement.dataset.theme = theme;
  document.cookie = `${THEME_COOKIE}=${theme}; path=/; max-age=31536000; samesite=lax`;
}
