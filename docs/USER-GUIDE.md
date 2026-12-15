# Flux on Mac

**Installed app** · In the Agent Harness Lead Outputs folder, double-click **Open Flux.command**. The shortcut checks the installed copy before opening it. If the copy has changed, the shortcut stops. Leave macOS protections in place if a warning appears.

**Private development copy** · This guide describes work kept apart from the installed app. The installed copy was verified on build 55 on December 14, 2026. This private copy adds a fresh check after an interrupted download.

## Check a download that stopped

A file can finish saving just as you choose Stop. If another Flux window shows an active download, wait for it to finish. Then choose **Check again** to see what is installed before deciding whether to try again. Checking does not start a download.

## Return to a project

When Flux opens, choose a project before writing. With one active project in the list, you can choose **Use** followed by its name. A fresh window starts with **No project**. It never puts new text in a project without your choice.

In the same tab, switching projects keeps each unsent conversation draft with its own project. **No project** has a separate draft. Choose the same project again to return to its text. Reattach any file you need. Switching to Activity and back keeps the selected project while it is still available. Check the project name in **Review run**.

If a project disappears, its unsent draft stays separate. Return to the main message screen. Open the project's name in the draft notice, choose **Select text** and copy it. If the same project returns, its original draft is available again. Flux never moves that draft into a different project.

If you leave while a request is going through, Flux keeps you on the new screen. When the workspace acknowledges a request, it clears the matching draft. If a result is unclear, check the conversation before sending again.

These unsent conversation drafts exist only in this tab. Closing or reloading it clears them. Saved conversations and files have separate records.

## Start with a project

1. Pick a project or choose **New project**. The project keeps its own conversations. Picking a project does not share its whole folder.
2. Write a goal, then choose a workflow near **Review run**. Under **Your team**, choose who handles each role or enable **Dynamic agent selection**. A single model can fill multiple roles. Review the proposed names to check whether a second model is involved.
3. In **Review run**, check **Who sees what**. Inspect the earlier messages and file requests before approving. **Cancel** leaves the current draft in the open tab.
4. Follow the replies as they arrive. **Stop run** requests a stop. If you scroll up, a confirmation appears where the button was after the workspace records the stop. **See summary** takes you to the result. If the stop cannot be confirmed, check the conversation before continuing. A request already sent may still count toward subscription limits. After a stop, **Review remaining turns** shows what can be reused. Partial text is excluded. Continuing needs another approval.

Use **Dark mode** in the top bar. On a narrow screen, **Menu** opens the sidebar. **Practice with a sample team** uses simulated replies in a separate tab and needs no account.

| Workflow | What happens |
| --- | --- |
| Adaptive review | Flux proposes a team for the task. Inspect its choices before starting. |
| Team review | One role plans, a second drafts, a third checks and the writer revises. |
| Parallel work | Two teammates work independently at the same step. The next reviewer gets both replies. |
| Draft and review | A writer drafts and a reviewer revises. |
| Solo | One teammate replies. |
| Built-in tools | Fixed steps can create a checklist, review text, summarize progress or propose a memory without calling a model. |

## Where the work runs

- **Local only** keeps model turns on this computer. A compatible installed model must be available and fit in memory.
- **Local first** starts with local choices. Moving a request online requires a new preview and approval.
- **Hybrid** can send local replies to an online reviewer. Check each recipient, including the destination of earlier messages.
- **Online** uses signed-in accounts. Hosted turns need a supported plan. Check included usage and confirm paid extras are off before considering a live turn. An account check cannot establish future billing. Opening a preview does not start a team run.

Ollama is the app that runs local models on this Mac. **Refresh list** checks what is installed. A missing or unsuitable local model can stop a preview. **Keep editing** preserves the current draft in that tab. **View setup options** shows the available choices. A download is a separate action. This guide grants no permission to download, install, spend credits, test with a participant or run a model.

## Earlier messages and files

Teammates receive the approved request, role instructions and public replies from earlier steps. People working at the same step cannot see one another’s replies. If history is enabled, the preview can include up to ten earlier messages with up to 4,600 characters each. Inspect the actual text. A file request can include file contents. Text pasted by hand is not identified as a file.

**Recovered reply** means the response was saved separately. A recovery can leave the original team run incomplete. Check the earlier turns. A file has separate evidence. Review the saved file name, checks and available Undo action before relying on a result. In this copy, a single extra recovered reply can leave the quick Undo button available if the original replies and the current save match. If it is missing, open **Work → Receipts → Saved copy** and review the file before choosing **Undo this change**. Flux checks again before restoring anything.

**Propose project note** and **Suggest for memory** send a proposed change to **Brief** for review. **Save text** exports one reply. **Save transcript** exports the conversation.

## What the earlier trials established

- In the fictional Lantern Lab example, two automatic Claude starts failed after the Codex plan. A separate connection supplied a draft later. The earlier failures are part of that record.
- The separate registration exercise on build 49 completed four alternating replies on the included subscriptions. The saved value was 697 milliseconds. Six file checks passed and Undo restored the original. This was a different conversation.

This Mac copy remains private. An ordinary launch on an existing Mac cannot prove how a new user will do on a clean Mac. No Apple distribution check or first-use observation is claimed here.
