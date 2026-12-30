import { MAX_SKILL_DESCRIPTION, MAX_SKILL_NAME } from "@octavo/core/company-ai-options";
import { m } from "@octavo/i18n/messages";
import { Button } from "@octavo/ui/button";
import { Dialog } from "@octavo/ui/dialog";
import { Field } from "@octavo/ui/field";
import { Input } from "@octavo/ui/input";
import { Switch } from "@octavo/ui/switch";
import { Textarea } from "@octavo/ui/textarea";
import { toast } from "@octavo/ui/toast";
import { useMutation } from "@tanstack/react-query";
import { useId, useState } from "react";
import { client } from "#/lib/orpc.ts";
import { failed, useRefreshAi } from "./queries.ts";

type Current = { name: string; description: string; enabled: boolean };

/** Makes a page a skill, or changes one. Mount it only while open, so the fields start from the saved values. */
export function SkillDialog({
  pageId,
  pageTitle,
  current,
  onClose,
}: {
  pageId: string;
  pageTitle: string;
  current: Current | null;
  onClose: () => void;
}) {
  const refresh = useRefreshAi();
  const switchId = useId();
  const formId = useId();
  const [description, setDescription] = useState(current?.description ?? "");
  const [name, setName] = useState(current?.name ?? "");
  const [enabled, setEnabled] = useState(current?.enabled ?? true);

  const save = useMutation({
    mutationFn: () =>
      client.companyAi.setSkill({
        pageId,
        description,
        enabled,
        ...(name.trim() ? { name: name.trim() } : {}),
      }),
    onSuccess: () => {
      toast.add({ title: m.ai_skill_saved() });
      void refresh();
      onClose();
    },
    onError: failed(m.ai_skill_not_saved()),
  });
  const remove = useMutation({
    mutationFn: () => client.companyAi.removeSkill({ pageId }),
    onSuccess: () => {
      toast.add({ title: m.ai_skill_removed() });
      void refresh();
      onClose();
    },
    onError: failed(m.ai_skill_not_saved()),
  });
  const busy = save.isPending || remove.isPending;

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={current ? m.ai_skill_title() : m.ai_skill_menu_add()}
      description={pageTitle || m.common_untitled()}
      footer={
        <>
          {current ? (
            <Button variant="ghost" disabled={busy} onClick={() => remove.mutate()} className="mr-auto">
              {m.ai_skill_remove()}
            </Button>
          ) : null}
          <Button variant="ghost" onClick={onClose}>
            {m.common_cancel()}
          </Button>
          <Button type="submit" form={formId} variant="primary" disabled={busy || !description.trim()}>
            {m.common_save()}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        className="flex flex-col gap-5"
        onSubmit={(e) => {
          e.preventDefault();
          if (description.trim() && !busy) save.mutate();
        }}
      >
        <Field label={m.ai_skill_when()}>
          <Textarea
            aria-label={m.ai_skill_when()}
            value={description}
            maxLength={MAX_SKILL_DESCRIPTION}
            rows={3}
            autoFocus
            placeholder={m.ai_skill_when_placeholder()}
            onChange={(e) => setDescription(e.target.value)}
          />
        </Field>
        {current ? (
          <>
            <Field label={m.ai_skill_name()} description={m.ai_skill_name_hint()}>
              <Input
                value={name}
                maxLength={MAX_SKILL_NAME}
                spellCheck={false}
                autoCapitalize="none"
                onChange={(e) => setName(e.target.value.toLowerCase().replace(/\s+/g, "-"))}
              />
            </Field>
            <div className="flex items-center justify-between">
              <label htmlFor={switchId} className="text-sm font-medium text-fg">
                {m.ai_skill_enabled()}
              </label>
              <Switch id={switchId} checked={enabled} onCheckedChange={setEnabled} />
            </div>
          </>
        ) : null}
      </form>
    </Dialog>
  );
}
