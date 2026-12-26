# Repository Guide for Coding Agents

## Light Speed Tycoon (`light-speed-tycoon/`)

### Character Voices & Copywriting
Before writing or editing **any** player-facing text, dialogue, alerts, tooltips, panel copy, or onboarding text in Light Speed Tycoon, read:
- **[`docs/light-speed-tycoon/voices.md`](docs/light-speed-tycoon/voices.md)** — Archetypal voices, pun/dad-joke lanes, perspective rules, cast ownership, and enforced word/character/jargon test guardrails for all seven characters (**Juno Trench**, **Penny Ledger**, **Sterling Vault**, **Gus Hoist**, **Belle Ringer**, **Preston**, **Rex Coax**).
- **[`docs/light-speed-tycoon/characters.md`](docs/light-speed-tycoon/characters.md)** — Visual character sheets and portrait art prompts.

Key non-negotiables:
- **Pure US English** everywhere (`gray`, `canceled`, `pricier`, `check`, `barely`).
- **Keep real telecom jargon** (`CO`, `OLT`, `PON`, `splitter`, `passing`, `strand`, `make-ready`, `bore`, `drop`, `ONT`, `demarc`, `OSP`) and keep the Field Glossary (`src/ui/glossary.ts`) inviting and accurate.
- **Short, warm, witty, job-specific puns**—never bloated, never obscuring numbers, and drop the jokes on `alarmed` emergencies.
- **Always run verification** after copy or UI edits: `npm run typecheck`, `npm run build`, unit tests (`npx vitest run --exclude 'src/sim/tuning/**'`), and Playwright E2E specs in `light-speed-tycoon/e2e/`.
