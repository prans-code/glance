# Glance

A calm two-row strip above the Claude Code message box, built as a Claude Code mod (an add-on loaded from a folder).

![status: personal tool](https://img.shields.io/badge/status-personal%20tool-blue)

## What it shows

- **Usage in plain words:** how much of your session and weekly limits are used, and when they reset.
- **Model router that says why:** a small, fast model (Haiku) reads each message and suggests the model and effort it needs (Auto / Opus / Sonnet / Haiku / Off), with its reason. A **Step up** button raises it when you disagree.
- **Learns from you:** Step-ups, manual model changes and skill picks are remembered, with a weekly self-check against its own mistakes.
- **Advisor selector, fresh-start advice and matching skills** for the message you are writing.
- **Agents:** a row for each helper agent while it runs, with its model and size.
- **Current state:** the project's "where we left off" note, with Update and Wrap up buttons.

## Install

1. Clone this repository anywhere, for example `~/mods/glance`.
2. Add that folder to `CLAUDE_CODE_PLUGIN_DIRS` in your Claude Code `settings.json`.
3. Start a new Claude Code session.

Mods use Claude Code's early-access plugin API, so a Claude Code update can break things.

## Tests

`hooks/register.test.tsx` holds the automated tests for the strip and the router.

## Licence

MIT, see [LICENSE](LICENSE).
