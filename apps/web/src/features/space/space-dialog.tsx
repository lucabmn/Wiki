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
import { errorMessage } from "#/components/shell/network-status.tsx";
import { SpaceAccessDialog } from "#/features/access/space-access-dialog.tsx";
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
      toast.add({ title: space ? "Space saved" : "Space created" });
      onOpenChange(false);
      if (!space) await navigate({ to: "/spaces/$spaceSlug", params: { spaceSlug: saved.slug } });
    },
    onError: (err) => setError(errorMessage(err)),
  });

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!name.trim()) {
      setError("Give the space a name.");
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
      title={space ? "Space settings" : "Create space"}
      className="max-h-[calc(100dvh-2rem)] w-[min(38rem,calc(100vw-2rem))] overflow-y-auto"
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" form={formId} disabled={save.isPending}>
            {space ? "Save changes" : "Create space"}
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={onSubmit} className="flex flex-col gap-5" noValidate>
        <div className="flex items-start gap-4">
          <SpaceTile color={color} icon={icon} size={44} className="mt-6" />
          <div className="flex min-w-0 flex-1 flex-col gap-4">
            <Field label="Name" error={error && !name.trim() ? error : undefined}>
              <Input
                autoFocus
                required
                maxLength={80}
                value={name}
                placeholder="Engineering"
                onChange={(e) => setName(e.currentTarget.value)}
              />
            </Field>
            <Field
              label="URL"
              description={
                space
                  ? "Stays the same so links keep working."
                  : `Pages live under /spaces/${effectiveSlug || "…"}`
              }
            >
              <Input
                maxLength={80}
                value={slugEdited ? slug : effectiveSlug}
                disabled={Boolean(space)}
                placeholder="engineering"
                onChange={(e) => {
                  setSlugEdited(true);
                  setSlug(e.currentTarget.value);
                }}
                onBlur={() => setSlug(slugify(slug))}
              />
            </Field>
          </div>
        </div>

        <Field label="Description">
          <Textarea
            rows={2}
            maxLength={500}
            value={description}
            onChange={(e) => setDescription(e.currentTarget.value)}
          />
        </Field>

        <ChoiceGroup label="Icon">
          <div className="grid grid-cols-[repeat(auto-fill,minmax(2.25rem,1fr))] gap-1">
            {ICON_NAMES.map((iconName) => {
              const IconComponent = SPACE_ICONS[iconName];
              return IconComponent ? (
                <button
                  key={iconName}
                  type="button"
                  aria-label={iconName.replace(/([a-z])([A-Z])/g, "$1 $2")}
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

        <ChoiceGroup label="Colour">
          <div className="flex flex-wrap gap-2">
            {SPACE_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                aria-label={c}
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
              <span className="block text-sm font-medium text-fg">Access</span>
              <span className="block text-xs text-muted">
                {space.defaultAccess === "none"
                  ? "Only invited people"
                  : `Everyone can ${space.defaultAccess}`}
              </span>
            </span>
            <Button size="sm" onClick={() => setAccessOpen(true)}>
              Manage access
            </Button>
          </div>
        ) : (
          <ChoiceGroup label="Access">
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
                  <span className="text-sm font-medium text-fg">
                    {v === "edit" ? "Everyone can edit" : "Only invited people"}
                  </span>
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
