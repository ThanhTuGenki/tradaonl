# CI Dash

The GitHub Actions runs of the project you are in, in the right panel: what runs, what failed and why, a workflow started by hand, and a run's artifacts downloaded into the project. The panel reads GitHub with [`gh`](https://cli.github.com), which must be installed and signed in (`gh auth login`) on the machine the project is on. It writes to GitHub only after a question with a red button: to start a workflow, rerun a run or cancel one.

![The CI panel with a run in progress, a failed one and the runs that passed, beside an agent at work](images/ci-dash.webp)

*The Runs tab. The runs, workflows and names in the pictures are made up.*

- **Open it** with **CI** in the tradaonl tab bar's **⋯** menu, or Ctrl+Cmd+A (Alt+Shift+A on Windows). Choosing it again closes it. Not in the menu? Check that **CI Dash** is on in [tradaonl Settings → Features](tradaonl-settings.md).
- **The project.** The panel follows the active tab's terminal to its repository, on this computer or another machine, as the Issues panel does. With the editor or a diff focused, it keeps the repository of the tab's terminal. A folder that is not a Git repository, or a repository with no GitHub remote, shows that in a line, and nothing is read. A repository on another GitHub host is read from that host and shows as `host/owner/name`.
- **When it reads.** Only while the panel is on screen and Herdr is the active app, and never with the feature off. Every 12 seconds while a run is queued or running, else every minute; at once when the panel shows again or you go to another project. The refresh button, and **CI: Refresh** in the command palette, read the tab you are on now.
- **Runs** lists the latest 30 runs under In progress, Needs attention (failed, timed out, waiting for an approval), Passed and Other (cancelled, skipped). A run is its title and age, then its state in a word, the workflow, the branch, its number, the event when it is not a push, the attempt and how long it took. A run you saw running that ends while the panel shows posts a notification.
- **A run.** Click it for its jobs and each job's steps, with their state and time, and once it ended its artifacts. The arrow icon opens it on GitHub; a click on a job opens that job there. **Rerun…** (an ended run) and **Cancel run…** (a running one) ask first: see below.
- **Dispatch** lists the workflows of the default branch that can be started by hand (`on: workflow_dispatch`). Pick one, then a branch (the default first, then the one you are on), then fill its inputs: a field for text, numbers and environments, a switch for a boolean, a row of buttons for a choice. Each starts at the workflow's default. The inputs are read from the workflow file on the branch you picked, since that file is what runs. **Review…** checks that required inputs are filled, numbers are numbers and choices are among the options.
- **Artifacts** lists the repository's latest 100 artifacts under the run they came from, with their size. Expired ones are dimmed and can't be downloaded.
- **Escape** goes back one step: the question, then the open run, then a step of Dispatch.

## It asks before it writes

A workflow can deploy, publish or change data, so nothing is sent to GitHub without a question:

- **Run workflow.** Review… opens a box that names the repository, the machine when the project is on another one, the workflow and its file, the branch and every input value. **Cancel** sends nothing. The red **Run workflow** button starts the run with exactly the values shown, and then the Runs tab opens the new run. Enter in a field of the form never starts a run, and pressing the button again while it sends does nothing.
- **Rerun…** and **Cancel run…** show the same kind of box: the repository, the workflow, the run and its branch, with Cancel and a red **Rerun** or **Cancel run** button.

## Downloads

A click on an artifact (or Enter or Space on its row) downloads it with `gh run download` into the repository, on the machine the repository is on:

```
<repository>/.ci-dash/artifacts/<run id>/<artifact name>/
```

The Artifacts tab says so above the list, and the row shows that folder once the download is done. The first download also writes `.ci-dash/.gitignore` (`*`), so the downloads stay out of `git status`. There is no setting for the folder.

The check before a download is a short POSIX `sh` script run on the machine the repository is on: it needs `sh` there (on Windows, Git for Windows' `sh.exe`).

A repository could commit a symbolic link at `.ci-dash`, `.ci-dash/artifacts` or a folder under it, pointing outside the checkout. The panel looks before it downloads: a link on the way, a link in the artifact's folder, a file where a folder goes, or a folder that resolves outside `.ci-dash/artifacts` stops the download with what it found, and nothing is written. An artifact's name becomes one folder name: `/`, `\`, `:` and `..` are replaced with `_`.

## Limits

- GitHub only (github.com or a GitHub Enterprise host `gh` is signed in to); no Forgejo or GitLab.
- In a fork with an `upstream` remote, `gh` takes the upstream repository unless `gh repo set-default` chose another, as in the Issues panel. The header and every question name the repository.
- A folder that is no Git repository, or has no GitHub remote, is looked at again each time you go back to it, so `git init` or `git remote add` there shows at once.
- Hide Names does not take part: the panel shows the repository, workflow, branch and run names as they are. Turn the panel off or close it before sharing your screen.
- Reruns run all jobs again; rerunning only the failed jobs is on GitHub.
- A workflow's inputs are read with a YAML parser; an input of a type GitHub doesn't know is shown as text, with a note.
