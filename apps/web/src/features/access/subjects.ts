import type { AppOutputs } from "@octavo/api";
import { getLocale } from "@octavo/i18n/locale";
import { m } from "@octavo/i18n/messages";
import { queryOptions } from "@tanstack/react-query";
import { authErrorMessage } from "#/features/auth/auth-call.ts";
import { authClient } from "#/lib/auth-client.ts";

type Grant = AppOutputs["space"]["access"]["grants"][number];
/** A person or group as grants and restrictions return it. */
export type Subject = Omit<Grant, "level" | "createdAt">;
export type SubjectRef = Pick<Subject, "type" | "id">;
export type AccessLevel = Grant["level"];
export type DefaultAccess = AppOutputs["space"]["access"]["defaultAccess"];
export type AiAccess = AppOutputs["space"]["access"]["aiAccess"];

export const subjectKey = (s: SubjectRef) => `${s.type}:${s.id}`;

// Message functions, not strings: a label is resolved when it is rendered, in the reader's language.
export const LEVEL_LABELS: Record<AccessLevel, () => string> = {
  read: m.access_level_read,
  comment: m.access_level_comment,
  edit: m.access_level_edit,
  manage: m.access_level_manage,
};

export const DEFAULT_ACCESS_LABELS: Record<DefaultAccess, () => string> = {
  none: m.access_default_none,
  read: m.access_level_read,
  comment: m.access_level_comment,
  edit: m.access_level_edit,
};

export const AI_ACCESS_LABELS: Record<AiAccess, () => string> = {
  inherit: m.access_ai_inherit,
  read: m.access_ai_read,
  propose: m.access_ai_propose,
  off: m.access_ai_off,
};

export const workspaceMembersQuery = queryOptions({
  queryKey: ["workspace-members"],
  queryFn: async () => {
    const { data, error } = await authClient.organization.listMembers({ query: { limit: 500 } });
    if (error) throw new Error(authErrorMessage(error, m.access_error_members_load()));
    return data.members
      .map((member): Subject => ({
        type: "user",
        id: member.userId,
        name: member.user.name,
        email: member.user.email,
        image: member.user.image ?? null,
        memberCount: null,
      }))
      .sort((a, b) => a.name.localeCompare(b.name, getLocale()));
  },
  staleTime: 60_000,
});
