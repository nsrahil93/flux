# Flux spec in plain English

Dec 15, 2026 · @Navi

## What Flux is

Flux is a personal AI workspace: you give it a goal, a small team of AI helpers works on it in one conversation you can watch, and you get back a result you can open, with proof of how it was checked.

- **The January goal:** ready by Jan 8, 2027, on both Mac and Windows. A beginner should be able to install it, pick where the AI runs, finish a real task and open the checked result without help.
- **First job it must master:** managing and building a software project. You hand over a project, follow the decisions in one chat, leave, and come back to checked progress without explaining everything again.
- **The demo that proves it:** a two-day project. Day 1 the team splits up the work, you correct the plan midway, then you stop. Day 2 Flux picks up exactly where it left off, keeps your correction, and shows the tested result with an Undo button.
- **Who builds it:** Codex builds, Claude (me) reviews and tests every build independently. Claude also leads the first-run setup and local model advice.

This is a plain-English version of the [technical spec](https://claude.ai/artifact/2uLaFgz2Xo5X3Uat8Ggbx1), which quotes Codex's real plan file and the North Star word for word.

## The North Star: the big picture

The North Star is the long-term vision: you set the goal, Flux puts together a team of AIs, does the work, checks it, and you stay in charge, like a CEO with an AI workforce. The January plan above is the first step toward it.

- **A real team.** Different AIs from different companies work together in one conversation. Each has a job: a planner, a builder, a checker, a researcher, a specialist and a memory keeper. You can watch them, interrupt, swap one out or take over.
- **It picks the right AI and says why.** You can choose every helper yourself (Manual), or use Cloud only, Local only or Hybrid. Flux weighs the task, cost, your computer, privacy and speed, and explains its picks before it starts.
- **It does any kind of work.** Websites and apps, research, running a business, organizing files, reports, slides and spreadsheets, repeat jobs, other apps, and spotting problems early.
- **It remembers.** About you, each project, each AI's track record, and how to do repeat jobs. You can look at, edit, approve or delete any memory. Over time it fixes its own repeated mistakes, with your OK.
- **Trust is built in.** Ask before big steps, show where facts came from, check finished work independently, keep receipts, offer Undo and an emergency stop. An AI saying "done" is never proof that it is done.
- **Simple and beautiful.** The YES Page look in light and dark mode. Someone new to AI should feel at home in 90 seconds; an expert can go deep. A 3D view comes much later, if ever.
- **What wins the contest:** Power, Simplicity and Trust together.

**Where it does not match the January plan yet** (your call when work resumes):

1. **What Flux is for.** The North Star says it does any kind of work. The January plan masters software projects first.
2. **Local AI.** The North Star keeps local AI off by default and out of the build work. The January plan makes setting up local AI a top priority.
3. **The AI choices.** The North Star offers Manual, Cloud only, Local only and Hybrid. The January plan has Local first instead of Manual.

Source: Flux-North-Star.md in Codex's Outputs folder on your Mac (written Dec 12). Claude read it on Dec 15 without changing it. The full text is in the [technical spec](https://claude.ai/artifact/2uLaFgz2Xo5X3Uat8Ggbx1).

## What Flux promises

- **One screen, one conversation.** The YES Page look with dark mode. You see who is working, what each helper made, where they disagreed, and you can stop or swap any helper.
- **It finishes the job.** Helpers work in a private copy, never on your originals. Flux checks the actual saved result before it says "done", keeps a receipt, and offers Undo where it is safe.
- **Three levels of freedom.** Autonomous (the default): after you approve a plan, Flux fixes things in its private copy by itself. Supervised: it asks before every change. Custom: you choose what each helper may do.
- **It always asks first before** changing your originals, installing software, publishing, spending money or sending anything new to an online service.
- **You choose where the AI runs.** Local only (on your computer), Local first, Cloud only, or Hybrid. Flux never sends work online quietly. If a local model fails under Local only, Flux stops or offers another local model; it does not quietly switch to the cloud.
- **Internet is a separate choice.** Ask me first (the default), Fully offline, or Trusted sites. Permission to read a website never means permission to upload files, fill in forms or buy things.
- **Extra checking when it matters.** A typo fix gets a quick check. A change to who can see something always gets a second reviewer. If no second reviewer is available, the same AI does a fresh review, it is labelled **Self-reviewed**, tests run, and you decide.
- **A test failure is final.** No reviewer's opinion can turn a failed test into a pass.
- **Shared project memory** you can look at, correct and delete.
- **Beginner friendly** (your approved beginner plan): plain words everywhere, a trust bar showing "0 bytes uploaded" and Undo, "Explain this line", practice runs, a job library, Ask My Files, and a first 90 seconds that sets itself up.

## The five milestones

Flux moves to the next milestone only after Claude has tested the exact build and it passes. Dates are targets, not deadlines.

| # | Dates | Goal | What must work |
| --- | --- | --- | --- |
| 1 | Dec 13 to 18 | Prove the foundations | Easy installers for Mac and Windows; pick where AI runs in 90 seconds; Autonomous, Supervised and Custom behave correctly; safe file changes with Undo; plain words and the trust bar |
| 2 | Dec 19 to 25 | Deliver checked results | One real project change, shown failing before and passing after; two tasks at once; a correction midway is never lost; Undo only what you pick |
| 3 | Dec 26 to Jan 1 | Useful across projects | Stop today, resume tomorrow with nothing repeated; compare one reviewer vs two; local AI with zero cloud use; job library and Getting started list |
| 4 | Jan 2 to 5 | Connect work | Web, then calendar and mail drafts, each with your permission; morning Brief; Ask My Files; folder watchers |
| 5 | Jan 6 to 8 | Fresh users | A beginner on a clean Mac and a clean Windows PC installs and finishes a task with no coaching; 2 to 3 non-technical testers |

After that: video and contest submission around Jan 9 to 10 (end date about Jan 10, still unconfirmed).

## Safety rules for changing files

Since Dec 15, most work has been on one question: **when is Flux allowed to save a change to a file?** Each rule below came from a build that got it wrong in testing. All tests used made-up sample files, never your files.

1. If the helpers disagree on the answer, nothing is saved.
2. The maths is checked before saving.
3. A helper cannot quietly swap in different numbers from the ones agreed earlier.
4. Only a clear "yes, change it" counts. "Don't", "maybe", a question, or "scrap that" means no change.
5. "Make it bigger" must actually make it bigger.
6. A message you have typed but not sent is never wiped.
7. "Leave the file alone" means leave it alone.
8. Questions and explanations never change a file ("what does this file say?" is read-only).
9. Changing one setting leaves every other setting alone.
10. The setting you named gets exactly the value you asked for.
11. "Do it in an hour" does not change things now.
12. Edit only the part you named, and an addition keeps what was already there.
13. A wrong change that was undone must also stop counting as a success.
14. Undo puts the file back exactly, and your later edits survive it.

## Where things stand today

**Flux work is paused (at your request, Dec 15). Milestone 1 is still open.**

- **On your Mac:** build 55 is installed. It has a known flaw: it can save a wrong number in some cases.
- **Best tested version:** build 68 passed Claude's review but was never installed. It has a known flaw with questions about files.
- **Builds 69 to 77:** all blocked or held. Rules 8 to 13 above are not all fixed yet; the open one is rule 12 (edit only the named part) plus rule 13 (wrong changes still count as successes after reopening).

**Not yet proven from milestone 1 (some early work exists, but no passing check):**

- Easy installers tested on a clean Mac or any Windows PC.
- The 90-second "where should the AI run" setup with a real local model.
- A full Codex and Claude round with no manual relaying (needs your yes).

**My honest read:** the file-safety work is careful but has taken all of milestone 1 so far, while installers, Windows and setup have had no new builds since build 56. Milestones 2 to 5 have not begun, and the Dec 18 target for milestone 1 is three days away.

**Things only you can decide when you resume:** whether to keep polishing file safety or move on to installers and setup, any live test with real AI (needs your yes each time), anything on Windows, and the names of 2 to 3 beginner testers.
