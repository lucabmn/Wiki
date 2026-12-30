import { m } from "@octavo/i18n/messages";
import { Select } from "@octavo/ui/select";
import { toast } from "@octavo/ui/toast";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { errorMessage } from "#/lib/errors.ts";
import { client, orpc } from "#/lib/orpc.ts";
import { type PickedTemplate, TemplatePicker } from "./template-picker.tsx";

/** Creates a page from a template. Without `spaceId` the person also chooses where. */
export default function NewFromTemplate({ spaceId, onClose }: { spaceId?: string; onClose: () => void }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { data: spaces } = useQuery({ ...orpc.space.list.queryOptions(), enabled: !spaceId });
  const editable = (spaces ?? []).filter((s) => s.kind === "standard" && s.canEdit);
  const [chosen, setChosen] = useState<string | null>(null);
  const target = spaceId ?? chosen ?? editable[0]?.id;

  const create = useMutation({
    mutationFn: async (template: PickedTemplate) => {
      if (!target) throw new Error("No space to create the page in");
      return template.kind === "own"
        ? client.templates.createPage({ id: template.id, spaceId: target })
        : client.page.create({ spaceId: target, title: template.name, content: template.content() });
    },
    onSuccess: async (page) => {
      void queryClient.invalidateQueries({ queryKey: orpc.page.tree.key() });
      void queryClient.invalidateQueries({ queryKey: orpc.space.key() });
      onClose();
      await navigate({ to: "/pages/$pageId", params: { pageId: page.id }, search: { edit: 1 } });
    },
    onError: (error) =>
      toast.add({ title: m.shell_page_toast_not_created(), description: errorMessage(error), type: "error" }),
  });

  return (
    <TemplatePicker
      spaceId={target}
      useLabel={m.templates_create_page()}
      busy={create.isPending || !target}
      aside={
        spaceId || !target ? null : (
          <Select
            aria-label={m.templates_create_in()}
            value={target}
            onValueChange={setChosen}
            options={editable.map((s) => ({ value: s.id, label: s.name }))}
            className="max-w-56"
          />
        )
      }
      onUse={(template) => create.mutate(template)}
      onClose={onClose}
    />
  );
}
