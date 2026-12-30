import { m } from "@octavo/i18n/messages";
import { MAX_FILES, type Problem } from "./types.ts";

const TEXTS: Record<Problem, () => string> = {
  unsupported: () => m.import_problem_unsupported(),
  legacy_word: () => m.import_problem_legacy_word(),
  too_large: () => m.import_problem_too_large(),
  total_too_large: () => m.import_problem_total_too_large(),
  too_many: () => m.import_problem_too_many({ max: MAX_FILES }),
  too_long: () => m.import_problem_too_long(),
  password: () => m.import_problem_password(),
  damaged: () => m.import_problem_damaged(),
  empty: () => m.import_problem_empty(),
  no_text: () => m.import_problem_no_text(),
  nothing_found: () => m.import_problem_nothing_found(),
};

export const problemText = (problem: Problem) => TEXTS[problem]();
