/** Languages search tells apart. Content in other languages is treated as unknown. */
export type Language = "de" | "en";

// Short, frequent function words; together they identify German and English text from a few words on.
const MARKERS: Record<Language, Set<string>> = {
  de: new Set(
    (
      "der die das und ist nicht mit für auf ein eine einen einem einer zu zum zur von wird werden sind auch sich " +
      "dem den des im bei beim vom ins am oder wenn wie was wer wo wann warum ich du wir ihr sie mein meine " +
      "unser unsere kann darf muss soll gibt habe hat haben noch nur nach über aus dass bitte tun kein keine " +
      "mehr sehr schon jetzt"
    ).split(" "),
  ),
  en: new Set(
    (
      "the and is are of to for with on that be this it as by or from you we our your what when where why how " +
      "who which can do does should must may i my not there their at were have has would get"
    ).split(" "),
  ),
};

const WORD = /[\p{L}]+/gu;

/**
 * German or English by counting function words (and umlauts as a weak German signal). Null when the text
 * is too short or too mixed to tell, e.g. a keyword query like "E122" or "MQTT".
 */
export function detectLanguage(text: string): Language | null {
  const words = (text.toLowerCase().match(WORD) ?? []).slice(0, 200);
  let de = 0;
  let en = 0;
  for (const w of words) {
    if (MARKERS.de.has(w)) de++;
    if (MARKERS.en.has(w)) en++;
    if (/[äöüß]/.test(w)) de += 0.5;
  }
  if (de + en < 1) return null;
  if (de >= 2 * en && de >= 1) return "de";
  if (en >= 2 * de && en >= 1) return "en";
  return null;
}
