import { existsSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { projectRoot, resolveFromRoot } from "./paths.ts";

export { projectRoot, resolveFromRoot };

const rootEnvFile = join(projectRoot(), ".env");
if (existsSync(rootEnvFile)) process.loadEnvFile(rootEnvFile);

const DEV_AUTH_SECRET = "octavo-dev-only-secret-do-not-use-in-production";
const PLACEHOLDER = /change[-_ ]?me|replace[-_ ]?me|placeholder|example|your[-_ ]|dev-only|^x+$/i;

const bool = z
  .enum(["true", "false", "1", "0", "yes", "no", "on", "off", ""])
  .transform((v) => ["true", "1", "yes", "on"].includes(v));

const splitList = (value: string) =>
  value
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean);

function isOrigin(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      (url.protocol === "https:" || url.protocol === "http:") && url.origin === value.replace(/\/+$/, "")
    );
  } catch {
    return false;
  }
}

/**
 * Vercel runs the server as a function: no persistent disk, a proxy in front, request bodies up to 4.5 MB,
 * and system variables that already name the public URL. Explicit values always win.
 */
function withVercelDefaults(raw: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  if (!raw.VERCEL) return raw;
  const host =
    raw.VERCEL_ENV === "production"
      ? raw.VERCEL_PROJECT_PRODUCTION_URL
      : raw.VERCEL_BRANCH_URL || raw.VERCEL_URL;
  return {
    ...raw,
    APP_URL: raw.APP_URL || (host ? `https://${host}` : undefined),
    // The Postgres integrations (Neon, Supabase) set one of these.
    DATABASE_URL: raw.DATABASE_URL || raw.POSTGRES_URL,
    STORAGE_DRIVER: raw.STORAGE_DRIVER || (raw.BLOB_READ_WRITE_TOKEN ? "vercel-blob" : undefined),
    TRUST_PROXY: raw.TRUST_PROXY || "true",
    // Local models do not fit a function (see below); semantic search needs an embedding API there.
    EMBEDDING_PROVIDER: raw.EMBEDDING_PROVIDER || "none",
    UPLOAD_MAX_MB: raw.UPLOAD_MAX_MB || "4",
  };
}

const optionalString = z
  .string()
  .trim()
  .transform((v) => v || undefined)
  .optional();

const schema = z
  .object({
    NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
    PORT: z.coerce.number().int().positive().default(3000),
    APP_URL: optionalString,
    DEPLOYMENT_MODE: z.enum(["self-hosted", "cloud"]).default("self-hosted"),
    DATABASE_URL: z.string().default("pglite://./.data/pglite"),
    VERCEL: optionalString,

    BETTER_AUTH_SECRET: optionalString,
    AUTH_ALLOW_SIGNUP: bool.optional(),
    AUTH_REQUIRE_EMAIL_VERIFICATION: bool.default(false),
    ENTRA_CLIENT_ID: optionalString,
    ENTRA_CLIENT_SECRET: optionalString,
    ENTRA_TENANT_ID: optionalString,
    AUTH_BREACHED_PASSWORD_CHECK: bool.optional(),
    AUTH_SSO_DOMAIN_VERIFICATION: bool.optional(),
    AUTH_TRUSTED_IDP_ORIGINS: z.string().default(""),

    STORAGE_DRIVER: z.enum(["fs", "s3", "vercel-blob"]).default("fs"),
    STORAGE_FS_PATH: z.string().default("./.data/files"),
    S3_ENDPOINT: optionalString,
    S3_REGION: z.string().default("auto"),
    S3_BUCKET: optionalString,
    S3_ACCESS_KEY_ID: optionalString,
    S3_SECRET_ACCESS_KEY: optionalString,
    S3_FORCE_PATH_STYLE: bool.default(false),
    BLOB_READ_WRITE_TOKEN: optionalString,
    UPLOAD_MAX_MB: z.coerce.number().positive().default(25),

    EMBEDDING_PROVIDER: z.enum(["local", "openai", "none"]).default("local"),
    EMBEDDING_MODEL: optionalString,
    EMBEDDING_DIMENSIONS: z.coerce.number().int().positive().optional(),
    EMBEDDING_BASE_URL: optionalString,
    EMBEDDING_API_KEY: optionalString,
    /** Where the local embedding model is downloaded and cached (the `models` volume in Docker). */
    EMBEDDING_CACHE_DIR: z.string().default("./.data/models"),
    /** local: a cross-encoder on this server re-orders the best candidates of every search. off: hybrid order. */
    SEARCH_RERANK: z.enum(["local", "off"]).default("off"),
    SEARCH_RERANK_MODEL: z.string().default("cross-encoder/mmarco-mMiniLMv2-L12-H384-v1"),

    /** base64 of 32 random bytes; encrypts stored secrets (webhook signing keys). Derived from BETTER_AUTH_SECRET when unset. */
    ENCRYPTION_KEY: optionalString,
    /** Bearer token for /api/cron (Vercel Cron sends it); the route is off without it. */
    CRON_SECRET: optionalString,
    /** Origins on a private network that webhooks may still call, e.g. a self-hosted AI platform. */
    WEBHOOK_TRUSTED_ORIGINS: z.string().default(""),

    SMTP_URL: optionalString,
    MAIL_FROM: z.string().default("Octavo <no-reply@octavo.localhost>"),
    TRUST_PROXY: bool.default(false),
  })
  .superRefine((e, ctx) => {
    const prod = e.NODE_ENV === "production";
    const issue = (path: string, message: string) => ctx.addIssue({ code: "custom", path: [path], message });

    if (prod) {
      if (!e.BETTER_AUTH_SECRET)
        issue(
          "BETTER_AUTH_SECRET",
          "is required in production (generate one with `openssl rand -base64 32`)",
        );
      else if (e.BETTER_AUTH_SECRET.length < 32 || PLACEHOLDER.test(e.BETTER_AUTH_SECRET))
        issue("BETTER_AUTH_SECRET", "looks like a placeholder or is shorter than 32 characters");
      if (!e.APP_URL)
        issue("APP_URL", "is required in production (the public URL, e.g. https://wiki.example.com)");
    }

    const entra = [e.ENTRA_CLIENT_ID, e.ENTRA_CLIENT_SECRET, e.ENTRA_TENANT_ID];
    if (entra.some(Boolean) && !entra.every(Boolean))
      issue(
        "ENTRA_CLIENT_ID",
        "set ENTRA_CLIENT_ID, ENTRA_CLIENT_SECRET and ENTRA_TENANT_ID together, or none of them",
      );
    if (prod && e.ENTRA_CLIENT_SECRET && PLACEHOLDER.test(e.ENTRA_CLIENT_SECRET))
      issue("ENTRA_CLIENT_SECRET", "looks like a placeholder");

    for (const origin of splitList(e.WEBHOOK_TRUSTED_ORIGINS)) {
      if (!isOrigin(origin))
        issue("WEBHOOK_TRUSTED_ORIGINS", `"${origin}" is not an origin like https://ai.internal.example`);
    }
    for (const origin of splitList(e.AUTH_TRUSTED_IDP_ORIGINS)) {
      if (!isOrigin(origin))
        issue("AUTH_TRUSTED_IDP_ORIGINS", `"${origin}" is not an origin like https://sso.example.com`);
    }
    if (prod && e.DEPLOYMENT_MODE === "cloud" && e.APP_URL && !e.APP_URL.startsWith("https://"))
      issue("APP_URL", "must use https:// for a cloud deployment");

    if (e.VERCEL && /^pglite:\/\/(?!memory$)/.test(e.DATABASE_URL))
      issue(
        "DATABASE_URL",
        "is required on Vercel, which has no persistent disk (add a Postgres database under Storage, or set a postgres:// URL)",
      );
    // The Vercel build leaves the ONNX runtime out: 135 MB, and every cold start would download the model.
    if (e.VERCEL && e.EMBEDDING_PROVIDER === "local")
      issue(
        "EMBEDDING_PROVIDER",
        "local models cannot run on Vercel; use openai (any embedding API) or none",
      );
    if (e.VERCEL && e.SEARCH_RERANK === "local")
      issue("SEARCH_RERANK", "local models cannot run on Vercel; leave it off");
    if (e.STORAGE_DRIVER === "vercel-blob" && !e.BLOB_READ_WRITE_TOKEN)
      issue("BLOB_READ_WRITE_TOKEN", "is required when STORAGE_DRIVER=vercel-blob (connect a Blob store)");

    if (e.ENCRYPTION_KEY && Buffer.from(e.ENCRYPTION_KEY, "base64").length !== 32)
      issue("ENCRYPTION_KEY", "must be 32 random bytes in base64 (`openssl rand -base64 32`)");
    if (prod && e.CRON_SECRET && (e.CRON_SECRET.length < 16 || PLACEHOLDER.test(e.CRON_SECRET)))
      issue("CRON_SECRET", "looks like a placeholder or is shorter than 16 characters");

    if (e.STORAGE_DRIVER === "s3") {
      for (const key of ["S3_BUCKET", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY"] as const)
        if (!e[key]) issue(key, "is required when STORAGE_DRIVER=s3");
    }
    if (e.EMBEDDING_PROVIDER === "openai") {
      if (!e.EMBEDDING_BASE_URL) issue("EMBEDDING_BASE_URL", "is required when EMBEDDING_PROVIDER=openai");
      if (!e.EMBEDDING_MODEL) issue("EMBEDDING_MODEL", "is required when EMBEDDING_PROVIDER=openai");
      if (!e.EMBEDDING_DIMENSIONS)
        issue("EMBEDDING_DIMENSIONS", "is required when EMBEDDING_PROVIDER=openai");
    }
    if (!/^(postgres(ql)?|pglite):\/\//.test(e.DATABASE_URL))
      issue("DATABASE_URL", "must start with postgres://, postgresql:// or pglite://");
  })
  .transform((e) => {
    const appUrl = (e.APP_URL ?? `http://localhost:${e.PORT}`).replace(/\/+$/, "");
    return {
      ...e,
      APP_URL: appUrl,
      BETTER_AUTH_SECRET: e.BETTER_AUTH_SECRET ?? DEV_AUTH_SECRET,
      AUTH_ALLOW_SIGNUP: e.AUTH_ALLOW_SIGNUP ?? (e.DEPLOYMENT_MODE === "cloud" ? true : undefined),
      STORAGE_FS_PATH: resolveFromRoot(e.STORAGE_FS_PATH),
      EMBEDDING_MODEL:
        e.EMBEDDING_MODEL ?? (e.EMBEDDING_PROVIDER === "local" ? "Xenova/multilingual-e5-small" : undefined),
      EMBEDDING_DIMENSIONS: e.EMBEDDING_DIMENSIONS ?? 384,
      EMBEDDING_CACHE_DIR: resolveFromRoot(e.EMBEDDING_CACHE_DIR),
      isProduction: e.NODE_ENV === "production",
      /** Runs as a function (Vercel): the disk is read-only and work after a response needs `waitUntil`. */
      isServerless: Boolean(e.VERCEL),
      isHttps: appUrl.startsWith("https://"),
      entraEnabled: Boolean(e.ENTRA_CLIENT_ID && e.ENTRA_CLIENT_SECRET && e.ENTRA_TENANT_ID),
      AUTH_BREACHED_PASSWORD_CHECK: e.AUTH_BREACHED_PASSWORD_CHECK ?? e.DEPLOYMENT_MODE === "cloud",
      AUTH_SSO_DOMAIN_VERIFICATION: e.AUTH_SSO_DOMAIN_VERIFICATION ?? e.DEPLOYMENT_MODE === "cloud",
      AUTH_TRUSTED_IDP_ORIGINS: splitList(e.AUTH_TRUSTED_IDP_ORIGINS).map((o) => new URL(o).origin),
      WEBHOOK_TRUSTED_ORIGINS: splitList(e.WEBHOOK_TRUSTED_ORIGINS).map((o) => new URL(o).origin),
    };
  });

export type Env = z.output<typeof schema>;

function load(): Env {
  const result = schema.safeParse(withVercelDefaults(process.env));
  if (result.success) return result.data;
  const lines = result.error.issues.map((i) => `  - ${i.path.join(".") || "env"}: ${i.message}`);
  throw new Error(`Invalid Octavo configuration:\n${lines.join("\n")}\nSee .env.example for every option.`);
}

export const env: Env = load();
