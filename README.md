# Sage 🌱

Sage is a personal AI chatbot web app built to automate everyday tasks and work around the clock — Gmail, reminders and daily planning, GitHub and coding help, research, and general personal tasks.

## What v1 includes

- **Chat** — talk to Sage like a personal assistant
- **Think mode** — Sage reasons through a problem in steps first (the real question, constraints and unknowns, options and trade-offs, and where it might be wrong), then answers from that thinking; the reasoning is saved on the reply as a collapsible "Thought for Xs" panel
- **Research mode** — answers backed by live web sources
- **Delegate** — hand Sage background tasks that run while you do other things, with reports saved in Tasks
- **Plan** — reminders and a Plan-my-day builder
- **History** — past conversations, kept in one place
- **You** — Sage's name, tone, standing instructions, and memory notes

Sage pauses for approval before sending messages, spending money, deleting anything, or pushing code. It does not fake inbox, repo, or calendar data — connection and permission states are shown plainly.

## Design

A professional, clean interface: neutral surfaces, a muted sage-green accent, system typography, and plain panels and inputs that follow the user's light/dark system setting. The home screen leads with a greeting, a status summary, and the composer.

## Source layout

- `client/src/` — React interface (Chat, Tasks, Plan, You)
- `server/src/` — Sage's actions and database schema
- `drizzle/` — database migrations
- `space.json` — Muse Space metadata

Sage runs as a Muse Space. The `@hatch/space-sdk` package is provided by the Muse runtime, so this repository is a source snapshot rather than a standalone installable app for now. App data, build output, audit screenshots, and machine-local files are intentionally not included.

## Status

- v1 delivered and running as a Muse Space
- Professional clean UI delivered
- Think mode delivered
- Source code exported to this repo
- First live background Delegate run: pending

## Roadmap

- [ ] Run and verify the first live Delegate task
- [x] Export Sage's source code to this repository
- [ ] Refine the clean UI based on real-device feedback
- [ ] Expand automations (daily briefings, follow-ups, coding workflows)

## Notes

This is a public repository. No secrets, passwords, tokens, or private data belong here — ever.
