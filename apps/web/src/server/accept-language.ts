import { asLocale, type Locale } from "@octavo/i18n/locale";

/** The first language of `Accept-Language` the app speaks; English for people who read neither. */
export function acceptedLocale(header: string | null): Locale | undefined {
  const wanted = (header ?? "")
    .split(",")
    .map((part) => {
      const [tag = "", ...params] = part.trim().toLowerCase().split(";");
      const q = Number(params.find((p) => p.trim().startsWith("q="))?.split("=")[1] ?? 1);
      return { language: tag.split("-")[0] ?? "", q: Number.isFinite(q) ? q : 0 };
    })
    .filter(({ language, q }) => q > 0 && /^[a-z]{2,3}$/.test(language))
    .sort((a, b) => b.q - a.q);
  if (!wanted.length) return undefined;
  return asLocale(wanted.find(({ language }) => asLocale(language))?.language) ?? "en";
}
