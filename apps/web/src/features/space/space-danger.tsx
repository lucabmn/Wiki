import type { AppOutputs } from "@octavo/api";
import { Button } from "@octavo/ui/button";
import { Dialog } from "@octavo/ui/dialog";
import { toast } from "@octavo/ui/toast";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { errorMessage } from "#/components/shell/network-status.tsx";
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
      toast.add({ title: "Space archived", description: `${space.name} is hidden from everyone.` });
      await navigate({ to: "/spaces" });
      await queryClient.invalidateQueries({ queryKey: orpc.space.key() });
    },
    onError: (error) => toast.add({ title: "Not archived", description: errorMessage(error), type: "error" }),
  });

  return (
    <section className="mt-8 border-t border-line pt-6">
      <h3 className="text-md font-semibold text-fg">Archive space</h3>
      <div className="mt-1 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-muted">
          Hides the space and its pages from everyone, including AI assistants.
        </p>
        <Button variant="danger" onClick={() => setConfirming(true)}>
          Archive space
        </Button>
      </div>
      <Dialog
        open={confirming}
        onOpenChange={setConfirming}
        title={`Archive ${space.name}?`}
        description={`${space.pageCount} ${space.pageCount === 1 ? "page" : "pages"} will no longer be visible or searchable.`}
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirming(false)}>
              Cancel
            </Button>
            <Button variant="danger" disabled={archive.isPending} onClick={() => archive.mutate()}>
              Archive space
            </Button>
          </>
        }
      />
    </section>
  );
}
