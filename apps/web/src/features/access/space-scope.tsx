import { m } from "@octavo/i18n/messages";
import { Button } from "@octavo/ui/button";
import { Checkbox } from "@octavo/ui/checkbox";
import { Dialog } from "@octavo/ui/dialog";
import { Field } from "@octavo/ui/field";
import { Select } from "@octavo/ui/select";
import { SpaceTile } from "@octavo/ui/space-tile";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { errorMessage } from "#/lib/errors.ts";
import { orpc } from "#/lib/orpc.ts";

/** null: every shared space the person can read. */
export type SpaceIds = string[] | null;

function useSharedSpaces() {
  const { data } = useQuery(orpc.space.list.queryOptions());
  return (data ?? []).filter((s) => s.kind === "standard" && !s.archivedAt);
}

/** "All spaces", or the names of the chosen ones. */
export function useSpaceSummary(spaceIds: SpaceIds): string {
  const spaces = useSharedSpaces();
  if (spaceIds === null) return m.access_scope_all_spaces();
  if (spaceIds.length === 0) return m.access_scope_no_shared_spaces();
  const names = spaceIds.map((id) => spaces.find((s) => s.id === id)?.name ?? m.access_scope_hidden_space());
  return names.length > 2
    ? m.access_scope_summary_more({ names: names.slice(0, 2).join(", "), count: names.length - 2 })
    : names.join(", ");
}

/** "All my spaces" or a checklist of shared spaces. */
export function SpaceScopeField({
  value,
  onChange,
  error,
}: {
  value: SpaceIds;
  onChange: (value: SpaceIds) => void;
  error?: string | null;
}) {
  const spaces = useSharedSpaces();
  const chosen = new Set(value ?? []);
  return (
    <Field label={m.access_scope_label()} error={error}>
      <Select<"all" | "some">
        aria-label={m.access_scope_label()}
        value={value === null ? "all" : "some"}
        onValueChange={(mode) => onChange(mode === "all" ? null : [])}
        options={[
          { value: "all", label: m.access_scope_option_all() },
          { value: "some", label: m.access_scope_option_some() },
        ]}
      />
      {value === null ? null : (
        <ul className="mt-1 max-h-52 divide-y divide-line overflow-y-auto rounded-md border border-line">
          {spaces.map((s) => (
            <li key={s.id}>
              <label className="flex h-10 cursor-pointer items-center gap-3 px-3 text-sm text-fg hover:bg-hover">
                <Checkbox
                  checked={chosen.has(s.id)}
                  onCheckedChange={(on) =>
                    onChange(on ? [...chosen, s.id] : [...chosen].filter((id) => id !== s.id))
                  }
                />
                <SpaceTile color={s.color} icon={s.icon} size={18} />
                <span className="truncate">{s.name}</span>
              </label>
            </li>
          ))}
        </ul>
      )}
    </Field>
  );
}

/** Row button that changes which spaces a key or connection may use. */
export function SpaceScopeDialog({
  name,
  value,
  onSave,
}: {
  name: string;
  value: SpaceIds;
  onSave: (value: SpaceIds) => Promise<unknown>;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<SpaceIds>(value);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) {
          setDraft(value);
          setError(null);
        }
      }}
      trigger={
        <Button size="sm" aria-label={m.access_scope_dialog_title({ name })}>
          {m.access_scope_label()}
        </Button>
      }
      title={m.access_scope_dialog_title({ name })}
      footer={
        <>
          <Button variant="ghost" onClick={() => setOpen(false)}>
            {m.common_cancel()}
          </Button>
          <Button
            variant="primary"
            disabled={saving}
            onClick={async () => {
              if (draft?.length === 0) return setError(m.access_scope_error_none());
              setSaving(true);
              try {
                await onSave(draft);
                setOpen(false);
              } catch (failure) {
                setError(errorMessage(failure));
              } finally {
                setSaving(false);
              }
            }}
          >
            {m.common_save()}
          </Button>
        </>
      }
    >
      <SpaceScopeField
        value={draft}
        error={error}
        onChange={(next) => {
          setError(null);
          setDraft(next);
        }}
      />
    </Dialog>
  );
}
