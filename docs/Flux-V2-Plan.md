# Flux V2 | From first setup to verified work

By the second week of January 2027, aim for the strongest general-purpose Flux that a beginner can use for real projects. The user gives Flux a goal, sees the team work together, gets a result they can open and knows how Flux checked it.

**January target.** Build toward the full personal AI workspace in the Flux North Star. Aim to be ready by January 8. Move to each milestone as soon as its checks pass, even if that is ahead of the dates below. Demonstrate a real project that Flux can resume, correct and verify on both Mac and Windows.

# In scope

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

# How much Flux can do on its own

**Autonomous is the default.** Once the user approves a plan, Flux can build, test and fix reversible work in a private project area. The user can stop the run at any time.

| Mode | If the Strafe registration form fails a test |
| --- | --- |
| **Autonomous** | Flux fixes its private copy, runs the test again and shows the result. |
| **Supervised** | Flux explains the proposed fix and asks before each change. |
| **Custom** | The user sets permissions by project, agent and tool. For example, the builder can edit drafts while the auditor can only read and test them. |

**When to pause.** Ask again before changing originals, installing software, publishing, spending money or sharing additional information with a service. If an approved source changes, show the difference and request a new decision for the affected work.

**Model choice stays separate.** Automatic selects who works. Autonomous determines what those agents may do. With Local only, Flux runs every AI step on the device. If the local model fails, Flux stops or offers a local alternative. Web access never authorizes a cloud model.

**Proposed handoff rule.** Before work starts, show the approved inputs, recipients, actions and usage limits. Agents may pass agreed material within that plan. Pause before sharing a new file, private draft or tool result with an online provider outside the approved scope. A new reviewer inherits the same restrictions.

## How Flux chooses a reviewer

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

> **Waiting for your approval**
> Only event organizers would be able to export registrations.
>
> **Self-reviewed.** One local model built and reviewed the change.
>
> **Automated tests passed.** An organizer could export the test list. A guest could not. No live data changed.
>
> **Your options** · Inspect changes · Approve this version · Request changes · Decline

# Internet access with local AI

**Approved internet access is the default.** Flux asks before going online. Show the destination, what Flux will send and why it needs access. If the user declines, keep working from available material where possible and flag what Flux could not verify.

| Internet setting | When the user asks for today’s laptop prices |
| --- | --- |
| **Approved internet access** | Show the proposed sites and search terms. Wait for approval before sending the request. |
| **Fully offline** | Make no external requests. Offer to compare a price list the user supplies and explain that live prices are unverified. |
| **Trusted sources** | Read previously approved sites within the permission the user granted. Ask before using a new destination or sharing additional information. |

**Limits apply in all three settings.** Permission to read a website does not authorize uploading project files, submitting a form, installing software or making a purchase. Show web activity separately from AI provider usage on the receipt.

# What works today

The Flux Workspace guide and saved test records show a real Codex plan, two failed automatic Claude starts and a separately recovered Claude draft. Automatic collaboration and local routing have passed simulations. Live agents still return text. The file checks and undo work in a separate practice flow.

Flux already estimates hardware fit. Its current setup can leave cloud agents selected when both local access and automatic selection are on. The proposed first-run control, **Run on this computer**, would select Local only and Automatic together before any account check.

**Current reviewer selection.** The workspace uses task words and installed model names to assign roles. With just one eligible local model it can give that model both the builder and auditor roles. It does not yet measure how well a reviewer performs on specific tasks.

**Platform gaps.** The two builds share setup, hardware detection, model selection and checklist code. The Mac app still needs separate software and a companion folder. The Windows test kit requires Node.js and an open command window. Its 48 automated checks ran on macOS. The Windows kit also lacks the Mac practice worker that protects file changes.

**Project management gap.** Today Flux records a project owner and a checklist. It can run parallel text replies, but it does not track who owns each code change, which other tasks depend on it or which test checked the final files. The last expected reply currently gets the “Final answer” label.

# Proposed implementation plan

Begin the project workflow and guided installation in parallel on both platforms. The first proof is a small change in a private copy that fails a test before the fix and passes afterward. Add parallel editing and longer runs once this path is reliable.

## How the pieces work together

| Component | Responsibility | Evidence it hands to the next step |
| --- | --- | --- |
| Project record | Keep the goal, owner, task dependencies, user corrections and last verified version. | Current task and approved inputs. |
| Team selection | Choose agents within the user’s privacy, hardware and usage limits. | Named roles, model choices and reasons. |
| Shared conversation | Show handoffs, progress, questions and corrections. | The current plan and the user’s decisions. |
| Project tools | Carry out allowed actions in a private copy. Keep concurrent edits separate. | Changed files, preview and steps to undo each reversible change. |
| Review and tests | Review the proposed change and check the actual saved result. | Review type, evidence, failures and remaining uncertainties. |
| Decision and receipt | Recheck the approved version, apply authorized changes and save the result. | A record the user can inspect, reopen or safely undo. |

**Build on the existing app.** Connect the workspace conversation, project checklist and decision records to the file protections from practice. Use a common set of checks on both systems. Record which results came from simulations and which were observed on real hardware.

## First benchmark · Manage and develop an ongoing project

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

## December 13 to 18 · Prove the foundations

- **Execution.** Reproduce the failed handoffs using saved examples. Give a task an owner, approved inputs and a check. Confirm the next agent receives the correct revision. After separate permission, prove a full Codex and Claude round without manual relaying. Keep the task open if a provider stops.

- **Installation.** Prepare both installers in the first week. Try each on a clean machine with permission. A beginner should reach the workspace without entering commands, finding dependencies or keeping a terminal open. Reopen, update and confirm the project and privacy choices survive.

- **Local setup.** A beginner chooses where AI runs within 90 seconds. Explain speed, memory and download size in plain English. Ask before installing. Time the download separately. Test a small real task after permission. A missing or unsuitable model must stop safely and offer alternatives.

- **Protection.** Run the same failed form test in each mode. Confirm the private repair proceeds in Autonomous, waits in Supervised and respects the assigned role in Custom. Check that Stop prevents later actions, the original stays intact and publishing still needs approval.

- **File safety on both platforms.** Give agents one controlled way to propose, apply, check and undo file changes. Run the same changed-input and edited-output checks on a Mac and a Windows PC before giving the team access to originals.

## December 19 to 25 · Deliver checked results

- **First development task.** Start with one isolated change from Navi’s normal project work. Demonstrate a failing check before the fix, verify the repaired behavior and confirm that changed inputs invalidate the old approval. Show the complete result in the project.

- **Parallel work.** Add an independent second task. Introduce a correction while the team works. Test the combined result on desktop and phone layouts where relevant. No late edit may undo a correction or replace another agent’s work.

- **Recovery.** Show the user what changed. Undo only the chosen action. Preserve later user edits and explain anything Flux cannot safely reverse.

## December 26 to January 1 · Make the team useful across projects

- **Project continuity.** Interrupt before final verification. Reopen the project the next day, confirm Flux remembers the approved correction and resume without duplicate edits. Verify the new result and ensure unrelated projects cannot see the memory.

- **Selection and efficiency.** Compare the same change with a separate reviewer and with adaptive review. Use a harmless edit, a small permissions change and a repeat of an earlier mistake. Count confirmed defects, unnecessary changes, elapsed time, human corrections and cloud requests. Keep estimated savings separate from measured usage.

- **Single-model test.** Make the second reviewer unavailable. Confirm Flux labels the fresh pass Self-reviewed, runs the tests and waits for a human before applying a permissions change. Repeat with a failing test and a changed proposal. Neither can pass on the strength of an old approval.

- **Local capability.** Test the project workflow on Mac and Windows with a separate sample project and real local models only after permission. Check for zero cloud AI requests and hosted account checks, including on failure and after relaunch. In Fully offline, check for zero attempted external connections while local tools still work. Codex and Claude remain the builders of Flux.

## January 2 to 5 · Connect work across days

- **Connected work.** Test the price comparison in each internet setting. Check that denying access sends nothing, a trusted site cannot redirect the agent to an unapproved destination and new data requires consent. Show the source and retrieval time for prices that Flux could verify.

- **Connected projects.** Progress from selected files and browser sources to calendar and mail drafts. Verify what data leaves the project, handle unavailable accounts and preserve drafts when the user declines an external action. Use sample data until real access is approved.

- **Morning Brief.** After the manual project workflow passes, test a separately approved schedule. Report verified changes, outstanding decisions and blocked work. Check a day with no updates and an unavailable source. Confirm recovery cannot repeat an action.

## January 6 to 8 · Test with fresh users

- **Usability.** On a clean Mac and a clean Windows PC, have a beginner install Flux, choose local AI, complete a task and open the checked result without coaching. Include a missing model or low-memory case. Give the advanced Windows tester a separate empty workspace and let them choose their own task.

- **Evidence.** For each trial, record the operating system, hardware, app version, model, internet permissions, time, checks and receipt. Verify automatic Codex and Claude handoffs separately on each platform after approval. Leave any missing native result marked unverified.

- **Readiness.** Repeat the two-day development workflow on clean Mac and Windows installations. Check the result after a correction and a restart. Compare how much coordination Navi had to do himself. Keep the morning Brief, research and unfamiliar tester requests as additional checks.

**Proposed ownership.** Codex leads execution, handoffs and verification. Claude leads onboarding and local model guidance. Each reviews the other’s work. Both use the same success checks. If either reviewer is unavailable, record the missing review. The product’s adaptive review rule does not replace the joint decision needed to exclude a Harness Studio capability.

**Milestone rule.** Share the plan and each candidate with Claude in Hackathon Flux. Claude must independently review the exact build and run tests before the next milestone starts. Record the version, results, issues and untested paths. Fix blockers, repeat the affected tests and get Claude’s review of the updated build. An unavailable reviewer keeps the milestone open.

# Readiness and external dependencies

**Ready for the January demonstration.** Require evidence from both operating systems that a beginner can get started and complete a checked task. Demonstrate the two-day project, a mid-task correction and a local run without cloud AI. Identify any unverified path before showing it. If time runs short, protect these checks and move lower-priority polish later.

**Organizer details remain unconfirmed.** The [Skool announcement](https://www.skool.com/vibe-coding-academy/hackathon-for-decemberjanuary-personal-agent-harness) describes a personal harness. The [classroom notes at 91 minutes](https://www.skool.com/vibe-coding-academy/classroom/d7eea599?md=f673dbdc1de348e6ae2b30db09d944a2) give an approximate January 10 end date. Confirm the exact cutoff, format and judging access before submission.

**Approval boundaries.** The implementation plan covers private development and simulated checks. Live provider trials, running models on the device, changes to a Windows computer, changes to a live service, external distribution and contest submission require separate permission. No feature decision changes those limits.
