export type Side = "old" | "new";

const HUNK_HEADER = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

/** The text of one old- or new-side line in a unified diff, if the diff shows it. */
export function lineText(patch: string, side: Side, line: number): string | undefined {
  let oldNo = 0;
  let newNo = 0;
  let inHunk = false;

  for (const raw of patch.split("\n")) {
    const header = HUNK_HEADER.exec(raw);
    if (header) {
      oldNo = Number(header[1]);
      newNo = Number(header[2]);
      inHunk = true;
      continue;
    }
    if (!inHunk) continue;

    const tag = raw[0];
    const text = raw.slice(1);
    if (tag === " ") {
      if ((side === "old" && oldNo === line) || (side === "new" && newNo === line)) return text;
      oldNo++;
      newNo++;
    } else if (tag === "-") {
      if (side === "old" && oldNo === line) return text;
      oldNo++;
    } else if (tag === "+") {
      if (side === "new" && newNo === line) return text;
      newNo++;
    } else if (tag !== "\\") {
      inHunk = false;
    }
  }
  return undefined;
}
