import { cx } from "@octavo/ui/cx";
import {
  ArrowsInLineHorizontal,
  ArrowsOutLineHorizontal,
  Desktop,
  type Icon,
  Moon,
  Sun,
} from "@phosphor-icons/react";
import { useSuspenseQuery } from "@tanstack/react-query";
import { createElement, type KeyboardEvent, useId, useState } from "react";
import { type ReadingWidth, READING_WIDTHS, useReadingWidth } from "#/components/shell/shell-prefs.ts";
import { THEME_LABEL } from "#/components/shell/user-menu.tsx";
import { sessionQuery } from "#/lib/session.ts";
import { applyTheme, getTheme, type Theme, THEMES } from "#/lib/theme.ts";
import { SettingsPage, SettingsSection } from "./settings-page.tsx";

const THEME_ICON: Record<Theme, Icon> = { dark: Moon, light: Sun, system: Desktop };
const WIDTH: Record<ReadingWidth, { label: string; icon: Icon }> = {
  normal: { label: "Normal", icon: ArrowsInLineHorizontal },
  wide: { label: "Wide", icon: ArrowsOutLineHorizontal },
};

/** A radio group drawn as cards; arrow keys move the choice like native radios. */
function CardChoice<T extends string>({
  label,
  values,
  value,
  onChange,
  render,
}: {
  label: string;
  values: ReadonlyArray<T>;
  value: T;
  onChange: (value: T) => void;
  render: (value: T) => { title: string; icon: Icon };
}) {
  const id = useId();
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, current: T) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const next = values[(values.indexOf(current) + step + values.length) % values.length];
    if (next === undefined) return;
    onChange(next);
    const group = event.currentTarget.parentElement;
    requestAnimationFrame(() => group?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus());
  };
  return (
    <div
      role="radiogroup"
      aria-label={label}
      id={id}
      className={cx("grid gap-2", values.length === 2 ? "sm:grid-cols-2" : "sm:grid-cols-3")}
    >
      {values.map((v) => {
        const { title, icon } = render(v);
        const checked = v === value;
        return (
          <button
            key={v}
            type="button"
            role="radio"
            aria-checked={checked}
            tabIndex={checked ? 0 : -1}
            onClick={() => onChange(v)}
            onKeyDown={(event) => onKeyDown(event, v)}
            className={cx(
              "relative flex items-center gap-2.5 rounded-lg border p-3.5 text-left transition-colors duration-(--dur-fast)",
              checked ? "border-line-strong bg-hover" : "border-line hover:bg-hover",
            )}
          >
            {checked ? (
              <span aria-hidden className="absolute top-3 right-3 size-2 rounded-pill bg-mark" />
            ) : null}
            <span className="text-muted">
              {createElement(icon, { size: 20, weight: checked ? "fill" : "regular" })}
            </span>
            <span className="text-sm font-medium text-fg">{title}</span>
          </button>
        );
      })}
    </div>
  );
}

/** A sample page rendered with the live theme and reading width. */
function Preview({ width }: { width: ReadingWidth }) {
  return (
    <figure className="overflow-hidden rounded-xl border border-line bg-base p-2" aria-label="Preview">
      <div className="rounded-lg border border-line bg-panel px-5 py-6 md:px-8">
        <div
          className="mx-auto transition-[max-width] duration-(--dur) ease-(--ease-out)"
          style={{ maxWidth: width === "wide" ? "88ch" : "70ch" }}
        >
          <p className="text-xs text-subtle">Engineering</p>
          <p className="font-display mt-2 text-2xl text-fg">Release process</p>
          <p className="mt-3 text-sm leading-relaxed text-muted">
            We ship on Tuesdays. Before tagging a release, the on-call engineer checks the{" "}
            <mark className="rounded-xs bg-mark-soft px-0.5 text-fg">staging smoke tests</mark> and posts the
            changelog in the release channel. Hotfixes follow the same steps with a second reviewer.
          </p>
        </div>
      </div>
    </figure>
  );
}

export function AppearanceSettings() {
  const { data: session } = useSuspenseQuery(sessionQuery);
  const [theme, setTheme] = useState<Theme>(getTheme);
  const [width, setWidth] = useReadingWidth(session?.user.id ?? "anonymous");

  return (
    <SettingsPage title="Appearance" description="Saved in this browser.">
      <SettingsSection title="Theme">
        <CardChoice
          label="Theme"
          values={THEMES}
          value={theme}
          onChange={(next) => {
            setTheme(next);
            applyTheme(next);
          }}
          render={(t) => ({ title: THEME_LABEL[t], icon: THEME_ICON[t] })}
        />
      </SettingsSection>
      <SettingsSection title="Reading width">
        <CardChoice
          label="Reading width"
          values={READING_WIDTHS}
          value={width}
          onChange={setWidth}
          render={(w) => ({ title: WIDTH[w].label, icon: WIDTH[w].icon })}
        />
      </SettingsSection>
      <SettingsSection title="Preview">
        <Preview width={width} />
      </SettingsSection>
    </SettingsPage>
  );
}
