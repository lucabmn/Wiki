import { m } from "@octavo/i18n/messages";
import { Button } from "@octavo/ui/button";
import { Input } from "@octavo/ui/input";
import { useRef, useState } from "react";
import { DayButton } from "./day-button.tsx";
import { useAddTask } from "./queries.ts";

/** One line to write down a task for oneself; it goes into a private note. */
export function AddTask() {
  const add = useAddTask();
  const input = useRef<HTMLInputElement>(null);
  const [text, setText] = useState("");
  const [dueOn, setDueOn] = useState<string | null>(null);

  return (
    <form
      className="mb-6 flex items-center gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (!text.trim() || add.isPending) return;
        add.mutate(
          { text: text.trim(), dueOn },
          {
            onSuccess: () => {
              setText("");
              setDueOn(null);
              input.current?.focus();
            },
          },
        );
      }}
    >
      <Input
        ref={input}
        value={text}
        maxLength={500}
        aria-label={m.tasks_add_label()}
        placeholder={m.tasks_add_placeholder()}
        onChange={(event) => setText(event.target.value)}
        className="flex-1"
      />
      <DayButton
        label={m.tasks_set_due()}
        value={dueOn}
        align="end"
        onChange={(day) => {
          setDueOn(day);
          input.current?.focus();
        }}
      />
      <Button type="submit" variant="primary" disabled={!text.trim() || add.isPending} className="shrink-0">
        {m.tasks_add()}
      </Button>
    </form>
  );
}
