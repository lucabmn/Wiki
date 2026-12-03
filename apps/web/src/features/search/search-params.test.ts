import { describe, expect, it } from "vite-plus/test";
import { validateSearchParams } from "./search-params.ts";

describe("search params", () => {
  it("keeps known scopes and drops unknown ones", () => {
    expect(validateSearchParams({ q: "rota", scope: "memory" })).toEqual({ q: "rota", scope: "memory" });
    expect(validateSearchParams({ q: "rota", scope: "everyone" })).toEqual({ q: "rota" });
  });

  it("keeps a space filter only for the shared wiki", () => {
    expect(validateSearchParams({ space: "s1" })).toEqual({ space: "s1" });
    expect(validateSearchParams({ scope: "wiki", space: "s1" })).toEqual({ scope: "wiki", space: "s1" });
    expect(validateSearchParams({ scope: "private", space: "s1" })).toEqual({ scope: "private" });
  });
});
