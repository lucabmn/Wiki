import {
  MAX_ABOUT_CHARS,
  MAX_GLOSSARY,
  MAX_MEANING_CHARS,
  MAX_RULES_CHARS,
  MAX_TERM_CHARS,
} from "@octavo/core/company-ai-options";
import { m } from "@octavo/i18n/messages";
import { Button } from "@octavo/ui/button";
import { EmptyState } from "@octavo/ui/empty-state";
import { IconButton } from "@octavo/ui/icon-button";
import { Input } from "@octavo/ui/input";
import { Textarea } from "@octavo/ui/textarea";
import { toast } from "@octavo/ui/toast";
import { Plus, X } from "@phosphor-icons/react";
import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useBlocker } from "@tanstack/react-router";
import { type ReactNode, useId, useRef, useState } from "react";
import { timeAgo } from "#/lib/format.ts";
import { client } from "#/lib/orpc.ts";
import { failed, overviewQuery, profileQuery, useRefreshAi } from "./queries.ts";

type Entry = { id: number; term: string; meaning: string };

function Block({ title, children, id }: { title: string; children: ReactNode; id: string }) {
  return (
    <section>
      <h2 id={id} className="mb-3 text-md font-semibold text-fg">
        {title}
      </h2>
      {children}
    </section>
  );
}

function LongText({
  title,
  value,
  max,
  placeholder,
  onChange,
}: {
  title: string;
  value: string;
  max: number;
  placeholder: string;
  onChange: (value: string) => void;
}) {
  const id = useId();
  return (
    <Block title={title} id={id}>
      <Textarea
        aria-labelledby={id}
        value={value}
        maxLength={max}
        rows={5}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
      />
      {value.length > max * 0.8 ? (
        <p className="mt-1.5 text-right text-xs text-muted tabular-nums">
          {m.ai_profile_chars({ count: value.length, max })}
        </p>
      ) : null}
    </Block>
  );
}

function ProfileForm() {
  const { data: profile } = useSuspenseQuery(profileQuery);
  const queryClient = useQueryClient();
  const refresh = useRefreshAi();
  const glossaryId = useId();
  const listRef = useRef<HTMLUListElement>(null);
  const nextId = useRef(profile.glossary.length);
  const [about, setAbout] = useState(profile.about);
  const [rules, setRules] = useState(profile.rules);
  const [entries, setEntries] = useState<Entry[]>(() => profile.glossary.map((g, id) => ({ id, ...g })));
  const filled = entries.filter((e) => e.term.trim() && e.meaning.trim());
  const dirty =
    about.trim() !== profile.about ||
    rules.trim() !== profile.rules ||
    JSON.stringify(filled.map((e) => [e.term.trim(), e.meaning.trim()])) !==
      JSON.stringify(profile.glossary.map((g) => [g.term, g.meaning]));
  useBlocker({ shouldBlockFn: () => false, enableBeforeUnload: () => dirty });

  const save = useMutation({
    mutationFn: () =>
      client.companyAi.updateProfile({
        about,
        rules,
        glossary: filled.map(({ term, meaning }) => ({ term, meaning })),
      }),
    onSuccess: (saved) => {
      queryClient.setQueryData(profileQuery.queryKey, saved);
      setAbout(saved.about);
      setRules(saved.rules);
      setEntries(saved.glossary.map((g) => ({ id: nextId.current++, ...g })));
      toast.add({ title: m.ai_profile_saved() });
      void refresh();
    },
    onError: failed(m.ai_profile_not_saved()),
  });

  const patch = (id: number, change: Partial<Entry>) =>
    setEntries((all) => all.map((e) => (e.id === id ? { ...e, ...change } : e)));
  const add = () => {
    setEntries((all) => [...all, { id: nextId.current++, term: "", meaning: "" }]);
    requestAnimationFrame(() =>
      listRef.current?.querySelector<HTMLInputElement>("li:last-child input")?.focus(),
    );
  };

  return (
    <form
      className="flex flex-col gap-10"
      onSubmit={(e) => {
        e.preventDefault();
        if (dirty) save.mutate();
      }}
    >
      <LongText
        title={m.ai_profile_about()}
        value={about}
        max={MAX_ABOUT_CHARS}
        placeholder={m.ai_profile_about_placeholder()}
        onChange={setAbout}
      />
      <LongText
        title={m.ai_profile_rules()}
        value={rules}
        max={MAX_RULES_CHARS}
        placeholder={m.ai_profile_rules_placeholder()}
        onChange={setRules}
      />
      <Block title={m.ai_profile_glossary()} id={glossaryId}>
        {entries.length ? (
          <ul ref={listRef} aria-labelledby={glossaryId} className="mb-3 flex flex-col gap-2">
            {entries.map((entry) => (
              <li key={entry.id} className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
                <Input
                  aria-label={m.ai_profile_term()}
                  value={entry.term}
                  maxLength={MAX_TERM_CHARS}
                  placeholder={m.ai_profile_term_placeholder()}
                  onChange={(e) => patch(entry.id, { term: e.target.value })}
                  className="order-1 flex-1 sm:w-44 sm:flex-none"
                />
                <Input
                  aria-label={m.ai_profile_meaning()}
                  value={entry.meaning}
                  maxLength={MAX_MEANING_CHARS}
                  placeholder={m.ai_profile_meaning_placeholder()}
                  onChange={(e) => patch(entry.id, { meaning: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key !== "Enter") return;
                    e.preventDefault();
                    if (entries.length < MAX_GLOSSARY) add();
                  }}
                  className="order-3 basis-full sm:order-2 sm:basis-auto"
                />
                <IconButton
                  label={m.ai_profile_term_remove({ term: entry.term || m.ai_profile_term() })}
                  className="order-2 sm:order-3"
                  onClick={() => setEntries((all) => all.filter((e) => e.id !== entry.id))}
                >
                  <X size={14} />
                </IconButton>
              </li>
            ))}
          </ul>
        ) : null}
        {entries.length < MAX_GLOSSARY ? (
          <Button size="sm" onClick={add}>
            <Plus size={14} /> {m.ai_profile_term_add()}
          </Button>
        ) : null}
      </Block>
      <div className="sticky bottom-0 -mx-1 flex flex-wrap items-center justify-between gap-3 border-t border-line bg-panel px-1 py-4">
        <p className="text-sm text-muted">{m.ai_profile_visible()}</p>
        <Button type="submit" variant="primary" disabled={!dirty || save.isPending}>
          {m.common_save()}
        </Button>
      </div>
    </form>
  );
}

function ProfileView() {
  const { data: profile } = useSuspenseQuery(profileQuery);
  if (!profile.about && !profile.rules && !profile.glossary.length)
    return <EmptyState title={m.ai_profile_empty()} description={m.ai_profile_empty_member()} />;
  const text = "text-sm leading-relaxed whitespace-pre-wrap text-fg";
  return (
    <div className="flex flex-col gap-10">
      {profile.about ? (
        <Block title={m.ai_profile_about()} id="ai-about">
          <p className={text}>{profile.about}</p>
        </Block>
      ) : null}
      {profile.rules ? (
        <Block title={m.ai_profile_rules()} id="ai-rules">
          <p className={text}>{profile.rules}</p>
        </Block>
      ) : null}
      {profile.glossary.length ? (
        <Block title={m.ai_profile_glossary()} id="ai-glossary">
          <dl className="divide-y divide-line border-y border-line text-sm">
            {profile.glossary.map((g) => (
              <div key={g.term} className="gap-4 py-2.5 sm:flex">
                <dt className="font-medium text-fg sm:w-44 sm:shrink-0">{g.term}</dt>
                <dd className="text-muted">{g.meaning}</dd>
              </div>
            ))}
          </dl>
        </Block>
      ) : null}
      {profile.updatedAt && profile.updatedByName ? (
        <p className="text-xs text-subtle">
          {m.ai_profile_updated({ name: profile.updatedByName, when: timeAgo(profile.updatedAt) })}
        </p>
      ) : null}
    </div>
  );
}

/** What every connected AI is told about the company; admins write it, everyone can read it. */
export function ProfileScreen() {
  const { data: overview } = useSuspenseQuery(overviewQuery);
  return overview.canManage ? <ProfileForm /> : <ProfileView />;
}
