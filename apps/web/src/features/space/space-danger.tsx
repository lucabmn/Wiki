import { m } from "@octavo/i18n/messages";
import type { AppOutputs } from "@octavo/api";
import { Button } from "@octavo/ui/button";
import { Dialog } from "@octavo/ui/dialog";
import { toast } from "@octavo/ui/toast";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { errorMessage } from "#/lib/errors.ts";
import { client, orpc } from "#/lib/orpc.ts";

type Space = AppOutputs["space"]["get"];

/** Archive a space: it disappears for everyone, its pages stay in the database. */
export function SpaceDanger({ space, onArchived }: { space: Space; onArchived: () => void }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [confirming, setConfirming] = useState(false);

  const archive = useMutation({
    mutationFn: () => client.space.archive({ id: space.id }),
    onSuccess: async () => {
      setConfirming(false);
      onArchived();
      toast.add({
        title: m.space_archive_toast_title(),
        description: m.space_archive_toast_body({ name: space.name }),
      });
      await navigate({ to: "/spaces" });
      await queryClient.invalidateQueries({ queryKey: orpc.space.key() });
    },
    onError: (error) =>
      toast.add({ title: m.space_archive_toast_failed(), description: errorMessage(error), type: "error" }),
  });

  return (
    <section className="mt-8 border-t border-line pt-6">
      <h3 className="text-md font-semibold text-fg">{m.space_archive()}</h3>
      <div className="mt-1 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-muted">{m.space_archive_description()}</p>
        <Button variant="danger" onClick={() => setConfirming(true)}>
          {m.space_archive()}
        </Button>
      </div>
      <Dialog
        open={confirming}
        onOpenChange={setConfirming}
        title={m.space_archive_confirm_title({ name: space.name })}
        description={m.space_archive_confirm_description({ count: space.pageCount })}
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirming(false)}>
              {m.common_cancel()}
            </Button>
            <Button variant="danger" disabled={archive.isPending} onClick={() => archive.mutate()}>
              {m.space_archive()}
            </Button>
          </>
        }
      />
    </section>
  );
}
