import { describe, expect, it } from "vite-plus/test";
import { addDays, nextMonday } from "./days.ts";
import { groupOf, groupTasks } from "./group.ts";

describe("task groups", () => {
  // A Wednesday.
  const today = "2026-12-30";

  it("sort days by the reader's week, which ends on Sunday", () => {
    expect(groupOf("2026-12-29", today)).toBe("overdue");
    expect(groupOf(today, today)).toBe("today");
    expect(groupOf("2027-01-03", today)).toBe("week");
    expect(groupOf("2027-01-04", today)).toBe("later");
    expect(groupOf(null, today)).toBe("none");
  });

  it("have nothing left for this week on a Sunday", () => {
    expect(groupOf("2027-01-04", "2027-01-03")).toBe("later");
    expect(nextMonday("2027-01-03")).toBe("2027-01-04");
    expect(nextMonday("2027-01-04")).toBe("2027-01-11");
  });

  it("keep the order and leave empty groups out", () => {
    const tasks = [{ dueOn: null }, { dueOn: addDays(today, 30) }, { dueOn: addDays(today, -1) }];
    expect(groupTasks(tasks, today).map((g) => g.group)).toEqual(["overdue", "later", "none"]);
  });
});
