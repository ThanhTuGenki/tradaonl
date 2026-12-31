# Triage

Pick a level before any work. If the user already named one, use it.

## Signals

Look at the request and the code it touches. Each signal that holds pushes the level up.

| Signal | Example |
|---|---|
| Public interface changes | API, CLI flags, file formats, exported functions |
| Critical area named in the repo's `AGENTS.md` | auth, billing, migrations |
| Concurrency or locking | shared files, queues, retries |
| Wide scope | several modules or packages |
| Open product or architecture decision | two reasonable designs, no answer yet |
| Data that is hard to undo | DB schema, deletes, migrations of stored data |
| No precedent in the repo | first of its kind here |

## Levels

| Level | When | Flow |
|---|---|---|
| small | One place, no API/DB/data change, nothing to decide | Do it now with a test; no flow (small.md) |
| medium | A few places, clear requirements | Short spec and plan in one file, one approval, then PRs |
| large | API, DB or data change; several modules; open questions | Spec approval, then plan approval (parts), one PR per part |

## Steps

1. Read enough code to judge; cite `file:line` for what you found.
2. Propose a level with the signals that decided it, in two or three lines.
3. Let the user choose. Do not start until they answer.
4. Then:
   - small, now: read small.md.
   - small, later: run `hub item add "<text>" --from triage` and stop.
   - The title is one short sentence in plain words: what changes, for whom (`Limit wrong-password tries on login`), not a code name (`auth-rl-throttle`).
   - medium: run `hub new "<title>" --level medium`, then read plan.md.
   - large: run `hub new "<title>" --level large`, then read spec.md.
5. If the work has a Notion task, add `--notion <url>` to `hub new`.

`hub new` prints the flow id; use it in every later command.
If `hub` reports no project for this repo, ask, then run `hub project init`.
