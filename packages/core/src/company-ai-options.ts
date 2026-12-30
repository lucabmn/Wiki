/** Limits shared with the browser (no server imports here). */
export const MAX_ABOUT_CHARS = 3000;
export const MAX_RULES_CHARS = 3000;
export const MAX_GLOSSARY = 200;
export const MAX_TERM_CHARS = 80;
export const MAX_MEANING_CHARS = 400;

/** Agent Skills specification: name and description limits. */
export const MAX_SKILL_NAME = 64;
export const MAX_SKILL_DESCRIPTION = 1024;
export const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const MAX_SKILLS = 100;

export const REVIEW_INTERVALS = [3, 6, 12, 24] as const;

export const MAX_GAP_QUESTION = 300;
