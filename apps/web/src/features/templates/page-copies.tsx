import type { AppOutputs } from "@octavo/api";
import { m } from "@octavo/i18n/messages";
import { Button } from "@octavo/ui/button";
import { Checkbox } from "@octavo/ui/checkbox";
import { Dialog } from "@octavo/ui/dialog";
import { Field, FieldControl } from "@octavo/ui/field";
import { inputClass } from "@octavo/ui/input";
import { MenuItem } from "@octavo/ui/menu";
import { Select } from "@octavo/ui/select";
import { toast } from "@octavo/ui/toast";
import { CopySimple, Layout } from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { treeInput } from "#/components/shell/page-actions.ts";
import { subtreeIds } from "#/components/shell/page-tree.ts";
import { errorMessage } from "#/lib/errors.ts";
import { client, orpc } from "#/lib/orpc.ts";

/** Title limit of pages, minus room for the words around it. */
const copyTitle = (title: string) =>
  title ? m.templates_duplicate_title({ title: title.slice(0, 180) }).slice(0, 200) : "";

type Copied = { id: string; title: string };

/** Duplicates a page; asks about subpages only when there are some the person can read. */
export function useDuplicatePage() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [asking, setAsking] = useState<(Copied & { subpages: number }) | null>(null);
  const [withSubpages, setWithSubpages] = useState(true);
  const failed = (error: unknown) =>
    toast.add({ title: m.templates_toast_not_duplicated(), description: errorMessage(error), type: "error" });

  const duplicate = useMutation({
    mutationFn: (input: Copied & { withSubpages: boolean }) =>
      client.page.duplicate({
        id: input.id,
        title: copyTitle(input.title),
        withSubpages: input.withSubpages,
      }),
    onSuccess: async ({ page }) => {
      setAsking(null);
      void queryClient.invalidateQueries({ queryKey: orpc.page.tree.key() });
      void queryClient.invalidateQueries({ queryKey: orpc.space.key() });
      void queryClient.invalidateQueries({ queryKey: orpc.notes.key() });
      toast.add({ title: m.templates_toast_duplicated() });
      await navigate({ to: "/pages/$pageId", params: { pageId: page.id } });
    },
    onError: failed,
  });

  const start = async (page: Copied, space: { id: string; personal: boolean }) => {
    try {
      const tree = await queryClient.fetchQuery(
        orpc.page.tree.queryOptions({ input: treeInput(space.id, space.personal) }),
      );
      const subpages = subtreeIds(tree, page.id).size - 1;
      if (subpages > 0) {
        setWithSubpages(true);
        setAsking({ id: page.id, title: page.title, subpages });
      } else duplicate.mutate({ id: page.id, title: page.title, withSubpages: false });
    } catch (error) {
      failed(error);
    }
  };

  const dialog = asking ? (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) setAsking(null);
      }}
      title={m.templates_duplicate_dialog_title()}
      footer={
        <>
          <Button variant="ghost" onClick={() => setAsking(null)}>
            {m.common_cancel()}
          </Button>
          <Button
            variant="primary"
            disabled={duplicate.isPending}
            onClick={() => duplicate.mutate({ id: asking.id, title: asking.title, withSubpages })}
          >
            {m.templates_menu_duplicate()}
          </Button>
        </>
      }
    >
      <label className="flex min-h-10 cursor-pointer items-center gap-3 text-sm text-fg">
        <Checkbox checked={withSubpages} onCheckedChange={setWithSubpages} />
        {m.templates_duplicate_with_subpages({ count: asking.subpages })}
      </label>
    </Dialog>
  ) : null;

  return { start, dialog, isPending: duplicate.isPending };
}

type Page = AppOutputs["page"]["get"];

/** Only admins may offer a template in the whole workspace. */
function useIsAdmin() {
  const { data } = useQuery(orpc.workspace.get.queryOptions());
  return data?.role === "owner" || data?.role === "admin";
}

const EVERYWHERE = "everywhere";

/** Saves the page as a template, for its space or (admins) for the whole workspace. */
function SaveTemplateDialog({ page, onClose }: { page: Page; onClose: () => void }) {
  const queryClient = useQueryClient();
  const { data: spaces } = useQuery(orpc.space.list.queryOptions());
  const isAdmin = useIsAdmin();
  const here = spaces?.find((s) => s.id === page.space.id);
  const options = [
    ...(here?.canEdit ? [{ value: page.space.id, label: page.space.name }] : []),
    ...(isAdmin ? [{ value: EVERYWHERE, label: m.templates_save_scope_all() }] : []),
  ];
  const [name, setName] = useState(page.title.slice(0, 80));
  const [chosen, setChosen] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const scope = chosen ?? options[0]?.value ?? page.space.id;
  const everywhere = scope === EVERYWHERE;

  const save = useMutation({
    mutationFn: () => client.templates.create({ pageId: page.id, name, spaceId: everywhere ? null : scope }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: orpc.templates.key() });
      toast.add({ title: m.templates_toast_saved() });
      onClose();
    },
    onError: (failure) => setError(errorMessage(failure, m.templates_toast_not_saved())),
  });
  const submit = () => {
    if (!name.trim()) setError(m.errors_template_name_missing());
    else save.mutate();
  };
  // Saving shows the content to more people than the page does.
  const warning =
    everywhere && (page.restricted || page.space.defaultAccess === "none")
      ? m.templates_save_restricted_all()
      : page.restricted
        ? m.templates_save_restricted()
        : null;

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={m.templates_save_title()}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {m.common_cancel()}
          </Button>
          <Button variant="primary" disabled={save.isPending} onClick={submit}>
            {m.common_save()}
          </Button>
        </>
      }
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Field label={m.templates_save_name()} error={error}>
          <FieldControl
            value={name}
            maxLength={80}
            onChange={(e) => {
              setName(e.target.value);
              setError(null);
            }}
            className={inputClass}
          />
        </Field>
        {options.length > 1 ? (
          <Field label={m.templates_save_scope()}>
            <Select
              aria-label={m.templates_save_scope()}
              value={scope}
              onValueChange={setChosen}
              options={options}
            />
          </Field>
        ) : null}
        {warning ? (
          <p role="status" className="rounded-md bg-mark-soft px-3 py-2.5 text-sm text-fg">
            {warning}
          </p>
        ) : null}
      </form>
    </Dialog>
  );
}

/** Copying a page: menu entries and their dialogs. `before` saves what is still being typed. */
export function usePageCopies(page: Page, before: () => Promise<boolean>) {
  const duplicate = useDuplicatePage();
  const isAdmin = useIsAdmin();
  const [saving, setSaving] = useState(false);
  const mayCreate = page.access === "edit" || page.access === "manage";
  const shared = page.space.kind === "standard";
  const first = (run: () => void) => async () => {
    if (await before()) run();
  };
  return {
    items: (
      <>
        {mayCreate && !page.isMemory ? (
          <MenuItem
            icon={<CopySimple size={16} />}
            disabled={duplicate.isPending}
            onClick={() =>
              void first(() => void duplicate.start(page, { id: page.space.id, personal: !shared }))()
            }
          >
            {m.templates_menu_duplicate()}
          </MenuItem>
        ) : null}
        {shared && (mayCreate || isAdmin) ? (
          <MenuItem icon={<Layout size={16} />} onClick={() => void first(() => setSaving(true))()}>
            {m.templates_menu_save()}
          </MenuItem>
        ) : null}
      </>
    ),
    dialogs: (
      <>
        {duplicate.dialog}
        {saving ? <SaveTemplateDialog page={page} onClose={() => setSaving(false)} /> : null}
      </>
    ),
  };
}
