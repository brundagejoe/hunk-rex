import { expect, test } from "bun:test";
import { formatNote, reference } from "../src/format.ts";

const line4 = { filePath: "src/cart.ts", side: "new" as const, line: 4, newRange: [4, 4] as const };

test("a new-side note references the line and quotes it", () => {
  expect(
    formatNote({ anchor: line4, kind: "new", body: "Use === here", quote: `  if (coupon == "HALF") sum = sum / 2;` }),
  ).toBe('@src/cart.ts:4  `if (coupon == "HALF") sum = sum / 2;`\nUse === here');
});

test("a range references the span and skips the quote", () => {
  const anchor = { filePath: "src/cart.ts", side: "new" as const, line: 1, newRange: [1, 7] as const };
  expect(formatNote({ anchor, kind: "new", body: "Add a test", quote: "ignored" })).toBe("@src/cart.ts:1-7\nAdd a test");
});

test("an old-side note says the line was removed", () => {
  expect(reference({ filePath: "a.ts", side: "old", line: 4, oldRange: [4, 4] })).toBe("@a.ts (removed line 4)");
  expect(reference({ filePath: "a.ts", side: "old", line: 4, oldRange: [4, 6] })).toBe("@a.ts (removed lines 4-6)");
});

test("labels replies, edits and withdrawals", () => {
  expect(formatNote({ anchor: line4, kind: "reply", body: "also this" })).toBe("(reply) @src/cart.ts:4\nalso this");
  expect(formatNote({ anchor: line4, kind: "edited", body: "new text" })).toBe("(edited) @src/cart.ts:4\nnew text");
  expect(formatNote({ anchor: line4, kind: "withdrawn", body: "" })).toBe(
    "(withdrawn) @src/cart.ts:4\nIgnore my earlier comment here.",
  );
});

test("quotes containing backticks use double backticks", () => {
  expect(formatNote({ anchor: line4, kind: "new", body: "x", quote: "const s = `hi`;" })).toBe(
    "@src/cart.ts:4  `` const s = `hi`; ``\nx",
  );
});

test("long quotes are shortened", () => {
  const out = formatNote({ anchor: line4, kind: "new", body: "x", quote: "a".repeat(300) });
  expect(out.split("\n")[0].length).toBeLessThan(150);
  expect(out).toContain("…");
});
