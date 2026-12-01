import { expect, test } from "bun:test";
import { Rex, detectAgent, pasteSegments } from "../src/rex.ts";

const claudeProcess = {
  pid: 18674,
  name: "2.1.325",
  argv0: "claude",
  invoked_path: "/Users/me/.local/bin/claude",
  cwd: "/repo",
};

test("trusts a status record sent by the foreground process", () => {
  const records = [{ state: "working", effective_app: "claude-code", owner: { pid: 18674, name: "2.1.325" } }];
  expect(detectAgent(records, claudeProcess)).toEqual({ app: "claude-code", state: "working" });
});

test("ignores a status record left behind by a process that exited", () => {
  const records = [{ state: "idle", effective_app: "claude-code", owner: { pid: 1, name: "old" } }];
  expect(detectAgent(records, { pid: 2, name: "zsh", argv0: "-zsh" })).toBeNull();
});

test("falls back to the foreground program's name", () => {
  expect(detectAgent([], claudeProcess)).toEqual({ app: "claude-code", state: "unknown" });
  expect(detectAgent([], { pid: 3, name: "codex", argv0: "codex" })).toEqual({ app: "codex", state: "unknown" });
});

test("a plain shell is not an agent", () => {
  expect(detectAgent([], { pid: 4, name: "zsh", argv0: "-zsh" })).toBeNull();
  expect(detectAgent([], null)).toBeNull();
});

test("paste segments carry at most one line break each", () => {
  const segments = pasteSegments("\n\n@src/cart.ts:5  `x`\nfirst line\nsecond line");
  expect(segments.join("")).toBe("\n\n@src/cart.ts:5  `x`\nfirst line\nsecond line");
  for (const s of segments) expect(s.split("\n").length - 1).toBeLessThanOrEqual(1);
});

test("long lines are split into short pastes", () => {
  const long = "word ".repeat(300);
  const segments = pasteSegments(long);
  expect(segments.join("")).toBe(long);
  for (const s of segments) expect(s.length).toBeLessThanOrEqual(500);
});

test("finds the session from REX_BLOCK when REX_SESSION isn't set", () => {
  const rex = Rex.fromEnv({ REX_BLOCK: "block:1" });
  expect(rex?.sessionId).toBe("block:1");
  expect(rex?.blockId).toBe("block:1");
});
