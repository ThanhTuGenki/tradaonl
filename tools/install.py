#!/usr/bin/env python3
"""Install tradaonl into a Herdr home (default ~/.config/herdr-app).

    python3 tools/install.py            # mods, layout, keys, Architect CLI and skill
    python3 tools/install.py --no-architect-setup
    python3 tools/install.py --no-hub-setup
    python3 tools/install.py --dry-run  # show what would change

Steps:
1. Back up keys.json to keys.json.bak-before-tradaonl (once; an existing backup is kept).
2. Copy every packages/*/mods/*, themes/*.json and layouts/tradaonl.json into the home
   (docs/sync-mods.py; other themes of the home are left alone).
3. Merge keys.json: the "layout:tradaonl" section is ours and is replaced whole; in every
   other section only keys the home does not bind yet are added, nothing is overwritten.
4. Run Architect's setup (its `architect` CLI and the /architect skill for the agents found).
5. Run Hub's setup (its `hub` CLI, the /hub skill, deny rules and a CLAUDE.md block for Claude Code).
6. Run `herdr-app check` on each mod and report failures.

It never switches your layout: pick "tradaonl" with Cmd+Shift+L when you're ready.
"""

import argparse
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OURS = "layout:tradaonl"


def home_dir(arg):
    return Path(arg or os.environ.get("HERDR_APP_HOME") or "~/.config/herdr-app").expanduser()


def merge_keys(home, dry_run):
    path = home / "keys.json"
    theirs = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
    ours = json.loads((ROOT / "keys.json").read_text(encoding="utf-8"))
    added, skipped = [], []
    merged = dict(theirs)
    for section, bindings in ours.items():
        if section == OURS:
            merged[section] = bindings
            continue
        current = dict(merged.get(section, {}))
        for key, action in bindings.items():
            if key not in current:
                current[key] = action
                added.append(f"{section}: {key} -> {action}")
            elif current[key] != action:
                skipped.append(f"{section}: {key} (yours: {current[key]}, tradaonl: {action})")
        merged[section] = current
    print(f"keys: {OURS} set ({len(ours[OURS])} keys); {len(added)} added elsewhere; {len(skipped)} left as yours")
    for line in skipped:
        print("  kept yours:", line)
    if dry_run:
        return
    backup = home / "keys.json.bak-before-tradaonl"
    if path.exists() and not backup.exists():
        shutil.copy2(path, backup)
        print(f"keys: backup at {backup}")
    tmp = path.with_name(".keys.json.tradaonl")
    tmp.write_text(json.dumps(merged, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    os.replace(tmp, path)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--home")
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--no-architect-setup", action="store_true")
    parser.add_argument("--no-hub-setup", action="store_true")
    args = parser.parse_args()
    home = home_dir(args.home)
    if not home.is_dir():
        sys.exit(f"No Herdr home at {home}: start Herdr once, or pass --home")

    sync = [sys.executable, "-I", str(ROOT / "docs" / "sync-mods.py"), "--home", str(home)]
    if args.dry_run:
        subprocess.run([*sync, "--check"])
    else:
        subprocess.run(sync, check=True)

    merge_keys(home, args.dry_run)

    if not args.dry_run and not args.no_architect_setup:
        node = shutil.which("node")
        if node:
            subprocess.run([node, str(home / "mods" / "architect" / "bin" / "architect.mjs"), "setup"])
        else:
            print("architect: node not found, skipped setup (needs Node 20+)")

    if not args.no_hub_setup:
        node = shutil.which("node")
        if node:
            cmd = [node, str(home / "mods" / "hub" / "bin" / "hub.mjs"), "setup"]
            if args.dry_run:
                cmd.append("--dry-run")
            if Path(cmd[1]).exists():
                print("hub setup: adds deny rules and a block to ~/.claude/CLAUDE.md; skip with --no-hub-setup")
                code = subprocess.run(cmd).returncode
                if code != 0:
                    print(f"hub setup: failed with exit code {code}")
            else:
                print("hub: not installed in the home yet, skipped setup (run without --dry-run first)")
        else:
            print("hub: node not found, skipped setup (needs Node 20+)")

    if args.dry_run:
        return
    herdr = shutil.which("herdr-app")
    if not herdr:
        print("herdr-app not on PATH: skipped checks")
        return
    failed = []
    for manifest in sorted(ROOT.glob("packages/*/mods/*/mod.json")):
        name = manifest.parent.name
        r = subprocess.run([herdr, "check", str(home / "mods" / name)], capture_output=True, text=True)
        if r.returncode:
            failed.append((name, (r.stdout + r.stderr).strip()))
    print(f"check: {len(list(ROOT.glob('packages/*/mods/*/mod.json'))) - len(failed)} mods ok, {len(failed)} failed")
    for name, out in failed:
        print(f"--- {name}\n{out}")


if __name__ == "__main__":
    main()
