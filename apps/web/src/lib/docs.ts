/**
 * Links into the public docs (apps/site). PLACEHOLDER domain, the same one apps/site/src/config.ts uses until
 * the real address exists; change both together.
 */
export const DOCS_URL = "https://octavo.example/docs";

export const docsLink = (path: string) => `${DOCS_URL}/${path.replace(/^\/+/, "")}`;
