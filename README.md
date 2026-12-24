# Glance

A calm two-row strip above the Claude Code message box, built as a Claude Code mod (an add-on loaded from a folder).

![status: personal tool](https://img.shields.io/badge/status-personal%20tool-blue)

## What it shows

- **Usage in plain words:** how much of your session and weekly limits are used, and when they reset.
- **Model router that says why:** a small, fast model (Haiku) reads each message, then sets the model and effort for that reply, and shows its reason. Choose Auto, force Opus, Sonnet or Haiku, or turn it Off. A **Fable** button appears when your account can use Fable (checked with one tiny call a day). **Step up** makes the next reply one level stronger, and a tally shows which models answered this session.
- **Learns from you:** Step-ups, forcing a model just after an Auto pick, real complaints ("that's not what I asked"; flaky retries like "try again" after a timeout are ignored) and the skills you pick are saved as lessons on your computer. Similar lessons guide later judgements at no extra call. The **Learned** list lets you delete any lesson or switch to learning silently, and a weekly self-check scores the router on your lessons.
- **Advisor selector** (Auto / Off / Opus / Fable) for Claude Code's `/advisor`, shown only where that command exists. On Auto, an Opus advisor helps with hard work done by a lighter model.
- **Fresh-start advice and matching skills** for the message you are writing. Slim line, pop-out window and Browse skills sit behind the **⋯** button.
- **Agents:** a row for each helper agent while it runs, with its model and size.
- **Current state:** the project's "where we left off" note, with Update and Wrap up buttons.

## Install

1. Clone this repository anywhere, for example `~/mods/glance`.
2. Add that folder to `CLAUDE_CODE_PLUGIN_DIRS` in your Claude Code `settings.json`.
3. Start a new Claude Code session.

Mods use Claude Code's early-access plugin API, so a Claude Code update can break things.

## Tests

`hooks/register.test.tsx` holds the automated tests for the strip, the router, the advisor and learning. Run them with `claude plugin test <path to this folder>`.

## Licence

All rights reserved. You may read the code and run an unmodified copy for your own personal use, but not copy, change or redistribute it. See [LICENSE](LICENSE).
