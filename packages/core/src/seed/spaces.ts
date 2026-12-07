import type { AccessLevel, DefaultAccess, SpaceAiAccess, SpaceColor } from "@octavo/db/schema";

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
  /** What every member may do; default `edit`. */
  defaultAccess?: DefaultAccess;
  aiAccess?: SpaceAiAccess;
  creator: SeedUser["key"];
  /** Grants besides the creator (who manages the space). */
  grants?: Array<{ user: SeedUser["key"]; level: AccessLevel } | { group: string; level: AccessLevel }>;
};

export type SeedGroup = { key: string; name: string; description: string; members: SeedUser["key"][] };

export const GROUPS: SeedGroup[] = [
  {
    key: "leadership",
    name: "Leadership",
    description: "The founders and team leads.",
    members: ["mara", "jonas"],
  },
  { key: "people-team", name: "People team", description: "Hiring, onboarding and pay.", members: ["ines"] },
];

/** Pages only some people may see; set by `by` after the pages exist. */
export const RESTRICTED_PAGES: Array<{ page: string; view: string[]; by: SeedUser["key"] }> = [
  { page: "people-salary-bands", view: ["people-team"], by: "ines" },
];

export const SPACES: SeedSpace[] = [
  {
    key: "engineering",
    name: "Engineering",
    description: "How we build, ship and run the Fern platform.",
    icon: "Cpu",
    color: "sky",
    creator: "jonas",
  },
  {
    key: "people",
    name: "People",
    description: "Joining, growing and taking time off at Fernhill.",
    icon: "Heart",
    color: "rose",
    creator: "ines",
  },
  {
    key: "support",
    name: "Support",
    description: "Helping growers keep their robots picking.",
    icon: "Lifebuoy",
    color: "moss",
    creator: "ines",
  },
  {
    key: "sales",
    name: "Sales Playbook",
    description: "Pitch, pricing and the questions we hear most.",
    icon: "Target",
    color: "amber",
    // Everyone reads the playbook; leadership keeps it current.
    defaultAccess: "read",
    creator: "mara",
    grants: [{ group: "leadership", level: "edit" }],
  },
  {
    key: "it",
    name: "IT & Security",
    description: "Accounts, devices and what to do when something goes wrong.",
    icon: "ShieldCheck",
    color: "iris",
    defaultAccess: "none",
    aiAccess: "off",
    creator: "jonas",
    grants: [
      { user: "mara", level: "manage" },
      { user: "ines", level: "read" },
    ],
  },
];
