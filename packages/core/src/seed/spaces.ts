import type { SpaceColor } from "@octavo/db/schema";

export type SeedUser = {
  key: "mara" | "jonas" | "ines" | "theo";
  name: string;
  role: "owner" | "admin" | "editor" | "viewer";
};

export const SEED_PASSWORD = "octavo-demo-2026";
export const SEED_DOMAIN = "fernhill.example";
export const WORKSPACE = { name: "Fernhill Robotics", slug: "fernhill" };

export const USERS: SeedUser[] = [
  { key: "mara", name: "Mara Lindqvist", role: "owner" },
  { key: "jonas", name: "Jonas Becker", role: "admin" },
  { key: "ines", name: "Ines Duarte", role: "editor" },
  { key: "theo", name: "Theo Okafor", role: "viewer" },
];

export type SeedSpace = {
  key: string;
  name: string;
  description: string;
  icon: string;
  color: SpaceColor;
  visibility: "workspace" | "private";
  creator: SeedUser["key"];
  /** Explicit members besides the creator (who manages the space). */
  members?: { user: SeedUser["key"]; role: "viewer" | "editor" | "manager" }[];
};

export const SPACES: SeedSpace[] = [
  {
    key: "engineering",
    name: "Engineering",
    description: "How we build, ship and run the Fern platform.",
    icon: "Cpu",
    color: "sky",
    visibility: "workspace",
    creator: "jonas",
  },
  {
    key: "people",
    name: "People",
    description: "Joining, growing and taking time off at Fernhill.",
    icon: "Heart",
    color: "rose",
    visibility: "workspace",
    creator: "ines",
  },
  {
    key: "support",
    name: "Support",
    description: "Helping growers keep their robots picking.",
    icon: "Lifebuoy",
    color: "moss",
    visibility: "workspace",
    creator: "ines",
  },
  {
    key: "sales",
    name: "Sales Playbook",
    description: "Pitch, pricing and the questions we hear most.",
    icon: "Target",
    color: "amber",
    visibility: "workspace",
    creator: "mara",
  },
  {
    key: "it",
    name: "IT & Security",
    description: "Accounts, devices and what to do when something goes wrong.",
    icon: "ShieldCheck",
    color: "iris",
    visibility: "private",
    creator: "jonas",
    members: [
      { user: "mara", role: "manager" },
      { user: "ines", role: "viewer" },
    ],
  },
];
