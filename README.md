# Flux · Build 79 preview · UNTESTED

**Mac-first source snapshot, December 17, 2026.** This branch has no verified launch, model run, safety results or independent acceptance. It is not a release. Use invented projects and disposable files only.

Flux is a workspace for working on a project with a small team of AI assistants. Write a task, choose which project details to include and review the proposed steps before starting. On this branch, the new home screen uses **Local only**. The server routes project model turns to LM Studio on the same Mac. Local model access starts off.

## Start from this source checkout

Use macOS, Node.js 24 or newer with built-in SQLite, and npm. From the repository root in a clean checkout with default environment settings, the intended steps are

```sh
npm ci
npm run build
npm start
```

Open [the local workspace](http://127.0.0.1:4893/) in your browser. The server prints its address. Stop the server with Control+C in the same terminal. These commands are **untested for this snapshot**. Installing dependencies requires registry access. The build creates the Studio assets used by the full workspace. The source server normally keeps local data in the ignored `data/` directory. Do not point it at an installed profile.

- **For chat**, use an existing local LM Studio server on port 1234 and one of the supported Qwen models listed in the [guide](docs/USER-GUIDE.md). Flux does not install models or fall back to an online provider.
- **For the packaged layout**, `launch.py` expects a sibling `Runtime/node`, a complete Workspace folder and built assets. That runtime is absent here. The Python launcher uses port 4879 and separate preview storage. The older `start.mjs` and native launcher are retained for historical context.
- **For file work**, read the [known limits](docs/Flux-Plain-English-Spec.md) first. The new chat page and the full workspace have different capabilities.

## What changed

| Area | Preview design |
| --- | --- |
| Project memory | Save a brief per project. Include it and earlier messages separately. An eligible resume can reuse only the unchanged, explicitly shared brief. |
| Setup | Check available memory, the local model list and loaded copies after opt-in. Show why a choice is held. |
| Routing | Suggest a model for each role, or pin one. Run local steps serially. A self-check earns no independent review. |
| Interface | Review the request, selected context and model choices before a run. Stop a task or return to its project. |

## Branch history and contents

`build-79-preview-untested` descends from `build-77-held` at `ca235c7`. Build 68 on `main` and the held Build 77 branch are historical baselines. Build 79 is a source snapshot label. The inherited package and native version numbers are separate. No installer or release accompanies this branch.

The application source comes from the Build 79 Mac preview. Internal review references in comments were removed. The public `test/` tree and test command remain from the parent branch. They do not represent Build 79 coverage. Private review cases, reports, local data, dependencies, runtimes and generated build output are excluded.

[User guide](docs/USER-GUIDE.md) · [Plain-English scope](docs/Flux-Plain-English-Spec.md) · [Technical notes](docs/Flux-Technical-Spec.md) · [Current plan](docs/Flux-V2-Plan.md) · [Longer-term vision](docs/Flux-North-Star.md)
