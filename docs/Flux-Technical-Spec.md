# Technical notes · Build 79 · UNTESTED

These notes describe the source on this branch. Runtime behavior, compatibility, memory estimates, privacy controls and file safety remain unverified.

## Entry points

| Path | Responsibility |
| --- | --- |
| `server/workspace.js` → `server/preview.js` → `server/index.js` | Starts the loopback workspace. The legacy engine is disabled. Project turns have a separate local adapter. |
| `web/local.html`, `web/local.js`, `web/local.css` | Mac setup, project brief, task preview and progress at `/`. |
| `web/index.html`, `web/room.js`, `web/workbench.js` | Full workspace, conversations, interruption review and protected file tasks. |
| `app/`, `vite.config.js` | React Studio source. The Vite build produces `dist/studio.js`. |
| `server/db.js`, `server/harness.js` | Local SQLite storage, projects, steps and per-project brief fields. |
| `server/room.js`, `server/continuation.js` | Preview approval, dispatch, saved replies and restart checkpoints. |
| `server/editScope.js`, `server/reviewCheck.js`, `server/vault.js`, `server/workbench.js` | Edit scope, target and content checks, private file copies, drafts, receipts and Undo. |

The [source launcher](../README.md) uses Node.js with built-in SQLite on port 4893 by default. Use a clean environment and a fresh data directory. The separate Python launcher requires the packaged layout. The inherited distribution launcher can reject the revised database schema. Native metadata describes an older packaging path.

## Local model access

`server/lmStudio.js` uses fixed loopback HTTP requests on port 1234. Setup reads `GET /api/v1/models` after opt-in. The adapter checks keys, sizes, format, current instances and context length. It expects a compatible local server without additional authentication configuration. It does not accept a user-supplied remote host.

Memory arithmetic uses bytes. The model budget is 65% of total RAM. Estimated use starts at 1.15 times file size plus 0.6 GiB, with 6 GiB extra for Coder and 12 GiB for the larger-context general model. The check reserves the greater of 3 GiB and 4% of RAM and pauses above 20 GiB of swap. It accounts for reported loaded instances and limits large model concurrency. These constants are engineering estimates. Other applications can change memory pressure between readings.

When no other large model is loaded, an approved turn can invoke the existing LM Studio loader for an eligible installed model using a temporary identifier and idle timeout. The adapter requests 65,536 tokens for Coder and 262,144 for the general profile. It sends a non-streaming request to `/v1/chat/completions`. Cleanup targets the temporary instance by ID via `/api/v1/models/unload`. An interruption can leave an instance until its timer expires. Other applications’ instances are outside Flux’s ownership.

`server/roster.js` assigns role preferences from the task and eligible models. A single fit can cover all roles. A pin narrows the choice. Changes after preview require review again. `server/pace.js` compares model size and a description of the installed variant. The description cannot prove binary identity or establish independent reviewer credit. Review claims are constrained by `server/reviewPolicy.js`.

## Project context and confirmation

- The brief API reads and updates `/api/projects/:id/brief`. Project goal, confirmed progress and the first open step are reused. The brief table stores corrections, decisions and scope. The editor rejects stale revisions.
- A fresh plan needs the history gate, explicit brief sharing and the current revision. The earlier-message selection is independent. The privacy filter runs on the brief. Project model prompts exclude the global facts table.
- A confirmed local chat can save its brief choices and a fingerprint bound to the conversation, project, original run, policy, input context and brief. Resume reconstructs approved history and completed replies, compares the saved choices, rereads the same project and rejects a mismatch. No brief text is stored in that checkpoint. Prior decisions are background only.
- The resume preview still requires a fresh confirmation. File assignments, new retries and alternate drafts cannot borrow the brief through that mechanism. Older checkpoints cannot infer consent from a message count.
- Preview tokens are single-use and time-limited. The code rechecks project state, settings and the selected model before dispatch. File assignments have additional target and version checks.

## Scope of the public source

This snapshot includes application code, configuration needed to build it, and public documentation. Some legacy components remain from the parent branch, including the public test tree and test command. Private evaluation material was omitted. Neither those inherited files nor earlier results verify this code. See [known holds](Flux-Plain-English-Spec.md).
