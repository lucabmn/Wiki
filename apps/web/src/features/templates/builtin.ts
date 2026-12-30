import { markdownToTiptap, type TiptapNode } from "@octavo/core/markdown";
import { m } from "@octavo/i18n/messages";
import {
  ArrowsLeftRight,
  CheckSquareOffset,
  FlowArrow,
  Handshake,
  type Icon,
  ListNumbers,
  RocketLaunch,
  Scales,
  UsersThree,
} from "@phosphor-icons/react";

const h2 = (text: string): TiptapNode => ({
  type: "heading",
  attrs: { level: 2 },
  content: [{ type: "text", text }],
});
const p = (text?: string): TiptapNode => ({
  type: "paragraph",
  content: text ? [{ type: "text", text }] : [],
});
const list = (type: "bulletList" | "orderedList", n = 1): TiptapNode => ({
  type,
  content: Array.from({ length: n }, () => ({ type: "listItem", content: [p()] })),
});
const tasks: TiptapNode = {
  type: "taskList",
  content: [{ type: "taskItem", attrs: { checked: false }, content: [p()] }],
};
const doc = (...content: TiptapNode[]): TiptapNode => ({ type: "doc", content });

export type BuiltinTemplate = { id: string; label: () => string; icon: Icon; content: () => TiptapNode };

/** Outlines that come with Octavo. Built when used, in the language of the person who picks one. */
export const BUILTIN_TEMPLATES: BuiltinTemplate[] = [
  {
    id: "meeting",
    label: m.editor_template_meeting,
    icon: UsersThree,
    content: () =>
      doc(
        h2(m.editor_template_meeting_attendees()),
        list("bulletList"),
        h2(m.editor_template_meeting_agenda()),
        list("orderedList"),
        h2(m.editor_template_meeting_notes()),
        p(),
        h2(m.editor_template_meeting_actions()),
        tasks,
      ),
  },
  {
    id: "howto",
    label: m.editor_template_howto,
    icon: ListNumbers,
    content: () =>
      doc(
        p(m.editor_template_howto_intro()),
        h2(m.editor_template_howto_before()),
        list("bulletList"),
        h2(m.editor_template_howto_steps()),
        list("orderedList", 3),
        h2(m.editor_template_howto_trouble()),
        p(),
      ),
  },
  {
    id: "decision",
    label: m.editor_template_decision,
    icon: CheckSquareOffset,
    content: () =>
      doc(
        { type: "callout", attrs: { kind: "info" }, content: [p(m.editor_template_decision_status())] },
        h2(m.editor_template_decision_context()),
        p(),
        h2(m.editor_template_decision_options()),
        list("bulletList", 2),
        h2(m.editor_template_decision_outcome()),
        p(),
        h2(m.editor_template_decision_consequences()),
        p(),
      ),
  },
  {
    id: "sop",
    label: m.templates_builtin_sop,
    icon: FlowArrow,
    content: () => markdownToTiptap(m.templates_builtin_sop_body()),
  },
  {
    id: "onboarding",
    label: m.templates_builtin_onboarding,
    icon: Handshake,
    content: () => markdownToTiptap(m.templates_builtin_onboarding_body()),
  },
  {
    id: "project",
    label: m.templates_builtin_project,
    icon: RocketLaunch,
    content: () => markdownToTiptap(m.templates_builtin_project_body()),
  },
  {
    id: "policy",
    label: m.templates_builtin_policy,
    icon: Scales,
    content: () => markdownToTiptap(m.templates_builtin_policy_body()),
  },
  {
    id: "handover",
    label: m.templates_builtin_handover,
    icon: ArrowsLeftRight,
    content: () => markdownToTiptap(m.templates_builtin_handover_body()),
  },
];
