import type { Side } from "./patch.ts";

export interface Anchor {
  filePath: string;
  side: Side;
  line: number;
  oldRange?: readonly [number, number];
  newRange?: readonly [number, number];
}

export type NoteKind = "new" | "reply" | "edited" | "withdrawn";

export interface FormattedNote {
  anchor: Anchor;
  kind: NoteKind;
  body: string;
  /** The anchored line's text, quoted so the agent can find it after line numbers shift. */
  quote?: string;
}

const MAX_QUOTE = 120;

const LABELS: Record<NoteKind, string> = {
  new: "",
  reply: "(reply) ",
  edited: "(edited) ",
  withdrawn: "(withdrawn) ",
};

export function range(anchor: Anchor): readonly [number, number] {
  const r = anchor.side === "new" ? anchor.newRange : anchor.oldRange;
  return r ?? [anchor.line, anchor.line];
}

export function reference(anchor: Anchor): string {
  const [start, end] = range(anchor);
  const span = start === end ? `${start}` : `${start}-${end}`;
  if (anchor.side === "new") return `@${anchor.filePath}:${span}`;
  return `@${anchor.filePath} (removed line${start === end ? "" : "s"} ${span})`;
}

function inlineCode(text: string): string {
  let trimmed = text.trim();
  if (trimmed.length > MAX_QUOTE) trimmed = `${trimmed.slice(0, MAX_QUOTE - 1)}…`;
  return trimmed.includes("`") ? `\`\` ${trimmed} \`\`` : `\`${trimmed}\``;
}

export function formatNote(note: FormattedNote): string {
  const [start, end] = range(note.anchor);
  const quote = start === end && note.quote?.trim() ? `  ${inlineCode(note.quote)}` : "";
  const head = `${LABELS[note.kind]}${reference(note.anchor)}${quote}`;
  const body = note.kind === "withdrawn" ? "Ignore my earlier comment here." : note.body.trim();
  return `${head}\n${body}`;
}
