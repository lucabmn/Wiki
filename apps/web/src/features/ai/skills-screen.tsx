import { m } from "@octavo/i18n/messages";
import { Badge } from "@octavo/ui/badge";
import { Button } from "@octavo/ui/button";
import { cx } from "@octavo/ui/cx";
import { Dialog } from "@octavo/ui/dialog";
import { EmptyState } from "@octavo/ui/empty-state";
import { IconButton } from "@octavo/ui/icon-button";
import { Select } from "@octavo/ui/select";
import { toast } from "@octavo/ui/toast";
import { GearSix, Lightning, Plus } from "@phosphor-icons/react";
import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useId, useState } from "react";
import { errorMessage } from "#/lib/errors.ts";
import { client, orpc } from "#/lib/orpc.ts";
import { type Skill, skillsQuery, useRefreshAi } from "./queries.ts";
import { SkillDialog } from "./skill-dialog.tsx";
import { skillTemplates } from "./skill-templates.ts";

const BLANK = "blank";

/** Spaces where the caller may turn pages into skills. */
function useSkillSpaces() {
  const { data: workspace } = useSuspenseQuery(orpc.workspace.get.queryOptions());
  const { data: spaces } = useSuspenseQuery(orpc.space.list.queryOptions());
  const admin = workspace.role === "owner" || workspace.role === "admin";
  return spaces.filter((s) => s.kind === "standard" && (s.canManage || (admin && s.canEdit)));
}

function NewSkillDialog({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const refresh = useRefreshAi();
  const spaces = useSkillSpaces();
  const templates = skillTemplates();
  const listId = useId();
  const [template, setTemplate] = useState(templates[0]?.key ?? BLANK);
  const [spaceId, setSpaceId] = useState(spaces[0]?.id ?? "");
  const chosen = templates.find((t) => t.key === template);

  const create = useMutation({
    mutationFn: async () => {
      const page = await client.page.create({
        spaceId,
        title: chosen?.title ?? "",
        ...(chosen ? { markdown: chosen.markdown } : {}),
      });
      // A blank page becomes a skill once it says something.
      const error = chosen
        ? await client.companyAi.setSkill({ pageId: page.id, description: chosen.description }).then(
            () => null,
            (e: unknown) => e,
          )
        : null;
      return { page, error };
    },
    onSuccess: async ({ page, error }) => {
      if (error)
        toast.add({ title: m.ai_skills_not_created(), description: errorMessage(error), type: "error" });
      void refresh();
      void queryClient.invalidateQueries({ queryKey: orpc.space.key() });
      void queryClient.invalidateQueries({ queryKey: orpc.page.tree.key() });
      await navigate({ to: "/pages/$pageId", params: { pageId: page.id }, search: { edit: 1 } });
    },
    onError: (error) =>
      toast.add({ title: m.ai_skills_not_created(), description: errorMessage(error), type: "error" }),
  });

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={m.ai_skills_new()}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {m.common_cancel()}
          </Button>
          <Button variant="primary" disabled={!spaceId || create.isPending} onClick={() => create.mutate()}>
            {m.ai_skills_create()}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-5">
        <div>
          <p id={listId} className="mb-2 text-sm font-medium text-fg">
            {m.ai_skills_new_start()}
          </p>
          <div role="radiogroup" aria-labelledby={listId} className="grid gap-1.5 sm:grid-cols-2">
            {[...templates, { key: BLANK, title: m.ai_skills_new_blank() }].map((t) => (
              <label
                key={t.key}
                className={cx(
                  "flex h-10 cursor-pointer items-center rounded-md border px-3 text-sm transition-colors duration-(--dur-fast)",
                  "has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2",
                  template === t.key
                    ? "border-fg bg-raised font-medium text-fg"
                    : "border-line text-muted hover:border-line-strong hover:text-fg",
                )}
              >
                <input
                  type="radio"
                  name={listId}
                  value={t.key}
                  checked={template === t.key}
                  onChange={() => setTemplate(t.key)}
                  className="sr-only"
                />
                <span className="truncate">{t.title}</span>
              </label>
            ))}
          </div>
        </div>
        <div>
          <p className="mb-2 text-sm font-medium text-fg">{m.ai_skills_new_space()}</p>
          <Select
            aria-label={m.ai_skills_new_space()}
            value={spaceId}
            options={spaces.map((s) => ({ value: s.id, label: s.name }))}
            onValueChange={setSpaceId}
          />
        </div>
      </div>
    </Dialog>
  );
}

function SkillRow({ skill, onEdit }: { skill: Skill; onEdit: () => void }) {
  const title = skill.title || m.common_untitled();
  return (
    <li className="flex items-center gap-2">
      <Link
        to="/pages/$pageId"
        params={{ pageId: skill.pageId }}
        className="-ml-2 flex min-w-0 flex-1 items-start gap-3 rounded-md px-2 py-3 transition-colors duration-(--dur-fast) hover:bg-hover"
      >
        <span
          aria-hidden
          className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md bg-mark-soft text-base text-fg"
        >
          {skill.icon ?? <Lightning size={15} weight="fill" />}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2 text-sm font-medium text-fg">
            <span className="truncate">{title}</span>
            {skill.enabled ? null : <Badge>{m.ai_skills_off()}</Badge>}
          </span>
          <span className="mt-0.5 line-clamp-2 text-sm text-muted">{skill.description}</span>
          <span className="mt-1 block text-xs text-subtle">
            {[skill.spaceName, skill.uses ? m.ai_skills_uses({ count: skill.uses }) : null]
              .filter(Boolean)
              .join(" · ")}
          </span>
        </span>
      </Link>
      {skill.canManage ? (
        <IconButton label={m.ai_skills_edit({ title })} onClick={onEdit}>
          <GearSix size={16} />
        </IconButton>
      ) : null}
    </li>
  );
}

/** Pages that tell every connected AI how the company does a task. */
export function SkillsScreen() {
  const { data: skills } = useSuspenseQuery(skillsQuery);
  const spaces = useSkillSpaces();
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<Skill | null>(null);
  const button = spaces.length ? (
    <Button variant="primary" onClick={() => setCreating(true)}>
      <Plus size={16} /> {m.ai_skills_new()}
    </Button>
  ) : null;
  return (
    <>
      {skills.length ? (
        <>
          <div className="mb-4 flex justify-end empty:hidden">{button}</div>
          <ul className="divide-y divide-line border-y border-line">
            {skills.map((skill) => (
              <SkillRow key={skill.pageId} skill={skill} onEdit={() => setEditing(skill)} />
            ))}
          </ul>
        </>
      ) : (
        <EmptyState
          title={m.ai_skills_empty()}
          description={m.ai_skills_empty_text()}
          action={button ?? undefined}
        />
      )}
      {creating ? <NewSkillDialog onClose={() => setCreating(false)} /> : null}
      {editing ? (
        <SkillDialog
          pageId={editing.pageId}
          pageTitle={editing.title}
          current={editing}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </>
  );
}
