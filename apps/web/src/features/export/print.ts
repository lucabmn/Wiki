import { useEffect } from "react";
import "./print.css";

/** Marks the element that is printed; everything else on the screen stays off the paper (print.css). */
export const PRINT_ROOT = { "data-print-root": "" };
const root = () => document.querySelector("[data-print-root]");

/** Opens collapsed sections for the printout, also when it is started from the browser's own menu. */
export function usePrintable() {
  useEffect(() => {
    let opened: HTMLDetailsElement[] = [];
    const before = () => {
      opened = [...(root()?.querySelectorAll("details:not([open])") ?? [])] as HTMLDetailsElement[];
      for (const section of opened) section.open = true;
    };
    const after = () => {
      for (const section of opened) section.open = false;
      opened = [];
    };
    window.addEventListener("beforeprint", before);
    window.addEventListener("afterprint", after);
    return () => {
      window.removeEventListener("beforeprint", before);
      window.removeEventListener("afterprint", after);
    };
  }, []);
}

const IMAGES_TIMEOUT_MS = 10_000;

const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));

/** Opens the print dialog, where every browser offers "Save as PDF", named after the page. */
export async function printPage(title: string) {
  // Two frames: the reading view may just be replacing the editor.
  await nextFrame();
  await nextFrame();
  const images = [...(root()?.querySelectorAll("img") ?? [])];
  // Pictures further down load only when scrolled to; the paper needs them all.
  for (const image of images) image.loading = "eager";
  await Promise.race([
    Promise.all(images.map((image) => image.decode().catch(() => undefined))),
    new Promise((resolve) => window.setTimeout(resolve, IMAGES_TIMEOUT_MS)),
  ]);
  const screenTitle = document.title;
  if (title) document.title = title;
  window.addEventListener("afterprint", () => (document.title = screenTitle), { once: true });
  window.print();
}
