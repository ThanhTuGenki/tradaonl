# CI Dash

See the GitHub Actions runs of the project you are in beside the agent that pushed them: what runs, what failed and why, start a workflow by hand after one clear question, and download a run's artifacts into the project.

![GitHub Actions runs grouped by what needs you](preview.png)

## What you see

A panel beside the terminal, titled **CI**, with the repository's `owner/name` at the right of its header and a refresh button. Under it three segments: **Runs**, **Dispatch** and **Artifacts**. Runs lists the latest 30 runs under headings in capitals with their count: IN PROGRESS, NEEDS ATTENTION, PASSED and OTHER. Each run is two lines: an icon of its state and its title with its age at the right, then a quiet line with the state in a word (passed, failed, running, queued, cancelled…), the workflow, the branch, `#number`, the event when it is not a push, the attempt and how long it took. Click a run to open it: its title in a bar with a back button, an Open on GitHub icon and **Rerun…** or **Cancel run…**, then its jobs, each with its steps, and once it ended its artifacts. Dispatch lists the workflows that can be started by hand (`workflow_dispatch`), then a branch, then a form of the workflow's inputs: a field for text and numbers, a switch for a boolean, a row of buttons for a choice. Artifacts lists the repository's artifacts under the run they came from, with their size, and says where a download goes. Text is 12.5 px, rows end with 11 px facts, and every color is the theme's.

## How it behaves

Follow the focused terminal to its repository and machine, as the Issues panel does; with the editor or a diff focused, keep the repository of the tab's terminal. A folder that is no Git repository, or one with no GitHub remote, shows a calm line ("Not a Git repository", "No GitHub remote"), not an error. Read the runs every 12 seconds while one is queued or running, else every minute, and only while the panel is on screen, Herdr is the active app and the feature is on. Coming back reads at once. A run seen running that ends while the panel shows posts a notification.

**Run workflow…** never starts a run by itself. **Review…** checks the form (required inputs, numbers, choices) and opens a question that names the repository, the machine when it is another, the workflow and its file, the branch and every input value, with Cancel and a red **Run workflow** button. Enter in a field does nothing; only that button starts the run, and it sends exactly what the question shows. After the run starts, the Runs tab opens it. Rerun and cancel ask the same kind of question first. Escape goes back one step: the question, the open run, a step of Dispatch.

A click on an artifact downloads it with `gh run download` into `<repository>/.ci-dash/artifacts/<run id>/<name>`, on the machine the repository is on, and its row then shows that folder. Links open in the browser with `cx.open_url`.

## Built from

Install `mods/ci-dash/` and give it a block with `{ "mod": "ci-dash" }`, as a child of the Files/Changes stack in a personal layout. It needs a signed-in `gh` on the machine holding the project. It runs `git rev-parse --show-toplevel`, `gh repo view`, `gh api` (GET for every read; POST only for a dispatch, a rerun and a cancel) and `gh run download`. The workflow files are read through the contents API on the chosen branch, and parsed with the bundled `yaml.js` (yaml 2.8.1, ISC). The segmented control, buttons, fields and headings come from the repository's shared `controls.js`. In the full layout the block is optional and hidden in the file: **CI Dash** in tradaonl Settings → Features shows and hides it, and the tab bar's ⋯ menu has **CI** (Ctrl+Cmd+A, Alt+Shift+A on Windows).

## Watch out

Start no `git` or `gh` by itself while the panel is hidden or another app is in front, and none at all with the feature off: a hidden copy stays alive, and its timer keeps firing. A run can deploy, publish or change data: freeze the question when it opens, check on the red button that it is still the one on screen and still for the repository and machine the panel shows, and never let Enter or a second press send it again. Pass every input as a string with `-f` (`inputs[name]=value`), so no value is read as a file or a number. An artifact name can hold any character: keep it inside its folder. A repository can commit a symbolic link where the download goes (`.ci-dash`, `.ci-dash/artifacts`, a run's folder): before each download, on the repository's machine, refuse a link on the way or in the folder and a folder that resolves outside `.ci-dash/artifacts`. Keep the panel on the focused repository: a lookup or a read begun for another one must land nowhere, and a run dispatched just before a switch is not opened in the new repository. GitHub may not answer the new run's id: then look for it among the dispatch runs of that workflow, branch and person newer than before the dispatch, on the panel's timer. A download can take minutes: give it Herdr's longest `exec` timeout.

## Done when

Open a repository with a workflow running: it is under IN PROGRESS, and moves to PASSED or NEEDS ATTENTION within 15 seconds of ending. Hide the panel and see no `gh` run until it shows again. In Dispatch, pick a workflow with inputs, fill them, press Enter in a field: nothing starts. Review…: the question lists every value; Cancel, and nothing starts; Run workflow, and the new run opens under Runs. Download an artifact and find it under `.ci-dash/artifacts/`.
