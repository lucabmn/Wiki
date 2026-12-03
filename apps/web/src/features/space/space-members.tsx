import type { AppOutputs } from "@octavo/api";
import { Avatar } from "@octavo/ui/avatar";
import { Button } from "@octavo/ui/button";
import { IconButton } from "@octavo/ui/icon-button";
import { Select } from "@octavo/ui/select";
import { Skeleton } from "@octavo/ui/skeleton";
import { toast } from "@octavo/ui/toast";
import { X } from "@phosphor-icons/react";
import { queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { errorMessage } from "#/components/shell/network-status.tsx";
import { authClient } from "#/lib/auth-client.ts";
import { client, orpc } from "#/lib/orpc.ts";

type Space = AppOutputs["space"]["get"];
type SpaceRole = "viewer" | "editor" | "manager";

const ROLE_OPTIONS: ReadonlyArray<{ value: SpaceRole; label: string }> = [
  { value: "viewer", label: "Can view" },
  { value: "editor", label: "Can edit" },
  { value: "manager", label: "Manager" },
];

export const workspaceMembersQuery = queryOptions({
  queryKey: ["workspace-members"],
  queryFn: async () => {
    const { data, error } = await authClient.organization.listMembers({ query: { limit: 500 } });
    if (error) throw new Error(error.message ?? "Could not load workspace members.");
    return data.members.map((m) => ({
      userId: m.userId,
      name: m.user.name,
      email: m.user.email,
      image: m.user.image ?? null,
    }));
  },
  staleTime: 60_000,
});

/** Who can open a private space, and with which role. Managers only; the server checks again. */
export function SpaceMembers({ space }: { space: Space }) {
  const queryClient = useQueryClient();
  const membersKey = orpc.space.members.queryKey({ input: { id: space.id } });
  const { data: members, isPending } = useQuery(orpc.space.members.queryOptions({ input: { id: space.id } }));
  const { data: everyone = [] } = useQuery(workspaceMembersQuery);
  const [candidate, setCandidate] = useState("");
  const [role, setRole] = useState<SpaceRole>("editor");

  const setMember = useMutation({
    mutationFn: (input: { userId: string; role: SpaceRole | null }) =>
      client.space.setMember({ id: space.id, ...input }),
    onMutate: ({ userId, role: nextRole }) => {
      const previous = queryClient.getQueryData<typeof members>(membersKey);
      if (previous) {
        const person = everyone.find((p) => p.userId === userId);
        const rest = previous.filter((m) => m.userId !== userId);
        const existing = previous.find((m) => m.userId === userId);
        const entry = existing ?? (person ? { ...person, role: "viewer" as const } : null);
        queryClient.setQueryData(
          membersKey,
          nextRole && entry
            ? [...rest, { ...entry, role: nextRole }].sort((a, b) => a.name.localeCompare(b.name))
            : rest,
        );
      }
      return { previous };
    },
    onError: (error, _vars, context) => {
      if (context?.previous) queryClient.setQueryData(membersKey, context.previous);
      toast.add({ title: "Could not change access", description: errorMessage(error), type: "error" });
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: membersKey }),
  });

  const memberIds = new Set((members ?? []).map((m) => m.userId));
  const options = everyone
    .filter((p) => !memberIds.has(p.userId))
    .map((p) => ({ value: p.userId, label: `${p.name} (${p.email})` }));

  return (
    <section className="mt-8 border-t border-line pt-6">
      <h3 className="text-md font-semibold text-fg">Members</h3>
      <p className="mt-1 text-sm text-muted">Only these people and workspace owners can open it.</p>

      {options.length ? (
        <div className="mt-4 flex flex-col gap-2 sm:flex-row">
          <Select
            aria-label="Person to add"
            className="sm:flex-1"
            value={candidate}
            onValueChange={setCandidate}
            options={[{ value: "", label: "Choose a person…" }, ...options]}
          />
          <Select
            aria-label="Role"
            className="sm:w-36"
            value={role}
            onValueChange={setRole}
            options={ROLE_OPTIONS}
          />
          <Button
            disabled={!candidate || setMember.isPending}
            onClick={() => {
              setMember.mutate({ userId: candidate, role });
              setCandidate("");
            }}
          >
            Add
          </Button>
        </div>
      ) : null}

      <ul className="mt-4 divide-y divide-line">
        {isPending
          ? Array.from({ length: 2 }, (_, i) => (
              <li key={i} className="py-2.5">
                <Skeleton className="h-6 w-48" />
              </li>
            ))
          : (members ?? []).map((m) => (
              <li key={m.userId} className="flex items-center gap-3 py-2">
                <Avatar name={m.name} src={m.image} size={28} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm text-fg">{m.name}</span>
                  <span className="block truncate text-xs text-muted">{m.email}</span>
                </span>
                <Select
                  aria-label={`Role of ${m.name}`}
                  className="w-32"
                  value={m.role}
                  onValueChange={(next) => setMember.mutate({ userId: m.userId, role: next })}
                  options={ROLE_OPTIONS}
                />
                <IconButton
                  label={`Remove ${m.name}`}
                  onClick={() => setMember.mutate({ userId: m.userId, role: null })}
                >
                  <X size={14} />
                </IconButton>
              </li>
            ))}
      </ul>
    </section>
  );
}
