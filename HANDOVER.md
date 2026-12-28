# Handover

What this project is, how it fits together and what to watch for. Last updated 29 December 2026.

## In one paragraph

Glance is a personal add-on for Claude Code that draws a strip above the message box. It shows how much of the usage limits is left, picks a model for each message and says why, and suggests skills. It has no server and no build step: Claude Code loads the folder directly. The [README](README.md) covers the features and how to install it.

## Where things are

| Part | What it does |
|---|---|
| `.claude-plugin/plugin.json` | Name, version and description |
| `hooks/hooks.json` | Tells Claude Code which file to load |
| `hooks/register.tsx` | All the code |
| `hooks/register.test.tsx` | The automated tests |
| `types/index.d.ts` | The shapes of the data Glance keeps |

## How `register.tsx` is laid out

From top to bottom: usage, the router's rules (`route`), the advisor, the judge that rates each message, lessons, the weekly self-check, the Fable check, advice, skill matching, the "Current state" note, and drawing. `register` at the end connects all of it to Claude Code's events.

- **Choosing a model:** on Auto, a short Haiku call rates the message when a turn starts. Plain greetings and thanks skip it, and so does a forced or paused router. If Haiku does not answer, simple word rules do. `route` turns the rating into a model and effort, which then apply to every step of that turn.
- **To change what each kind of task gets,** edit `PICK`. To change how messages are rated, edit `JUDGE_SYSTEM`.

## What it keeps

Settings and lessons are saved in Claude Code's own store on the user's computer, not in this folder. A lesson holds up to 300 characters of the message it came from, and at most 40 lessons are kept. On Auto, rating a message sends it, with some of the recent chat, to Haiku through the user's own Claude account. Once a week, the self-check sends the saved lessons the same way, without any chat.

## Making a change

1. Edit `hooks/register.tsx`, and `types/index.d.ts` if the shape of saved data changes.
2. Run `claude plugin test <path to this folder>`.
3. Start a new Claude Code session to see the change.
4. Raise `version` in `plugin.json` for a release.

## Known limits and open items

- It uses Claude Code's early-access plugin API, so an update can break it. Run the tests after updating Claude Code.
- The "Current state" note works only on Windows, because the path to `CLAUDE.md` is built with a backslash (`refreshNote`).
- The README says the advisor on Auto helps with hard work. Since 20 December 2026 Glance no longer switches the advisor for each message: it stays as last set.
- `tsconfig.json` points to a types folder that is not in this repository, so an editor may show type errors in a fresh copy.
- Nothing runs the tests automatically on GitHub.
