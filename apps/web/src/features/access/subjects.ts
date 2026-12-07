import type { AppOutputs } from "@octavo/api";
import { queryOptions } from "@tanstack/react-query";
import { authClient } from "#/lib/auth-client.ts";

type Grant = AppOutputs["space"]["access"]["grants"][number];
/** A person or group as grants and restrictions return it. */
export type Subject = Omit<Grant, "level" | "createdAt">;
export type SubjectRef = Pick<Subject, "type" | "id">;
export type AccessLevel = Grant["level"];
export type DefaultAccess = AppOutputs["space"]["access"]["defaultAccess"];
export type AiAccess = AppOutputs["space"]["access"]["aiAccess"];

export const subjectKey = (s: SubjectRef) => `${s.type}:${s.id}`;

export const LEVEL_LABELS: Record<AccessLevel, string> = {
  read: "Read",
  comment: "Comment",
  edit: "Edit",
  manage: "Manage",
};

export const DEFAULT_ACCESS_LABELS: Record<DefaultAccess, string> = {
  none: "No access",
  read: "Read",
  comment: "Comment",
  edit: "Edit",
};

export const AI_ACCESS_LABELS: Record<AiAccess, string> = {
  inherit: "As workspace",
  read: "Read only",
  propose: "Proposals only",
  off: "Off",
};

export const workspaceMembersQuery = queryOptions({
  queryKey: ["workspace-members"],
  queryFn: async () => {
    const { data, error } = await authClient.organization.listMembers({ query: { limit: 500 } });
    if (error) throw new Error(error.message ?? "Could not load workspace members.");
    return data.members
      .map((m): Subject => ({
        type: "user",
        id: m.userId,
        name: m.user.name,
        email: m.user.email,
        image: m.user.image ?? null,
        memberCount: null,
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  },
  staleTime: 60_000,
});
