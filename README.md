# Flux

Flux is a personal AI workspace. You give it a goal, a small team of AI helpers works on it in one conversation you can watch, and you get back a result with proof of how it was checked. It works in a safe copy, asks before anything risky, and offers Undo.

Built for a personal agent harness hackathon (target: ready by Jan 8, 2027, on Mac and Windows).

## What is in this repo

| Path | What it is |
| --- | --- |
| `server/` | Node workspace server (Express). Start point: `server/workspace.js` |
| `app/`, `web/` | Browser UI (React + Vite, plus plain web pages) |
| `desk/` | Python side: local job runner, built-in tools, and an invented demo world in `desk/demo-data/` (all made-up sample data) |
| `mac/` | Native Mac launcher (Swift) |
| `test/` | Test suites (`npm test`) |
| `docs/` | Plans and specs, see below |

## Docs

- `docs/Flux-Plain-English-Spec.md`: start here. What Flux is, the five milestones, the file-safety rules, and where things stand.
- `docs/Flux-Technical-Spec.md`: the full spec as actually followed, with sources.
- `docs/Flux-V2-Plan.md`: the master build plan (Dec 12, 2026).
- `docs/Flux-North-Star.md`: the long-term vision.
- `docs/USER-GUIDE.md`: the in-app user guide for this build.

Some docs link to private claude.ai pages that only the owner can open. The repo copies above are the readable versions.

## Which version this is

- `main` is **build 68**, the last build that passed independent review. It was never installed and has a known flaw with questions about files.
- Branch `build-77-held` is the newest work (build 77). Builds 69 to 77 are held: not accepted yet. It changes 9 files on top of 68.
- The installed app on the owner's Mac is the older build 55.

## Run it locally

Needs Node 20 or newer.

```bash
npm install
npm run dev
```

Tests: `npm test` (or `npm run test:foundation` for the core set).

Optional AI providers are configured inside the app. Keys live only in a local, git-ignored folder and are never committed.

## Left out on purpose

Packaged apps, bundled Node runtime, `node_modules`, build output, review kits, test receipts and any local profiles or logins.
