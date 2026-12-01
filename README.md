# hunk-rex

A [Hunk](https://hunk.dev) extension that sends your review notes to the Claude Code or Codex pane next to you in Rex as you write them, instead of pulling them all in afterwards with `/hunk-review`.

Save a note on line 4 and this appears in the agent's prompt:

```
@src/cart.ts:4  `if (coupon == "HALF") sum = sum / 2;`
Use === here, and coupon codes should be case-insensitive
```

The `@path:line` is a file mention the agent opens itself. The quoted line lets it find the spot after line numbers shift.

## Modes

| Mode | What happens when you save a note |
| --- | --- |
| `stage` (default) | The note is typed into the agent's prompt. Notes pile up, along with any from [nvim-review](https://github.com/brundagejoe/nvim-review); press Enter in the agent pane when you're done reviewing. |
| `submit` | The note is typed and submitted, so the agent starts on it right away. |
| `off` | Nothing is sent. |

Editing a note sends an `(edited)` copy; deleting one sends `(withdrawn)`. Replies are labelled `(reply)`.

While the agent is waiting on you (a permission or question prompt), notes are held and sent once it's free, so typed text can never answer the prompt.

## Keys

| Key | Command | |
| --- | --- | --- |
| `L` | `hunk-rex.cycleMode` | Switch between stage, submit and off |
| `A` | `hunk-rex.sendAll` | Send every saved note at once, like `/hunk-review` |
| `P` | `hunk-rex.pickAgent` | Choose which agent pane to send to |

All three are also in Hunk's **Extensions** menu. Rebind them in `[keybindings]` by command id.

## Finding the agent pane

Hunk inherits `REX_BLOCK` from the pane it runs in. hunk-rex lists the other panes in the Rex session containing that block (or `REX_SESSION`, if set) and asks Rex about each one:

1. `rex block call -b <pane> program_status` — Claude Code reports itself as `claude-code` through Rex's OSC 7501 status. A record only counts if the process that sent it is still the pane's foreground process, since Rex keeps records after a program exits.
2. Otherwise `rex block call -b <pane> process` — a foreground program named `claude` or `codex` counts.

Panes in the same tab win, then panes whose working directory is in the repo under review. If that still leaves a tie, Hunk asks once and remembers the answer. The choice is re-checked before every send, so a closed or replaced agent is never typed into.

## Install

```sh
hunk extension install /Users/joebrundage/Documents/projects/hunk-rex
```

or try it for one run:

```sh
hunk diff --extension /Users/joebrundage/Documents/projects/hunk-rex
```

Set the starting mode in `~/.config/hunk/config.toml`:

```toml
[extension.hunk-rex]
mode = "stage"   # "stage" | "submit" | "off"
```

Outside Rex, hunk-rex shows a warning at startup and does nothing.

## Development

```sh
bun install
bun test
bunx tsc --noEmit -p .
```

`src/patch.ts` finds a line's text in a unified diff, `src/format.ts` turns a note into prompt text, and `src/rex.ts` finds agent panes and types into them. Notes are sent as bracketed pastes split into pieces with at most one line break and 500 characters each, because Claude Code hides larger pastes behind a `[Pasted text #1]` placeholder.
