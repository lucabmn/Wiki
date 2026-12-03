/**
 * The `scope` to send with an accepted consent: the requested scopes minus those the person declined.
 * `undefined` when nothing was declined (Better Auth then grants what was requested).
 */
export function grantedScope(
  requested: readonly string[],
  choice: { write: boolean; notes: boolean },
): string | undefined {
  const declined = new Set<string>();
  if (!choice.write && requested.includes("wiki:write")) declined.add("wiki:write");
  if (!choice.notes && requested.includes("notes")) declined.add("notes");
  return declined.size ? requested.filter((s) => !declined.has(s)).join(" ") : undefined;
}
