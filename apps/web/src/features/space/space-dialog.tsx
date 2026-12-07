import { m } from "@octavo/i18n/messages";
import type { AppOutputs } from "@octavo/api";
import { Button } from "@octavo/ui/button";
import { cx } from "@octavo/ui/cx";
import { Dialog } from "@octavo/ui/dialog";
import { Field } from "@octavo/ui/field";
import { Input } from "@octavo/ui/input";
import { SPACE_ICONS } from "@octavo/ui/space-icons";
import { type SpaceColor, SpaceTile } from "@octavo/ui/space-tile";
import { Textarea } from "@octavo/ui/textarea";
import { toast } from "@octavo/ui/toast";
import { Check, Globe, LockSimple } from "@phosphor-icons/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { createElement, type FormEvent, type KeyboardEvent, type ReactNode, useId, useState } from "react";
import { SpaceAccessDialog } from "#/features/access/space-access-dialog.tsx";
import { errorMessage } from "#/lib/errors.ts";
import { client, orpc } from "#/lib/orpc.ts";
import { SpaceDanger } from "./space-danger.tsx";

type Space = AppOutputs["space"]["get"];

export const SPACE_COLORS: ReadonlyArray<SpaceColor> = [
  "rose",
  "coral",
  "amber",
  "moss",
  "teal",
  "sky",
  "iris",
  "plum",
];

/** Mirrors the server's slugify so the URL preview matches what gets saved. */
export function slugify(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/ß/g, "ss")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80)
    .replace(/-+$/g, "");
}

function ChoiceGroup({ label, children }: { label: string; children: ReactNode }) {
  const id = useId();
  return (
    <div role="radiogroup" aria-labelledby={id} className="flex flex-col gap-2">
      <span id={id} className="text-sm font-medium text-fg">
        {label}
      </span>
      {children}
    </div>
  );
}

/** Radio semantics with roving arrow-key focus, rendered as buttons in a wrapping grid. */
function useRoving<T extends string>(values: ReadonlyArray<T>, value: T, onChange: (v: T) => void) {
  return (v: T) => ({
    role: "radio" as const,
    "aria-checked": v === value,
    tabIndex: v === value ? 0 : -1,
    onClick: () => onChange(v),
    onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => {
      const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
      if (!step) return;
      event.preventDefault();
      const next = values[(values.indexOf(v) + step + values.length) % values.length];
      if (next === undefined) return;
      onChange(next);
      const group = event.currentTarget.parentElement;
      requestAnimationFrame(() => group?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus());
    },
  });
}

const ICON_NAMES = Object.keys(SPACE_ICONS);

const COLOR_LABEL: Record<SpaceColor, () => string> = {
  rose: m.space_color_rose,
  coral: m.space_color_coral,
  amber: m.space_color_amber,
  moss: m.space_color_moss,
  teal: m.space_color_teal,
  sky: m.space_color_sky,
  iris: m.space_color_iris,
  plum: m.space_color_plum,
};

/** Accessible names for the icons in `SPACE_ICONS`, by Phosphor name. */
const ICON_LABEL: Record<string, () => string> = {
  Atom: m.space_icon_atom,
  Bank: m.space_icon_bank,
  BookOpen: m.space_icon_book_open,
  Briefcase: m.space_icon_briefcase,
  Buildings: m.space_icon_buildings,
  ChartLineUp: m.space_icon_chart_line_up,
  ChatsCircle: m.space_icon_chats_circle,
  Code: m.space_icon_code,
  Compass: m.space_icon_compass,
  Cpu: m.space_icon_cpu,
  Cube: m.space_icon_cube,
  Database: m.space_icon_database,
  Factory: m.space_icon_factory,
  FileText: m.space_icon_file_text,
  Flask: m.space_icon_flask,
  Gear: m.space_icon_gear,
  GlobeHemisphereWest: m.space_icon_globe_hemisphere_west,
  GraduationCap: m.space_icon_graduation_cap,
  Handshake: m.space_icon_handshake,
  Headset: m.space_icon_headset,
  Heart: m.space_icon_heart,
  Lifebuoy: m.space_icon_lifebuoy,
  Lightbulb: m.space_icon_lightbulb,
  Lock: m.space_icon_lock,
  Megaphone: m.space_icon_megaphone,
  Package: m.space_icon_package,
  PaintBrush: m.space_icon_paint_brush,
  Palette: m.space_icon_palette,
  Robot: m.space_icon_robot,
  Rocket: m.space_icon_rocket,
  Scales: m.space_icon_scales,
  ShieldCheck: m.space_icon_shield_check,
  ShoppingCart: m.space_icon_shopping_cart,
  Storefront: m.space_icon_storefront,
  Target: m.space_icon_target,
  Terminal: m.space_icon_terminal,
  Truck: m.space_icon_truck,
  UsersThree: m.space_icon_users_three,
  Wrench: m.space_icon_wrench,
};
/** An icon added to `SPACE_ICONS` without a message falls back to its spaced-out Phosphor name. */
const iconLabel = (iconName: string) =>
  ICON_LABEL[iconName]?.() ?? iconName.replace(/([a-z])([A-Z])/g, "$1 $2");
/** What everyone in the workspace may do in a new space. */
const STARTING_ACCESS = ["edit", "none"] as const;
type StartingAccess = (typeof STARTING_ACCESS)[number];

export function SpaceDialog({
  space,
  open,
  onOpenChange,
}: {
  /** Edit this space; create a new one when omitted. */
  space?: Space;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [name, setName] = useState(space?.name ?? "");
  const [slug, setSlug] = useState(space?.slug ?? "");
  const [slugEdited, setSlugEdited] = useState(Boolean(space));
  const [description, setDescription] = useState(space?.description ?? "");
  const [icon, setIcon] = useState(space?.icon ?? "BookOpen");
  const [color, setColor] = useState<SpaceColor>(space?.color ?? "sky");
  const [startingAccess, setStartingAccess] = useState<StartingAccess>("edit");
  const [accessOpen, setAccessOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const iconProps = useRoving(ICON_NAMES, icon, setIcon);
  const colorProps = useRoving(SPACE_COLORS, color, setColor);
  const accessProps = useRoving(STARTING_ACCESS, startingAccess, setStartingAccess);
  const effectiveSlug = slugEdited ? slugify(slug) : slugify(name);

  const save = useMutation({
    mutationFn: () => {
      const values = {
        name: name.trim(),
        description: description.trim() || null,
        icon,
        color,
      };
      return space
        ? client.space.update({ id: space.id, ...values })
        : client.space.create({
            ...values,
            defaultAccess: startingAccess,
            ...(effectiveSlug ? { slug: effectiveSlug } : {}),
          });
    },
    onSuccess: async (saved) => {
      await queryClient.invalidateQueries({ queryKey: orpc.space.key() });
      toast.add({ title: space ? m.space_toast_saved() : m.space_toast_created() });
      onOpenChange(false);
      if (!space) await navigate({ to: "/spaces/$spaceSlug", params: { spaceSlug: saved.slug } });
    },
    onError: (err) => setError(errorMessage(err)),
  });

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!name.trim()) {
      setError(m.space_error_name());
      return;
    }
    setError(null);
    save.mutate();
  }

  const formId = useId();

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={space ? m.space_settings() : m.space_create()}
      className="max-h-[calc(100dvh-2rem)] w-[min(38rem,calc(100vw-2rem))] overflow-y-auto"
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {m.common_cancel()}
          </Button>
          <Button variant="primary" type="submit" form={formId} disabled={save.isPending}>
            {space ? m.space_save_changes() : m.space_create()}
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={onSubmit} className="flex flex-col gap-5" noValidate>
        <div className="flex items-start gap-4">
          <SpaceTile color={color} icon={icon} size={44} className="mt-6" />
          <div className="flex min-w-0 flex-1 flex-col gap-4">
            <Field label={m.space_field_name()} error={error && !name.trim() ? error : undefined}>
              <Input
                autoFocus
                required
                maxLength={80}
                value={name}
                placeholder={m.space_field_name_placeholder()}
                onChange={(e) => setName(e.currentTarget.value)}
              />
            </Field>
            <Field
              label={m.space_field_url()}
              description={
                space
                  ? m.space_field_url_hint_fixed()
                  : m.space_field_url_hint_new({ slug: effectiveSlug || "…" })
              }
            >
              <Input
                maxLength={80}
                value={slugEdited ? slug : effectiveSlug}
                disabled={Boolean(space)}
                placeholder={m.space_field_url_placeholder()}
                onChange={(e) => {
                  setSlugEdited(true);
                  setSlug(e.currentTarget.value);
                }}
                onBlur={() => setSlug(slugify(slug))}
              />
            </Field>
          </div>
        </div>

        <Field label={m.space_field_description()}>
          <Textarea
            rows={2}
            maxLength={500}
            value={description}
            onChange={(e) => setDescription(e.currentTarget.value)}
          />
        </Field>

        <ChoiceGroup label={m.space_field_icon()}>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(2.25rem,1fr))] gap-1">
            {ICON_NAMES.map((iconName) => {
              const IconComponent = SPACE_ICONS[iconName];
              return IconComponent ? (
                <button
                  key={iconName}
                  type="button"
                  aria-label={iconLabel(iconName)}
                  {...iconProps(iconName)}
                  className={cx(
                    "flex size-9 items-center justify-center rounded-md text-muted hover:bg-hover hover:text-fg",
                    iconName === icon && "bg-active text-fg ring-1 ring-line-strong",
                  )}
                >
                  {createElement(IconComponent, { size: 18, weight: iconName === icon ? "fill" : "regular" })}
                </button>
              ) : null;
            })}
          </div>
        </ChoiceGroup>

        <ChoiceGroup label={m.space_field_color()}>
          <div className="flex flex-wrap gap-2">
            {SPACE_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                aria-label={COLOR_LABEL[c]()}
                {...colorProps(c)}
                className={cx(
                  "flex size-8 items-center justify-center rounded-pill ring-offset-2 ring-offset-panel",
                  c === color && "ring-2 ring-fg",
                )}
                style={{ background: `var(--space-${c})` }}
              >
                {c === color ? <Check size={14} weight="bold" className="text-panel" /> : null}
              </button>
            ))}
          </div>
        </ChoiceGroup>

        {space ? (
          <div className="flex items-center justify-between gap-4 border-t border-line pt-5">
            <span className="min-w-0">
              <span className="block text-sm font-medium text-fg">{m.space_access()}</span>
              <span className="block text-xs text-muted">
                {m.space_access_default({ level: space.defaultAccess })}
              </span>
            </span>
            <Button size="sm" onClick={() => setAccessOpen(true)}>
              {m.space_access_manage()}
            </Button>
          </div>
        ) : (
          <ChoiceGroup label={m.space_access()}>
            <div className="grid gap-2 sm:grid-cols-2">
              {STARTING_ACCESS.map((v) => (
                <button
                  key={v}
                  type="button"
                  {...accessProps(v)}
                  className={cx(
                    "flex items-center gap-3 rounded-lg border p-3 text-left transition-colors",
                    v === startingAccess ? "border-line-strong bg-hover" : "border-line hover:bg-hover",
                  )}
                >
                  <span className="text-muted">
                    {v === "edit" ? <Globe size={18} /> : <LockSimple size={18} />}
                  </span>
                  <span className="text-sm font-medium text-fg">{m.space_access_default({ level: v })}</span>
                </button>
              ))}
            </div>
          </ChoiceGroup>
        )}

        {error && name.trim() ? (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        ) : null}
      </form>

      {space ? <SpaceDanger space={space} onArchived={() => onOpenChange(false)} /> : null}
      {space && accessOpen ? <SpaceAccessDialog space={space} open onOpenChange={setAccessOpen} /> : null}
    </Dialog>
  );
}
