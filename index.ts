import type {
  ExtensionChangeset,
  ExtensionContext,
  ExtensionDialogs,
  ExtensionReviewSnapshotNote,
  ExtensionStatusLineControls,
  HunkExtensionAPI,
} from "hunkdiff/extension";
import { type Anchor, type NoteKind, formatNote, range } from "./src/format.ts";
import { lineText } from "./src/patch.ts";
import { AGENT_NAMES, type AgentPane, Rex, forgetPaste, promptHasNotes, rememberPaste, repoRootOf } from "./src/rex.ts";

type Mode = "stage" | "submit" | "off";
const MODES: readonly Mode[] = ["stage", "submit", "off"];

type Ctx = ExtensionContext & { dialogs: ExtensionDialogs; statusLine: ExtensionStatusLineControls };

const SUBMIT_DELAY_MS = 150;
const BLOCKED_POLL_MS = 2000;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export default function (hunk: HunkExtensionAPI) {
  const rex = Rex.fromEnv();
  let mode: Mode = MODES.includes(hunk.config.mode as Mode) ? (hunk.config.mode as Mode) : "stage";
  let repoRoot: string | null = null;
  let target: AgentPane | null = null;
  let staged = 0;
  let queue: Promise<void> = Promise.resolve();
  const pending: string[] = [];
  let pendingTimer: ReturnType<typeof setInterval> | null = null;
  const patches = new Map<string, string>();
  const sent = new Map<string, { anchor: Anchor; body: string }>();

  function rememberPatches(changeset: ExtensionChangeset) {
    patches.clear();
    for (const file of changeset.files) patches.set(file.path, file.patch);
  }

  function quoteFor(anchor: Anchor): string | undefined {
    const patch = patches.get(anchor.filePath);
    return patch === undefined ? undefined : lineText(patch, anchor.side, range(anchor)[0]);
  }

  function render(anchor: Anchor, kind: NoteKind, body: string): string {
    return formatNote({ anchor, kind, body, quote: quoteFor(anchor) });
  }

  function showStatus(ctx: Ctx) {
    if (mode === "off") {
      ctx.statusLine.set({ id: "target", spans: [{ text: "hunk-rex off", tone: "muted" }] });
      return;
    }
    if (!target) {
      ctx.statusLine.clear("target");
      return;
    }
    const detail =
      pending.length > 0
        ? ` · ${pending.length} pending (agent is waiting on you)`
        : mode === "submit"
          ? " · submitting each note"
          : staged > 0
            ? ` · ${staged} staged, press Enter there to send`
            : " · staging notes";
    ctx.statusLine.set({
      id: "target",
      spans: [
        { text: `→ ${AGENT_NAMES[target.app] ?? target.app}`, tone: "accent" },
        { text: detail, tone: "muted" },
      ],
    });
  }

  function paneLabel(pane: AgentPane): string {
    const where = pane.cwd ? pane.cwd.replace(process.env.HOME ?? "\0", "~") : pane.blockId;
    const tags = [pane.sameWindow ? "this tab" : "other tab", pane.state !== "unknown" ? pane.state : ""].filter(Boolean);
    return `${AGENT_NAMES[pane.app] ?? pane.app} — ${where} (${tags.join(", ")})`;
  }

  async function choosePane(ctx: Ctx, alwaysAsk: boolean): Promise<AgentPane | null> {
    if (!rex) return null;
    repoRoot ??= await repoRootOf(ctx.cwd);
    const panes = await rex.findAgentPanes(repoRoot);
    if (panes.length === 0) {
      ctx.notify("hunk-rex: no Claude Code or Codex pane in this Rex session", "warning");
      return null;
    }
    const best = panes.filter((p) => p.sameWindow === panes[0].sameWindow && p.inRepo === panes[0].inRepo);
    if (best.length === 1 && !alwaysAsk) return best[0];

    const options = (alwaysAsk ? panes : best).map((p) => ({ pane: p, label: paneLabel(p) }));
    const picked = await ctx.dialogs.select({ title: "Send review notes to which agent?", options: options.map((o) => o.label) });
    return options.find((o) => o.label === picked)?.pane ?? null;
  }

  /** The agent pane to send to, re-checked each time so a closed or replaced agent isn't typed into. */
  async function resolveTarget(ctx: Ctx): Promise<AgentPane | null> {
    if (target && rex) {
      const current = await rex.inspectPane(target.blockId).catch(() => null);
      if (current?.app === target.app) {
        if (current.statusAt !== target.statusAt) staged = 0;
        target = { ...target, state: current.state, statusAt: current.statusAt };
        return target;
      }
      target = null;
      staged = 0;
    }
    target = await choosePane(ctx, false);
    return target;
  }

  async function writeToAgent(ctx: Ctx, pane: AgentPane, text: string) {
    if (!rex) return;
    const separator = mode === "stage" && promptHasNotes(pane) ? "\n\n" : "";
    await rex.paste(pane.blockId, separator + text);
    if (mode === "submit") {
      await sleep(SUBMIT_DELAY_MS);
      await rex.pressEnter(pane.blockId);
      forgetPaste(pane);
    } else {
      staged++;
      rememberPaste(pane);
    }
  }

  function stopPendingTimer() {
    if (pendingTimer) clearInterval(pendingTimer);
    pendingTimer = null;
  }

  function enqueue(ctx: Ctx, work: () => Promise<void>) {
    queue = queue.then(work).catch((error: unknown) => {
      ctx.notify(`hunk-rex: ${error instanceof Error ? error.message : String(error)}`, "error");
    });
  }

  /**
   * Hold notes while the agent shows a permission or question prompt: typed text
   * there could pick an option, and Enter could approve one.
   */
  function flush(ctx: Ctx) {
    enqueue(ctx, async () => {
      if (pending.length === 0 || mode === "off") return;
      const pane = await resolveTarget(ctx);
      if (!pane) return;
      if (pane.state === "blocked") {
        pendingTimer ??= setInterval(() => flush(ctx), BLOCKED_POLL_MS);
        showStatus(ctx);
        return;
      }
      stopPendingTimer();
      while (pending.length > 0) await writeToAgent(ctx, pane, pending.shift()!);
      showStatus(ctx);
    });
  }

  function deliver(ctx: Ctx, text: string) {
    if (!rex || mode === "off") return;
    pending.push(text);
    flush(ctx);
  }

  function anchorFromSnapshot(note: ExtensionReviewSnapshotNote, path: string): Anchor {
    const { oldRange, newRange, preferred } = note.anchor;
    const side = preferred?.side ?? (newRange ? "new" : "old");
    const line = preferred?.line ?? (side === "new" ? newRange?.[0] : oldRange?.[0]) ?? 1;
    return { filePath: path, side, line, oldRange, newRange };
  }

  hunk.on("startup", async (_event, ctx) => {
    if (!rex) {
      ctx.notify("hunk-rex: not running inside Rex, so notes won't be sent to an agent", "warning");
      return;
    }
    repoRoot = await repoRootOf(ctx.cwd);
    showStatus(ctx);
  });

  hunk.on("changeset_loaded", ({ changeset }) => rememberPatches(changeset));
  hunk.on("session_reload", ({ changeset }) => rememberPatches(changeset));

  hunk.on("note_created", ({ note }, ctx) => {
    if (note.draft) return;
    const anchor: Anchor = {
      filePath: note.filePath,
      side: note.side,
      line: note.line,
      oldRange: note.oldRange,
      newRange: note.newRange,
    };
    sent.set(note.id, { anchor, body: note.body });
    deliver(ctx, render(anchor, note.parentId ? "reply" : "new", note.body));
  });

  hunk.on("note_changed", ({ kind, note }, ctx) => {
    if (note.source !== "user") return;
    const previous = sent.get(note.id);
    if (!previous) return;
    if (kind === "removed") {
      sent.delete(note.id);
      deliver(ctx, render(previous.anchor, "withdrawn", ""));
    } else if (kind === "updated" && note.summary.trim() !== previous.body.trim()) {
      sent.set(note.id, { ...previous, body: note.summary });
      deliver(ctx, render(previous.anchor, "edited", note.summary));
    }
  });

  hunk.on("shutdown", () => stopPendingTimer());

  hunk.registerCommand({ id: "sendAll", title: "hunk-rex: send every review note to the agent", key: "A" }, (ctx) => {
    const snapshot = ctx.review.snapshot();
    if (!snapshot) return;
    const paths = new Map(snapshot.files.map((f) => [f.fileKey, f.path]));
    const notes = snapshot.notes.filter((n) => n.source === "user" && n.resolution !== "orphaned");
    if (notes.length === 0) {
      ctx.notify("hunk-rex: no review notes to send");
      return;
    }
    const text = notes
      .map((n) => {
        const anchor = anchorFromSnapshot(n, paths.get(n.fileKey) ?? n.fileKey);
        sent.set(n.id, { anchor, body: n.summary });
        return render(anchor, n.parentId ? "reply" : "new", n.summary);
      })
      .join("\n\n");
    if (mode === "off") mode = "stage";
    deliver(ctx, text);
  });

  hunk.registerCommand({ id: "cycleMode", title: "hunk-rex: switch between stage, submit and off", key: "L" }, (ctx) => {
    mode = MODES[(MODES.indexOf(mode) + 1) % MODES.length];
    staged = 0;
    ctx.notify(
      mode === "stage"
        ? "hunk-rex: notes are typed into the agent's prompt; you press Enter"
        : mode === "submit"
          ? "hunk-rex: each note is submitted to the agent as you save it"
          : "hunk-rex: off",
    );
    showStatus(ctx);
    if (mode !== "off" && pending.length > 0) flush(ctx);
  });

  hunk.registerCommand({ id: "pickAgent", title: "hunk-rex: choose the agent pane", key: "P" }, (ctx) => {
    enqueue(ctx, async () => {
      const pane = await choosePane(ctx, true);
      if (!pane) return;
      target = pane;
      staged = 0;
      showStatus(ctx);
      ctx.notify(`hunk-rex: sending to ${paneLabel(pane)}`);
    });
  });
}
