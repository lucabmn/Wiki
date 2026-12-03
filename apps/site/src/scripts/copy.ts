/**
 * Copy buttons: `<button command="--copy" commandfor="id">` copies the text of the element with that id.
 * Uses Invoker Commands where available, a click listener otherwise. Feedback goes to the sibling
 * `role="status"` bubble so it is both visible and announced.
 */
const timers = new WeakMap<HTMLElement, number>();
let lastMessage = "";

function report(button: HTMLElement, ok: boolean) {
  const tip = button.nextElementSibling as HTMLElement | null;
  clearTimeout(timers.get(button));
  button.removeAttribute("data-copied");
  button.removeAttribute("data-failed");
  let message = ok ? "Copied" : "Copy failed";
  if (message === lastMessage) message += " ";
  lastMessage = message;
  if (tip) tip.textContent = "";
  void button.offsetWidth;
  button.setAttribute(ok ? "data-copied" : "data-failed", "");
  requestAnimationFrame(() => {
    if (tip) tip.textContent = message;
  });
  timers.set(
    button,
    window.setTimeout(() => {
      button.removeAttribute("data-copied");
      button.removeAttribute("data-failed");
      if (tip) tip.textContent = "";
    }, 2000),
  );
}

async function copy(button: HTMLElement, target: HTMLElement) {
  // Lines marked as prompts or output are not part of what gets pasted into a shell.
  const clone = target.cloneNode(true) as HTMLElement;
  clone.querySelectorAll("[data-nocopy]").forEach((n) => n.remove());
  const text = (clone.innerText || clone.textContent || "").trim();
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    report(button, true);
  } catch {
    report(button, false);
  }
}

if ("CommandEvent" in window) {
  document.addEventListener(
    "command",
    (event) => {
      const e = event as Event & { command: string; source: HTMLElement; target: HTMLElement };
      if (e.command === "--copy") void copy(e.source, e.target);
    },
    true,
  );
} else {
  document.addEventListener("click", (event) => {
    if (event.defaultPrevented) return;
    const button = (event.target as Element).closest<HTMLElement>('button[command="--copy"]');
    if (!button) return;
    const target = document.getElementById(button.getAttribute("commandfor") ?? "");
    if (target) void copy(button, target);
  });
}
