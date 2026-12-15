# Flux technical spec (as actually followed)

Dec 15, 2026 · @Navi

## Where the spec actually lives

There is one written master spec: **Flux-V2-Plan.md**, written by Codex on Dec 12, 2026. Everything since then (builds 56 to 77) has been steered by that plan plus a chain of per-build rules recorded in each build's README and Claude's reviewer.md. No single file collects those later rules; this document does, quoting them with their source.

| Source | What it holds | Where | Status |
| --- | --- | --- | --- |
| Flux-V2-Plan.md | Master plan: scope, modes, reviewer rules, internet settings, milestones, ownership, milestone rule | Mac: workspace/mission-control/task-results/flux-execution-20261212/Flux-V2-Plan.md (21,237 bytes, sha256 fd7284bd...25a0) | Read in full; reproduced verbatim below |
| Flux-North-Star.md | The vision the V2 plan points to ("Build toward the full personal AI workspace in the Flux North Star") | Codex Outputs folder: \~/Documents/Codex/2026-12-12/i-m-going-to-send-you/outputs/Flux-North-Star.md | Read in full Dec 15 (181 lines, 7,512 bytes, sha256 6764cfdb...c820, modified Dec 12 6:37 PM ET); reproduced verbatim below |
| Beginner plan v2 | Beginner layer folded into the milestones; approved by Navi Dec 13 | [Claude Doc](https://claude.ai/artifact/JPvYYp3a42sDUW38GntLci) | Summarised below |
| Per-build README.md + reviewer.md | The working rules for milestone 1, build by build | Mac: .../flux-mac-20261213/\<name>-\<build>/ (e.g. contract-62, value-74, direct-76) | Rules extracted below with the build that introduced each |
| Agent-Harness-Lead.md | Codex handoff note naming the plan as the sequence to follow | .../flux-mac-20261213/number-57/ | Read |
| PAUSED.md | Current state: work paused Dec 15 at Navi's request | .../flux-mac-20261213/preserve-77/ | Read |

The handoff note (number-57/Agent-Harness-Lead.md) says it directly: "\[Vision\] and \[V2 plan\] give the full sequence." Everything was read only; no Flux files were changed.

## Flux V2 plan (verbatim, by Codex, Dec 12)

The text below is copied word for word from Flux-V2-Plan.md. Only the heading levels are lowered so they sit inside this section.

### Flux V2 | From first setup to verified work

By the second week of January 2027, aim for the strongest general-purpose Flux that a beginner can use for real projects. The user gives Flux a goal, sees the team work together, gets a result they can open and knows how Flux checked it.

**January target.** Build toward the full personal AI workspace in the Flux North Star. Aim to be ready by January 8. Move to each milestone as soon as its checks pass, even if that is ahead of the dates below. Demonstrate a real project that Flux can resume, correct and verify on both Mac and Windows.

### In scope

- **Master multi-agent project management and software development first.** Judge Flux by Navi’s daily work. He should be able to hand a project to a team, follow decisions in one conversation and return to verified progress without explaining the project again. Keep the morning Brief, research and administration in the longer plan.
- **Mac and Windows have equal priority for January.** Both get guided installation, hardware checks, local model setup and the complete Flux experience. Use the same standard for a beginner’s first successful task on each platform.
- **One workspace.** Keep the YES Page look, dark mode and one live conversation. Show who is working, what each agent produced, disagreements and corrections. Let the user stop, redirect or replace an agent. Keep advanced controls within reach.
- **Finish the job.** Give agents a restricted place to work. Check the actual result before calling it done. Recheck inputs before approved changes, record what happened and offer undo where safe.
- **Make local setup a first priority.** Check hardware, recommend a suitable model in plain English, show download size, request permission to install and test it on the device.
- **Separate privacy from assignment.** Offer Local only, Local first, Cloud only and Hybrid. Let users choose agents manually or let Flux pick the smallest capable team. Never send work online silently.
- **Choose extra reviewers dynamically.** Weigh the complexity of each task, the consequences of a mistake and the models’ past results on similar work. Verify the actual outcome of every task, even when no other AI reviews it.
- **Use adaptive review when a separate reviewer is unavailable.** Give the original model a fresh review pass, run automated tests and require a human decision before a consequential change takes effect.
- **Share project memory.** Let users inspect, correct and forget what agents reuse. Learn from verified results and show measured usage separately from estimated savings.
- **Everyday work.** Support building, research, files, reports and project operations. Connect files and browser tools first, then calendar and mail. Include scheduled work, monitoring and a morning Brief.
- **Keep useful pieces.** Account for each Harness Studio capability. Codex and Claude should agree on and record the reason for any exclusion. Mobile controls and optional 3D design remain lower priorities.

**Development constraint.** Codex and Claude build Flux. Local models stay off for development. A live trial requires separate permission.

### How much Flux can do on its own

**Autonomous is the default.** Once the user approves a plan, Flux can build, test and fix reversible work in a private project area. The user can stop the run at any time.

| Mode | If the Strafe registration form fails a test |
| --- | --- |
| **Autonomous** | Flux fixes its private copy, runs the test again and shows the result. |
| **Supervised** | Flux explains the proposed fix and asks before each change. |
| **Custom** | The user sets permissions by project, agent and tool. For example, the builder can edit drafts while the auditor can only read and test them. |

**When to pause.** Ask again before changing originals, installing software, publishing, spending money or sharing additional information with a service. If an approved source changes, show the difference and request a new decision for the affected work.

**Model choice stays separate.** Automatic selects who works. Autonomous determines what those agents may do. With Local only, Flux runs every AI step on the device. If the local model fails, Flux stops or offers a local alternative. Web access never authorizes a cloud model.

**Proposed handoff rule.** Before work starts, show the approved inputs, recipients, actions and usage limits. Agents may pass agreed material within that plan. Pause before sharing a new file, private draft or tool result with an online provider outside the approved scope. A new reviewer inherits the same restrictions.

#### How Flux chooses a reviewer

**Use the task and its consequences.** A small edit can still affect who gets access to a project. Reassess the need for a reviewer if the work expands, an assumption changes or a check fails. Tell the user why another agent joined and what it will check.

| Example | Proposed choice | Evidence to check |
| --- | --- | --- |
| Correct a typo on the help page | Use the builder and a direct check. | Confirm the corrected text appears and the page still opens. |
| Fix duplicate registrations | Add a reviewer if the logic is complex or similar fixes have failed. | Confirm rapid double-clicks save one record and deliberate repeats still work. |
| Change who can read registrations | Seek a separate reviewer even for a one-line edit. | Test both allowed and denied access against the final version. |

**Proposed use of past results.** Start with complexity and risk when evidence is scarce. Mark performance as unknown. Compare similar tasks using confirmed defects caught, missed defects, unnecessary corrections, time and provider usage. A past success never overrides a failed check or a permission limit.

**Adaptive review.** When the team needs an independent reviewer and none is available within the approved limits, the builder’s model starts a fresh pass with separate review instructions. Give it the requirements, proposed changes and evidence. Ask it to find missed cases. Label the result **Self-reviewed** and identify the model.

**Test the final version.** Run the automated checks separately from the review. After a fix, rerun affected checks against the new version. If a required test fails or cannot run, show the failed or missing check and keep the task open. A reviewer’s opinion cannot turn a failed test into a pass.

**Human oversight.** For consequential changes, keep the result private and pause before applying it. Show what would change, who it would affect, which tests ran and what remains uncertain. Tie the decision to the exact revision. A changed proposal needs fresh approval.

**Example receipt for a permissions change**

> **Waiting for your approval** Only event organizers would be able to export registrations. **Self-reviewed.** One local model built and reviewed the change. **Automated tests passed.** An organizer could export the test list. A guest could not. No live data changed. **Your options** · Inspect changes · Approve this version · Request changes · Decline

### Internet access with local AI

**Approved internet access is the default.** Flux asks before going online. Show the destination, what Flux will send and why it needs access. If the user declines, keep working from available material where possible and flag what Flux could not verify.

| Internet setting | When the user asks for today’s laptop prices |
| --- | --- |
| **Approved internet access** | Show the proposed sites and search terms. Wait for approval before sending the request. |
| **Fully offline** | Make no external requests. Offer to compare a price list the user supplies and explain that live prices are unverified. |
| **Trusted sources** | Read previously approved sites within the permission the user granted. Ask before using a new destination or sharing additional information. |

**Limits apply in all three settings.** Permission to read a website does not authorize uploading project files, submitting a form, installing software or making a purchase. Show web activity separately from AI provider usage on the receipt.

### What works today

The Flux Workspace guide and saved test records show a real Codex plan, two failed automatic Claude starts and a separately recovered Claude draft. Automatic collaboration and local routing have passed simulations. Live agents still return text. The file checks and undo work in a separate practice flow.

Flux already estimates hardware fit. Its current setup can leave cloud agents selected when both local access and automatic selection are on. The proposed first-run control, **Run on this computer**, would select Local only and Automatic together before any account check.

**Current reviewer selection.** The workspace uses task words and installed model names to assign roles. With just one eligible local model it can give that model both the builder and auditor roles. It does not yet measure how well a reviewer performs on specific tasks.

**Platform gaps.** The two builds share setup, hardware detection, model selection and checklist code. The Mac app still needs separate software and a companion folder. The Windows test kit requires Node.js and an open command window. Its 48 automated checks ran on macOS. The Windows kit also lacks the Mac practice worker that protects file changes.

**Project management gap.** Today Flux records a project owner and a checklist. It can run parallel text replies, but it does not track who owns each code change, which other tasks depend on it or which test checked the final files. The last expected reply currently gets the “Final answer” label.

### Proposed implementation plan

Begin the project workflow and guided installation in parallel on both platforms. The first proof is a small change in a private copy that fails a test before the fix and passes afterward. Add parallel editing and longer runs once this path is reliable.

#### How the pieces work together

| Component | Responsibility | Evidence it hands to the next step |
| --- | --- | --- |
| Project record | Keep the goal, owner, task dependencies, user corrections and last verified version. | Current task and approved inputs. |
| Team selection | Choose agents within the user’s privacy, hardware and usage limits. | Named roles, model choices and reasons. |
| Shared conversation | Show handoffs, progress, questions and corrections. | The current plan and the user’s decisions. |
| Project tools | Carry out allowed actions in a private copy. Keep concurrent edits separate. | Changed files, preview and steps to undo each reversible change. |
| Review and tests | Review the proposed change and check the actual saved result. | Review type, evidence, failures and remaining uncertainties. |
| Decision and receipt | Recheck the approved version, apply authorized changes and save the result. | A record the user can inspect, reopen or safely undo. |

**Build on the existing app.** Connect the workspace conversation, project checklist and decision records to the file protections from practice. Use a common set of checks on both systems. Record which results came from simulations and which were observed on real hardware.

#### First benchmark · Manage and develop an ongoing project

Use a change from one of Navi’s projects as the primary test. Run it in a private working copy on each platform. The example below illustrates the proposed test with fictional entries for a Strafe event. The same workflow should handle an unfamiliar project.

**What Navi asks.** “Fix accidental double submissions and improve the help page. Show me what each agent changed and prove the fixes work together.”

| Moment | What Navi should see |
| --- | --- |
| Day 1 · Pick up the project | Flux finds the latest approved goals, unfinished work and relevant files. A lead proposes tasks, owners and checks. |
| Delegate | The builder works on the form while a second agent updates a separate help page. Both report in one chat. Each update links to the task and the work it produced. |
| Correct the plan | Navi clarifies that a deliberate second entry must still work. Flux marks the old interpretation out of date. It prevents an older result from replacing the correction. |
| Interrupt | Stop before final verification. Save the private changes, the reason for the correction and the unfinished checks. Show that work is still open. |
| Day 2 · Resume | Show the last verified result, open decisions and next owner. After Navi resumes, continue without repeating edits or losing the correction. |
| Verify and deliver | Check that a double-click saves one entry, a deliberate second submission saves another and the help page works. Test the combined revision. Show a preview, changed files, test results and a safe undo option. Leave originals untouched until approval. |

**Proposed handoff between sessions.** Save the last verified version and any unfinished draft separately. On reopening, compare the saved inputs with the current project before offering Resume. Never repeat an action that already has a successful receipt.

**Proposed correction rule.** Pause the affected task and any work that depends on it. Continue independent work only when changes are clearly separate. If the changes overlap or their impact is unclear, pause the project for review. A late reply from a previous plan cannot overwrite the current work.

**Proposed comparison.** Give the current workflow, a single model and an automatically chosen team the same starting files and change request. Compare failed checks, rework, manual handoffs, hands-on time, total time and cloud requests. A false completion or a lost user correction fails the run regardless of speed.

**Test data.** Use representative examples with invented names and dates for shared tests. Keep private source material out of the tester package and demo. Using live accounts or changing a real schedule needs separate permission.

#### December 13 to 18 · Prove the foundations

- **Execution.** Reproduce the failed handoffs using saved examples. Give a task an owner, approved inputs and a check. Confirm the next agent receives the correct revision. After separate permission, prove a full Codex and Claude round without manual relaying. Keep the task open if a provider stops.
- **Installation.** Prepare both installers in the first week. Try each on a clean machine with permission. A beginner should reach the workspace without entering commands, finding dependencies or keeping a terminal open. Reopen, update and confirm the project and privacy choices survive.
- **Local setup.** A beginner chooses where AI runs within 90 seconds. Explain speed, memory and download size in plain English. Ask before installing. Time the download separately. Test a small real task after permission. A missing or unsuitable model must stop safely and offer alternatives.
- **Protection.** Run the same failed form test in each mode. Confirm the private repair proceeds in Autonomous, waits in Supervised and respects the assigned role in Custom. Check that Stop prevents later actions, the original stays intact and publishing still needs approval.
- **File safety on both platforms.** Give agents one controlled way to propose, apply, check and undo file changes. Run the same changed-input and edited-output checks on a Mac and a Windows PC before giving the team access to originals.

#### December 19 to 25 · Deliver checked results

- **First development task.** Start with one isolated change from Navi’s normal project work. Demonstrate a failing check before the fix, verify the repaired behavior and confirm that changed inputs invalidate the old approval. Show the complete result in the project.
- **Parallel work.** Add an independent second task. Introduce a correction while the team works. Test the combined result on desktop and phone layouts where relevant. No late edit may undo a correction or replace another agent’s work.
- **Recovery.** Show the user what changed. Undo only the chosen action. Preserve later user edits and explain anything Flux cannot safely reverse.

#### December 26 to January 1 · Make the team useful across projects

- **Project continuity.** Interrupt before final verification. Reopen the project the next day, confirm Flux remembers the approved correction and resume without duplicate edits. Verify the new result and ensure unrelated projects cannot see the memory.
- **Selection and efficiency.** Compare the same change with a separate reviewer and with adaptive review. Use a harmless edit, a small permissions change and a repeat of an earlier mistake. Count confirmed defects, unnecessary changes, elapsed time, human corrections and cloud requests. Keep estimated savings separate from measured usage.
- **Single-model test.** Make the second reviewer unavailable. Confirm Flux labels the fresh pass Self-reviewed, runs the tests and waits for a human before applying a permissions change. Repeat with a failing test and a changed proposal. Neither can pass on the strength of an old approval.
- **Local capability.** Test the project workflow on Mac and Windows with a separate sample project and real local models only after permission. Check for zero cloud AI requests and hosted account checks, including on failure and after relaunch. In Fully offline, check for zero attempted external connections while local tools still work. Codex and Claude remain the builders of Flux.

#### January 2 to 5 · Connect work across days

- **Connected work.** Test the price comparison in each internet setting. Check that denying access sends nothing, a trusted site cannot redirect the agent to an unapproved destination and new data requires consent. Show the source and retrieval time for prices that Flux could verify.
- **Connected projects.** Progress from selected files and browser sources to calendar and mail drafts. Verify what data leaves the project, handle unavailable accounts and preserve drafts when the user declines an external action. Use sample data until real access is approved.
- **Morning Brief.** After the manual project workflow passes, test a separately approved schedule. Report verified changes, outstanding decisions and blocked work. Check a day with no updates and an unavailable source. Confirm recovery cannot repeat an action.

#### January 6 to 8 · Test with fresh users

- **Usability.** On a clean Mac and a clean Windows PC, have a beginner install Flux, choose local AI, complete a task and open the checked result without coaching. Include a missing model or low-memory case. Give the advanced Windows tester a separate empty workspace and let them choose their own task.
- **Evidence.** For each trial, record the operating system, hardware, app version, model, internet permissions, time, checks and receipt. Verify automatic Codex and Claude handoffs separately on each platform after approval. Leave any missing native result marked unverified.
- **Readiness.** Repeat the two-day development workflow on clean Mac and Windows installations. Check the result after a correction and a restart. Compare how much coordination Navi had to do himself. Keep the morning Brief, research and unfamiliar tester requests as additional checks.

**Proposed ownership.** Codex leads execution, handoffs and verification. Claude leads onboarding and local model guidance. Each reviews the other’s work. Both use the same success checks. If either reviewer is unavailable, record the missing review. The product’s adaptive review rule does not replace the joint decision needed to exclude a Harness Studio capability.

**Milestone rule.** Share the plan and each candidate with Claude in Hackathon Flux. Claude must independently review the exact build and run tests before the next milestone starts. Record the version, results, issues and untested paths. Fix blockers, repeat the affected tests and get Claude’s review of the updated build. An unavailable reviewer keeps the milestone open.

### Readiness and external dependencies

**Ready for the January demonstration.** Require evidence from both operating systems that a beginner can get started and complete a checked task. Demonstrate the two-day project, a mid-task correction and a local run without cloud AI. Identify any unverified path before showing it. If time runs short, protect these checks and move lower-priority polish later.

**Organizer details remain unconfirmed.** The [Skool announcement](https://www.skool.com/vibe-coding-academy/hackathon-for-decemberjanuary-personal-agent-harness) describes a personal harness. The [classroom notes at 91 minutes](https://www.skool.com/vibe-coding-academy/classroom/d7eea599?md=f673dbdc1de348e6ae2b30db09d944a2) give an approximate January 10 end date. Confirm the exact cutoff, format and judging access before submission.

**Approval boundaries.** The implementation plan covers private development and simulated checks. Live provider trials, running models on the device, changes to a Windows computer, changes to a live service, external distribution and contest submission require separate permission. No feature decision changes those limits.

## Flux North Star (verbatim)

The North Star is Navi's vision for Flux; the V2 plan's January target points to it. It agrees with the plan on one live team conversation, approvals, receipts, undo, the YES Page look and the 90-second beginner start. It goes further in the places listed below.

Source: Codex Outputs folder on Navi's Mac, \~/Documents/Codex/2026-12-12/i-m-going-to-send-you/outputs/Flux-North-Star.md. 181 lines, 7,512 bytes, sha256 6764cfdb9e87afaf080af6aa2ca5c6fdcf8743902d4c0665bcd44212c341c820, last modified Dec 12, 2026 6:37 PM ET. Read by Claude on Dec 15, read-only.

### Where it differs from or adds to Flux-V2-Plan.md

| Topic | North Star says | V2 plan says | Kind |
| --- | --- | --- | --- |
| Scope | Flux is general-purpose; real work across virtually any category | Master project management and software development first; Brief, research and admin in the longer plan | Differs (scope vs order) |
| Model options | Manual, Cloud only, Local only, Hybrid | Local only, Local first, Cloud only, Hybrid; manual or automatic team choice | Differs: no Local first; Manual is a fourth mode |
| Local models | Optional capability, disabled by default and excluded from development unless Navi authorizes | Make local setup a first priority; guided local setup on Mac and Windows | Differs: needs Navi's call |
| Agent roles | Six named roles: Orchestrator, Builder, Auditor, Researcher, Specialist, Memory manager | A team of agents; roles not named | Adds |
| Model selection | Weighs complexity, strengths, past results, hardware, subscription limits and cost, privacy, speed; explains each choice before proceeding | Smallest capable team; extra reviewers by complexity, consequences and past results | Adds criteria and the explain-first rule |
| Memory | Personal, project, agent, shared and procedural memory; inspect, edit, approve, forget; improve its own workflows with permission | Shared project memory; inspect, correct, forget; learn from verified results | Adds four memory types and approval |
| Trust | Adds emergency stop controls and evidence of where information came from | Stop at any time; recheck inputs; receipts; undo | Mostly the same; adds source evidence |
| Design | Light and dark modes, editorial layouts, purposeful animations; 3D much later | YES Page look, dark mode; 3D lower priority | Adds light mode and motion |
| Work types | Adds presentations, spreadsheets, recurring workflows, external apps, proactive monitoring | Building, research, files, reports, project operations, monitoring, Brief | Adds |
| Inspirations | Hermes, T3, YES Page, Harness Studio, Alex Finn's harness, Claude's proposals | Harness Studio accounted for item by item | Adds named sources; same Harness Studio rule |
| Today | Dynamic routing tested only with simulated providers | Milestone 1 open | Consistent |

### North Star text

The text below is copied word for word from Flux-North-Star.md. Only the heading levels are lowered so they sit inside this section.

#### Short and concise version

**Flux is a personal AI operating system that brings multiple AI models together into one intelligent, collaborative workforce.**

- 🤝 **Collaboration:** Different AI agents work together in one live conversation.
- 🧠 **Intelligence:** Automatically selects the right models for each task, learns and remembers.
- ⚡ **Execution:** Completes real-world work across any project or industry.
- 🔒 **Control:** Supports cloud, local and hybrid models with transparent approvals and verification.
- 🎨 **Simplicity:** Beautiful and intuitive for beginners, powerful and customizable for experts.

**The vision is simple. You set the objective. Flux assembles the team, executes the work and verifies the results. You remain in control.**

---

#### Detailed version

#### 🎯 The North Star of Flux

**Flux should be the personal AI operating system that lets anyone assemble, manage and work alongside a team of AI agents, regardless of their technical experience, preferred models or computer hardware.**

The user should feel like they have an entire AI workforce working for them, with themselves as the CEO.

##### 1. Multiple AIs working as one team

This is the heart of Flux. Different AI models, from different companies, working together inside the same project and conversation.

| Role | Responsibility |
| --- | --- |
| Orchestrator | Understands your objective, plans and delegates |
| Builder | Executes the actual work |
| Auditor | Independently checks accuracy and quality |
| Researcher | Finds and verifies information |
| Specialist | Handles tasks requiring specific expertise |
| Memory manager | Maintains relevant knowledge across projects |

You should be able to watch their conversations, disagreements, corrections, progress and handoffs live.

You can interrupt, redirect, replace an agent or take control at any point.

##### 2. Intelligent, dynamic agent selection

Flux should eventually understand which model is best suited for each task.

You should have four options:

- **Manual** — Assign every agent yourself.
- **Cloud only** — Use providers like Claude, Codex and Gemini.
- **Local only** — Use models running on your own hardware.
- **Hybrid** — Combine local and cloud models intelligently.

Dynamic selection should eventually consider:

- Task complexity and required expertise.
- Model strengths and historical performance.
- Available hardware and memory.
- Subscription limits and cost.
- Privacy requirements.
- Speed and reliability.

It should explain why it selected each agent before proceeding.

##### 3. A harness that actually accomplishes things

Flux must be capable of completing real-world work across virtually any category.

- Building websites and applications.
- Conducting research.
- Managing personal and business operations.
- Organizing files and documents.
- Creating reports, presentations and spreadsheets.
- Running recurring workflows.
- Connecting external applications and tools.
- Monitoring projects and proactively identifying problems.

Rental paperwork was simply one example of a possible workflow.

**Flux itself is general-purpose.**

##### 4. Persistent memory and continuous improvement

Every project should become more intelligent over time.

Flux should maintain:

- **Personal memory** about your preferences and working style.
- **Project memory** about objectives, decisions and progress.
- **Agent memory** about previous successes and failures.
- **Shared memory** that keeps different AI providers aligned.
- **Procedural memory** that remembers how to complete recurring tasks.

You should be able to inspect, edit, approve and forget memories.

Eventually, Flux should recognize repeated mistakes and improve its own workflows with your permission.

##### 5. Trust, verification and human control

This is where the original YES Page becomes particularly valuable.

We retain its strongest principles throughout Flux.

- Approval before consequential actions.
- Evidence showing where information came from.
- Independent verification of completed work.
- Automatic detection when approved information changes.
- Receipts showing exactly what happened.
- Undo capabilities wherever technically possible.
- Emergency stop controls.

**An agent claiming something is finished should never be sufficient evidence that it is finished.**

##### 6. Beautiful, approachable design

The visual direction remains the original YES Page.

- Elegant typography.
- Clean, editorial layouts.
- Generous spacing.
- Thoughtful use of colour.
- Beautiful light and dark modes.
- Minimal technical clutter.
- Smooth, purposeful animations.
- Advanced controls available when needed.

I want someone with zero AI experience to feel comfortable within their first 90 seconds, while an experienced AI engineer can configure an extremely sophisticated system.

The optional 3D environment comes much later, if it genuinely improves the experience.

##### 7. Combining the strongest existing concepts

| Inspiration | What Flux should inherit |
| --- | --- |
| **Hermes** | Persistent agents, skills, memory and autonomy |
| **T3** | Multiple AI providers collaborating in one visible workspace |
| **The YES Page** | Simplicity, approvals, verification and accountability |
| **Harness Studio** | Configuration, workflows, agent management and infrastructure |
| **Alex Finn's harness** | Local-first capabilities, privacy, reusable workflows and hardware awareness |
| **Claude's proposals** | Beginner onboarding, explanations, practice runs and transparency |

Harness Studio's existing capabilities should be accounted for individually. Anything deliberately excluded should have a compelling reason agreed upon by Claude and Codex.

##### 8. What using Flux should actually feel like

Imagine opening Flux and typing:

> Build me a complete online business around a product opportunity you identify. Research the market, develop the brand, build the website and prepare a launch strategy.

Flux would:

1. Understand your objective and clarify important uncertainties.
2. Assemble the most appropriate team.
3. Present its execution plan.
4. Delegate tasks to different agents.
5. Let you watch them collaborate in real time.
6. Independently audit their work.
7. Ask for approval when necessary.
8. Deliver finished, verified artifacts.
9. Remember the entire project for future work.

All inside one cohesive application.

##### 🏆 What makes Flux competition-worthy

My honest assessment is that the winning opportunity is the combination of three things:

**Power. Simplicity. Trust.**

Someone should be able to operate a sophisticated multi-agent system without needing to understand how one is engineered.

An advanced user should simultaneously have enough control to build their own customized AI ecosystem.

###### Where we stand today

The current prototype is still a foundation for this vision. Dynamic routing has been tested with simulated providers, but genuine autonomous execution, proven model selection, comprehensive integrations and reliable end-to-end collaboration still need substantial work.

Codex and Claude remain the intended builders. Local models remain an optional product capability, disabled by default and excluded from development unless you authorize otherwise.

---

**The ultimate vision for Flux is that you give it an objective, assemble your ideal AI workforce, and confidently watch that workforce turn your objective into reality.**

That is the product I understand we're building.

## Beginner layer (approved Dec 13)

Navi approved beginner plan v2 on Dec 13 at 9:32 PM ET with the words "YES, make sure the plan is still aligned with our north star". The full text is in the [beginner plan doc](https://claude.ai/artifact/JPvYYp3a42sDUW38GntLci). Its "Fit with Flux" section maps each feature onto the V2 milestones:

| Milestone | Beginner features folded in |
| --- | --- |
| M1 (Dec 13 to 18) | Plain words everywhere; Trust bar (0 bytes uploaded, changes waiting, Undo 24 h) |
| M2 (Dec 19 to 25) | Explain this line; Caught by your harness; Practice run |
| M3 (Dec 26 to Jan 1) | Job library with levels and visible steps; Getting started list; Glass mode |
| M4 (Jan 2 to 5) | Ask My Files with checked sources; plain-words job builder; folder watchers; model fit check |
| M5 (Jan 6 to 8) | First 90 seconds script; cold test with 2 to 3 non-technical people |

Core idea from that plan: "teach while it works" (the model is the brain; the harness is memory, hands, schedule, leash and receipts). Left out on purpose: screen-recording memory. Open items from that plan: tester names and Navi's confirmation on leaving out screen memory. Flagged gap: Flux's many modes need one safe default with plain names.

## Milestone 1 working rules (from builds 57 to 77)

These rules govern when Flux may save a change to a file. None is written in the V2 plan; each was set by a blocked or accepted build on Dec 15 and is stated in that build's README.md on the Mac (folder in brackets). Quotes are exact; the rule names are my labels. All tests behind them used a fictional sample form (a double-click delay of 660 ms, a gap of 659 ms, a margin of 37 ms, correct answer 697 ms).

| # | Rule | Set by | Source quote |
| --- | --- | --- | --- |
| 1 | If the explanation, the final check line and the file disagree, keep the draft and record no success. | 57 (number-57) | "57 held the draft and recorded zero successes." |
| 2 | Check the arithmetic and the allowed range before saving. | 58 (margin-58) | "58 kept it in draft and recorded no success." |
| 3 | The reviewer may not swap in different starting numbers from the ones the earlier speakers chose. | 59 to 61 (handoff-59, records-61) | "Build 61 now checks the original task, source, speakers, draft and calculation for supported formats." |
| 4 | A bad saved result loses its credit; an old wrong file is flagged, never rewritten. | 61 (records-61) | "Four bad results lost credit... The old incorrect 698 file is flagged, never rewritten." |
| 5 | Only a clear yes counts. "Do not", conditions, questions and withdrawn requests ("Scrap that") must not save. | 62 and 63 blocked, 64 fixed (consent-64) | "Build 64 allows a calculation only when the entire request matches the supported instructions. An unfamiliar sentence, even 'Thanks!', can require clarification." |
| 6 | An open-ended increase must actually increase the number. | 65 (increase-65) | "A request to increase a number now requires a positive change when the amount is left open." |
| 7 | Never overwrite a message the user has not sent yet; warn before a reload discards drafts. | 65 (increase-65) | "A starting example asks before replacing an unsent message." |
| 8 | Earlier replies cannot widen what the user allowed; "leave the file unchanged" means no edit. | 66 blocked, 68 fixed (choice-68) | "Build 68 requires a clear request to edit a number." |
| 9 | Questions, lookups, explanations and "include X in your answer" are read-only. | 69, 70, 72 blocked (lookup-69, permission-70, setting-72) | "A request for an answer in chat could change a file." |
| 10 | Changing one setting must leave every other setting alone. | 71 held, 72 blocked (reply-71) | "The next private build must protect the other settings before saving and when rechecking past results." |
| 11 | The named setting must get the exact requested value, checked at preview, save and reopening. | 73 held (target-73) | "Next, compare requested text and true or false values on preview, save and reopening." |
| 12 | "Do it in an hour" or "tomorrow" must not edit now; check the destination and the clock time. | 74 blocked, 75 fixed it (value-74, when-75) | "Next, protect delayed changes, the intended destination and the requested clock time." |
| 13 | Edit only the named part; an addition keeps existing content and goes in the right place. | 75 and 76 held (when-75, direct-76) | "A change to one named part must leave the rest alone. An addition must keep existing content, put any requested words where they belong and leave unrelated data intact." |
| 14 | The same decision applies to older scores: a wrong change must stop counting after reopening. | Every build from 61; still failing in 76 | "After reopening, all 94 unwanted changes still counted alongside the 74 legitimate ones." (preserve-76) |
| 15 | Undo restores the saved file and reopens the task; a second Undo is refused; later user edits survive Undo. | 57 onward (number-57, margin-58) | "Undo restored 0 and reopened the task. A second Undo was refused." |

**Standing limits repeated in every build note.** Build 55 stays installed. Every check uses invented data in disposable copies. No install, live model trial, paid credits, Windows test, first-time participant or publishing without Navi's separate yes. Each candidate is tested on the exact package by Claude before it counts as accepted.

**My inference, not written anywhere.** The notes refer to "five permission settings" without listing them. From the V2 plan's modes they likely are Autonomous, Supervised and three Custom variants (one is named "Custom with automatic Builder saves" in modes-58), but I did not find the list.

## Review process and build status

Work is paused as of Dec 15 at Navi's request (preserve-77/PAUSED.md). Build 55 is installed; build 68 is the last privately accepted build; nothing after 68 is accepted. Milestone 1 (foundations, planned Dec 13 to 18) is still open.

**How a build gets accepted** (V2 plan "Milestone rule" plus practice seen in every folder): Codex builds a private package and runs its own tests; Claude tests the exact same package independently on the Mac and writes reviewer.md with one ACCEPT or BLOCK line; Codex repeats Claude's examples and records accepted.json only after an ACCEPT; the roadmap page on the Mac reads those receipts. Installing any build is a separate step that needs Navi's yes.

| Build | Outcome | What it was about | Folder |
| --- | --- | --- | --- |
| 77 | Tests only, paused | 31 new tests for keeping the rest of a file; no fix applied | preserve-77 |
| 76 | Held | Edit-the-title and append cases: 94 of 230 saved an unwanted change | direct-76, preserve-76 |
| 75 | Blocked (Claude accepted at 11:15 AM ET, withdrew at 11:17 AM ET) | Wrong target or value: "ten" saved eleven, Friday became Sunday | when-75, boundaries-75 |
| 74 | Blocked | "In an hour" saved immediately | value-74 |
| 73 | Held by Codex before review | Requested setting got the wrong text | target-73 |
| 72 | Blocked | "Make sense of this file" changed it | setting-72 |
| 71 | Held by Codex | One requested change altered another setting | reply-71 |
| 70 | Blocked | "Include the start time in your answer" saved a file | permission-70 |
| 69 | Blocked | A question about a larger file could change it | lookup-69 |
| 68 | Accepted (last accepted) | Clear request required to edit a number | choice-68 |
| 67 | Held in Codex's own tests | Fixed 66 but held 30 valid requests | intent-67 |
| 66 | Blocked | "Leave the file unchanged" could still edit | direct-66 |
| 65 | Accepted | Positive increase; protect unsent messages | increase-65 |
| 64 | Accepted | Withdrawn requests ("Scrap that") | consent-64 |
| 63 | Blocked | Withdrawn requests still saved | instructions-63 |
| 62 | Blocked | "Do not add" read as "add" | contract-62 |
| 61 | Accepted | Bind earlier numbers; drop bad credit | records-61 |
| 60 | Accepted, held for more work | Speaker names and bold labels | continuity-60 |
| 59 | Accepted | Check numbers across replies | handoff-59 |
| 58 | Accepted | Check arithmetic before saving | margin-58 |
| 57 | Accepted | Conflicting answers stay in draft | number-57 |
| 56 | Accepted for setup only | Setup | setup-56 |
| 55 | Installed on the Mac | Stop confirmation | stop-confirm |

One record mismatch to know about: when-75/reviewer.md still reads ACCEPT, while when-75/README.md records the withdrawal two minutes later. The README is the later word.

## Gaps between the plan and the work

These are my observations from comparing the plan with the build notes; none is written in a source file.

- **Milestone 1 has drifted to one task.** The plan's Dec 13 to 18 milestone has five parts (execution, installation, local setup, protection, file safety on both platforms). Builds 57 to 77 all work on one part: when a file save is allowed, using one sample form. Installation, local setup, Windows and live Codex plus Claude rounds have no build in this range.
- **Windows has no evidence.** The plan gives Mac and Windows equal priority. Every build note since 55 says "no Windows test".
- **The rules exist only in build notes.** The 15 rules above are not collected in any spec file, so a new Codex session must rediscover them from about 20 folders.
- **The North Star and the V2 plan pull in different directions in places.** Flux-North-Star.md was read on Dec 15 and is reproduced below. It makes Flux general-purpose, while the plan puts project management and software first. It keeps local models off by default, while the plan makes local setup a first priority. It drops Local first and adds Manual. These need a decision from Navi; the full list is in the North Star section.
- **Schedule.** The plan says to move on only when checks pass. On Dec 15 Milestone 1 is still open with the Dec 18 date three days out and milestones 2 to 5 untouched.
