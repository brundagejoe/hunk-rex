import { execFile, spawn } from "node:child_process";
import { realpathSync } from "node:fs";
import { basename } from "node:path";

export const AGENT_NAMES: Record<string, string> = {
  "claude-code": "Claude Code",
  codex: "Codex",
};

const AGENT_BINARIES: Record<string, string> = {
  claude: "claude-code",
  codex: "codex",
};

interface StatusRecord {
  state: string;
  effective_app?: string;
  owner?: { pid: number; name: string } | null;
}

interface ProcessInfo {
  pid: number;
  name?: string;
  argv0?: string;
  invoked_path?: string;
  path?: string;
  cwd?: string;
}

interface BlockSummary {
  block_id: string;
  window_id?: string;
}

export interface AgentPane {
  blockId: string;
  app: string;
  state: string;
  cwd?: string;
  sameWindow: boolean;
  inRepo: boolean;
}

function rex(args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile("rex", args, { timeout: 5000 }, (error, stdout, stderr) => {
      if (error) reject(new Error(stderr.trim() || error.message));
      else resolve(stdout);
    });
  });
}

async function rexJson<T>(args: string[]): Promise<T> {
  return JSON.parse(await rex(args)) as T;
}

function canonical(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

function within(child: string, parent: string): boolean {
  return child === parent || child.startsWith(`${parent}/`);
}

/**
 * Which agent, if any, is the foreground program in a pane.
 *
 * Rex keeps status records after the program that sent them exits, so a record
 * only counts when the process that sent it is still in the foreground.
 */
export function detectAgent(
  records: readonly StatusRecord[],
  foreground: ProcessInfo | null | undefined,
): { app: string; state: string } | null {
  if (!foreground) return null;

  const record = records.find(
    (r) => r.effective_app && r.effective_app in AGENT_NAMES && r.owner?.pid === foreground.pid,
  );
  if (record?.effective_app) return { app: record.effective_app, state: record.state };

  for (const name of [foreground.argv0, foreground.invoked_path && basename(foreground.invoked_path), foreground.name]) {
    const app = name ? AGENT_BINARIES[name] : undefined;
    if (app) return { app, state: "unknown" };
  }
  return null;
}

export class Rex {
  readonly sessionId: string;
  readonly blockId: string;

  constructor(sessionId: string, blockId: string) {
    this.sessionId = sessionId;
    this.blockId = blockId;
  }

  static fromEnv(env = process.env): Rex | null {
    if (!env.REX_SESSION || !env.REX_BLOCK) return null;
    return new Rex(env.REX_SESSION, env.REX_BLOCK);
  }

  async inspectPane(blockId: string): Promise<{ app: string; state: string; cwd?: string } | null> {
    const [status, proc] = await Promise.all([
      rexJson<{ records: StatusRecord[] }>(["block", "call", "-b", blockId, "program_status"]),
      rexJson<{ foreground: ProcessInfo | null }>(["block", "call", "-b", blockId, "process"]),
    ]);
    const agent = detectAgent(status.records, proc.foreground);
    return agent && { ...agent, cwd: proc.foreground?.cwd };
  }

  /** Agent panes in this Rex session, nearest first: same window, then working in the reviewed repo. */
  async findAgentPanes(repoRoot: string): Promise<AgentPane[]> {
    const [self, listing] = await Promise.all([
      rexJson<{ block: BlockSummary }>(["block", "inspect", this.blockId, "--json"]),
      rexJson<{ blocks: BlockSummary[] }>(["block", "ls", "-s", this.sessionId, "--json", "--short=false"]),
    ]);
    const root = canonical(repoRoot);

    const panes = await Promise.all(
      listing.blocks
        .filter((b) => b.block_id !== self.block.block_id)
        .map(async (b): Promise<AgentPane | null> => {
          const agent = await this.inspectPane(b.block_id).catch(() => null);
          if (!agent) return null;
          const cwd = agent.cwd && canonical(agent.cwd);
          return {
            blockId: b.block_id,
            app: agent.app,
            state: agent.state,
            cwd,
            sameWindow: b.window_id === self.block.window_id,
            inRepo: !!cwd && (within(cwd, root) || within(root, cwd)),
          };
        }),
    );

    return panes
      .filter((p): p is AgentPane => p !== null)
      .sort((a, b) => Number(b.sameWindow) - Number(a.sameWindow) || Number(b.inRepo) - Number(a.inRepo));
  }

  /** Type text into a pane as bracketed pastes, so its newlines don't submit the prompt. */
  async paste(blockId: string, text: string): Promise<void> {
    await this.send(blockId, pasteSegments(text).map((s) => `\x1b[200~${s}\x1b[201~`).join(""));
  }

  async pressEnter(blockId: string): Promise<void> {
    await this.send(blockId, "\r");
  }

  private send(blockId: string, data: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const child = spawn("rex", ["send", "-b", blockId], { stdio: ["pipe", "ignore", "pipe"] });
      let stderr = "";
      child.stderr.on("data", (chunk) => (stderr += chunk));
      child.on("error", reject);
      child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(stderr.trim() || `rex send exited ${code}`))));
      child.stdin.end(data);
    });
  }
}

const MAX_SEGMENT = 500;

/**
 * Split text into pastes small enough that agents show them as typed text.
 *
 * Claude Code folds a paste with three or more line breaks, or roughly 800
 * characters, into a "[Pasted text #1]" placeholder that hides the note. Each
 * segment carries at most one line break and MAX_SEGMENT characters.
 */
export function pasteSegments(text: string): string[] {
  const segments: string[] = [];
  text.split("\n").forEach((line, i) => {
    const prefix = i > 0 ? "\n" : "";
    if (line.length === 0) {
      segments.push(prefix);
      return;
    }
    for (let start = 0; start < line.length; start += MAX_SEGMENT) {
      segments.push((start === 0 ? prefix : "") + line.slice(start, start + MAX_SEGMENT));
    }
  });
  return segments.filter((s) => s.length > 0);
}

export function repoRootOf(cwd: string): Promise<string> {
  return new Promise((resolve) => {
    execFile("git", ["rev-parse", "--show-toplevel"], { cwd, timeout: 3000 }, (error, stdout) =>
      resolve(error ? cwd : stdout.trim() || cwd),
    );
  });
}
