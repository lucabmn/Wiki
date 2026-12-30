import { describe, expect, it } from "vite-plus/test";
import { mentionAt, toBody, toDraft } from "./mentions.ts";

const mara = { id: "u1", name: "Mara Lindqvist" };
const maraShort = { id: "u2", name: "Mara" };

describe("people in a comment draft", () => {
  it("show as names while writing and are stored with their ids", () => {
    const body = "Ask [@Mara Lindqvist](/people/u1), not [@Mara](/people/u2).";
    const draft = toDraft(body);
    expect(draft).toEqual({ text: "Ask @Mara Lindqvist, not @Mara.", people: [mara, maraShort] });
    expect(toBody(draft)).toBe(body);
  });

  it("are only the ones that were picked, spelled as picked", () => {
    expect(toBody({ text: "@Jonas and @Marathon", people: [maraShort] })).toBe("@Jonas and @Marathon");
    expect(toBody({ text: "@Mara", people: [] })).toBe("@Mara");
    expect(toBody({ text: "@Mara Lind", people: [mara] })).toBe("@Mara Lind");
  });

  it("are looked up while the word behind @ is being typed", () => {
    expect(mentionAt("Hi @ma", 6)).toEqual({ start: 3, query: "ma" });
    expect(mentionAt("@", 1)).toEqual({ start: 0, query: "" });
    expect(mentionAt("Hi @ma there", 12)).toBeNull();
    expect(mentionAt("mail@example", 12)).toBeNull();
  });
});
