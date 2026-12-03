/**
 * Progressive tabs. Server output shows every panel with its label; this turns a `[data-tabs]` container into
 * a WAI-ARIA tablist. Panels are the container's direct children matching `[data-tab]`; their label comes from
 * `data-tab` (Tab) or from the container's `data-labels` list (CodeTabs).
 */
let counter = 0;

function enhance(root: HTMLElement) {
  if (root.dataset.enhanced) return;
  root.dataset.enhanced = "true";
  const panels = [...root.children].filter((el): el is HTMLElement => el instanceof HTMLElement && el.matches("[data-tab]"));
  const labels = root.dataset.labels?.split("|") ?? [];
  if (panels.length < 2) return;

  const list = document.createElement("div");
  list.setAttribute("role", "tablist");
  list.className = "tablist";
  const id = `tabs-${++counter}`;

  const tabs = panels.map((panel, i) => {
    const tab = document.createElement("button");
    tab.type = "button";
    tab.setAttribute("role", "tab");
    tab.id = `${id}-tab-${i}`;
    tab.textContent = labels[i] || panel.dataset.tab || `Tab ${i + 1}`;
    panel.id ||= `${id}-panel-${i}`;
    panel.setAttribute("role", "tabpanel");
    panel.setAttribute("aria-labelledby", tab.id);
    tab.setAttribute("aria-controls", panel.id);
    list.append(tab);
    return tab;
  });

  const select = (index: number, focus = false) => {
    tabs.forEach((tab, i) => {
      const on = i === index;
      tab.setAttribute("aria-selected", String(on));
      tab.tabIndex = on ? 0 : -1;
      panels[i]!.hidden = !on;
    });
    if (focus) tabs[index]!.focus();
  };

  list.addEventListener("click", (e) => {
    const i = tabs.indexOf((e.target as Element).closest("button") as HTMLButtonElement);
    if (i >= 0) select(i);
  });
  list.addEventListener("keydown", (e) => {
    const current = tabs.findIndex((t) => t.getAttribute("aria-selected") === "true");
    const next = { ArrowRight: current + 1, ArrowLeft: current - 1, Home: 0, End: tabs.length - 1 }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    select((next + tabs.length) % tabs.length, true);
  });

  root.prepend(list);
  root.classList.add("is-enhanced");
  select(0);
}

document.querySelectorAll<HTMLElement>("[data-tabs]").forEach(enhance);
