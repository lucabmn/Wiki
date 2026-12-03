/*
 * PLACEHOLDERS: plan names, prices and texts are a proposal the customer has not confirmed yet.
 * Everything the pricing section and the /pricing page show comes from this file.
 */
import { links } from "./config";

export interface Price {
  /** Shown large, e.g. "€8". */
  amount: string;
  /** Shown under the amount, e.g. "per member per month". */
  unit: string;
}

export interface Plan {
  id: string;
  name: string;
  /** One line: who runs it. */
  summary: string;
  /** A fixed price, or one price per billing period. */
  price: Price | { yearly: Price; monthly: Price };
  /** What this plan adds on top of the features every plan has. Keep it to two or three short items. */
  adds: string[];
  cta: { label: string; href: string };
}

export const plans: Plan[] = [
  {
    id: "self-hosted",
    name: "Self-hosted",
    summary: "Open source, on your own server.",
    price: { amount: "Free", unit: "GPL-3.0, unlimited members" },
    adds: ["You run it with Docker", "Your data stays on your server"],
    cta: { label: "Install guide", href: "/docs/self-hosting/docker/" },
  },
  {
    id: "cloud",
    name: "Cloud",
    summary: "We run it for you.",
    price: {
      yearly: { amount: "€8", unit: "per member per month, billed yearly" },
      monthly: { amount: "€10", unit: "per member per month, billed monthly" },
    },
    adds: ["Updates included", "Backups included"],
    cta: { label: "Get started", href: links.getStarted },
  },
  {
    id: "enterprise",
    name: "Enterprise",
    summary: "For larger organisations.",
    price: { amount: "On request", unit: "priced for your organisation" },
    adds: ["A dedicated instance", "Support with agreed response times", "Help with rollout and SSO setup"],
    cta: { label: "Contact us", href: links.contact },
  },
];

/** Listed once for all plans, because no plan withholds a feature. */
export const everyPlan = [
  "Spaces, pages and private notes",
  "Editor with tables, images and files",
  "Claude, Langdock, any MCP client",
  "AI memory you can see and edit",
  "Hybrid search with permissions",
  "SSO with Entra ID, OIDC and SAML",
  "Two-factor sign-in and passkeys",
  "Roles and private spaces",
  "Audit log and scoped API keys",
];

export const faq = [
  {
    q: "Is the self-hosted version limited?",
    a: "No. It is the same code as Cloud, with every feature, under the GPL-3.0.",
  },
  {
    q: "Does single sign-on cost extra?",
    a: "No. Microsoft Entra ID, OIDC and SAML are in every plan, including the free one.",
  },
  {
    q: "Is an AI model included?",
    a: "No. Octavo connects to the assistant you already use, such as Claude or Langdock. Search uses a small model that runs inside Octavo by default.",
  },
  {
    q: "What does Enterprise add?",
    a: "No extra features: a dedicated instance, support with agreed response times, and help with rollout and SSO setup.",
  },
];
