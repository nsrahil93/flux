# Using Flux on a Mac · Build 79 · UNTESTED

Start with the [source instructions](../README.md). Keep the first project fictional. The preview has not been run or independently accepted.

## Create a project

1. Choose **+ New**, enter a project name and choose **Create project**.
2. Write the goal, next step and confirmed progress. Expand **Corrections, decisions and scope** to record constraints and corrections.
3. Choose **Save brief**. Saving updates that project, including its first open step if you edit it. The limit is 600 characters per field and 2,400 including labels for the complete brief.

The brief stays on this computer. Saving it does not send it to a model. If a different window edits the project, reopen the current version before trying to save again. Unsent conversation drafts are held in the browser tab and may disappear when it closes.

## Connect a local model

Choose **Enable local access**. Flux requests memory information and the model list from an existing local LM Studio server. The server must be available at `127.0.0.1:1234` with its native v1 inventory and compatible chat interface. The adapter recognizes these exact installed model keys in GGUF or MLX format.

| Key | Intended use |
| --- | --- |
| `qwen/qwen3.6-35b-a3b` | Planning, general tasks and writing |
| `qwen/qwen3-coder-next` | Code, analysis and technical review |

**Refresh** rereads availability. The indicator compares estimated model use with a memory limit. Available memory can include memory the system can reclaim. Free memory is currently unused. Neither figure guarantees a model will run.

If the model is held, read the reason before proceeding. The preview can reuse a suitable loaded copy. Loading for an approved task requires the existing LM Studio command-line loader. If it is missing, use an already loaded supported model. Flux does not download models, start the model server or remove another app’s model. **Turn off access** disables model access when idle.

## Review a task

1. Describe a result. For example, ask for a three-step plan for a fictional book swap.
2. Select **One answer**, automatic steps, or a plan with drafting and checking. Leave the model on **Auto for each step** or choose an available model. Automatic step selection requires automatic model choice.
3. Tick the saved brief and recent messages independently. Leave both off to exclude them. Review the selected content under **Preview task**. Later steps can see earlier completed replies from the current task.
4. Confirm with **Approve and run locally** only if the lineup and content are right. **Stop** requests cancellation. A stopped task may have already produced replies.
5. Review the answer yourself. A short reply can become a progress draft. Edit it and save the brief to keep the change.

## Return to interrupted work

The full workspace offers **Review remaining turns** for eligible interruptions. Inspect **Why this team?** for the unchanged shared brief and review the remaining roles before confirming again. Changed context requires a fresh request. Earlier runs without a recorded brief choice cannot acquire one on resume.

The new home screen is for chat. File assignments in the full workspace have separate review and save rules. A draft is not a saved result. Inspect the exact target and any changes before relying on them. Keep originals outside the experiment. Do not use this preview for consequential work.
