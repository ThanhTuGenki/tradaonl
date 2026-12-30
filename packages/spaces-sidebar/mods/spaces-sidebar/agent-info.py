#!/usr/bin/env python3
# Adapted from Over9k (herunan/herdr-over9k, commit 617c8cbb6515, MIT, LICENSES/MIT-herdr-over9k.txt):
# over9k-sidebar/mods/over9k-chat/claude-info.py. Changes: macOS and Linux only (Windows prints
# nothing); takes the Herdr terminals to look at as arguments; keeps only model, effort and context;
# writes no file (only prints); reads the conversation's tail in chunks, only as far back as the
# last reply and request.
#
# What the sidebar shows under each Claude Code agent, from Claude Code's own files:
#   ~/.claude/sessions/<pid>.json   each running Claude Code: its session and folder
#   the process's HC_TERMINAL_ID    which Herdr terminal it runs in (/proc/<pid>/environ on Linux,
#                                   `ps -wwE` on macOS). Privacy: the process environment can hold
#                                   secrets. Only the HC_TERMINAL_ID value is taken out of it; the
#                                   rest is dropped in memory, never stored, printed or logged.
#   ~/.claude/projects/<folder>/<session>.jsonl   its conversation: model, effort (the last API
#                                   request) and context (the last reply's token usage)
# Prints {"model","effort","context"} for each terminal asked for, as one JSON object keyed by
# terminal, and writes nothing: the sidebar keeps the answer in memory. No prompt, transcript text,
# path or session id is kept. Python 3, standard library.
#   usage: agent-info.py <terminal>...
import glob, json, os, re, subprocess, sys

HOME = os.path.expanduser("~")
CHUNK = 256 * 1024  # read the conversation from its end, this much at a time
LIMIT = 4 * 1024 * 1024  # and never further back than this
TERMINAL = re.compile(r"[A-Za-z0-9_.-]+")


def alive(pid):
    try:
        os.kill(pid, 0)
        return True
    except PermissionError:
        return True
    except (OSError, ValueError):
        return False


def terminal_of(pid):
    # Linux: the process's environment; macOS: ps shows it for your own processes.
    # Only HC_TERMINAL_ID leaves this function.
    try:
        with open(f"/proc/{pid}/environ", "rb") as f:
            for kv in f.read().split(b"\0"):
                if kv.startswith(b"HC_TERMINAL_ID="):
                    return kv.split(b"=", 1)[1].decode()
        return None
    except FileNotFoundError:
        pass
    except OSError:
        return None
    try:
        out = subprocess.run(["ps", "-wwE", "-p", str(pid), "-o", "command="], capture_output=True, text=True, timeout=3).stdout
        m = re.search(r"(?:^|\s)HC_TERMINAL_ID=(\S+)", out)
        return m.group(1) if m else None
    except Exception:
        return None


def transcript_of(session, cwd):
    if not session or not re.fullmatch(r"[A-Za-z0-9_-]+", str(session)):
        return None
    base = os.path.join(HOME, ".claude", "projects")
    if cwd:
        p = os.path.join(base, re.sub(r"[^A-Za-z0-9]", "-", cwd), f"{session}.jsonl")
        if os.path.isfile(p):
            return p
    found = glob.glob(os.path.join(base, "*", f"{session}.jsonl"))
    return found[0] if found else None


def model_name(mid):
    # "claude-opus-5-5" -> "Opus 5.5"; Bedrock's "us.anthropic.claude-opus-5-5-v1:0" too.
    if not mid:
        return None
    m = re.search(r"claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?![\d])", mid)
    if not m:
        return mid
    return f"{m.group(1).capitalize()} {m.group(2)}{'.' + m.group(3) if m.group(3) else ''}"


def window(mid, used):
    # The context window: 1M for [1m] models and the 5 family on; 200k before; more used than
    # that means it is the 1M one.
    if mid and "[1m]" in mid:
        return 1_000_000
    m = re.search(r"claude-[a-z]+-(\d+)", mid or "")
    w = 1_000_000 if m and int(m.group(1)) >= 5 else 200_000
    return 1_000_000 if used > w else w


def context_pct(usage, mid):
    # round(100 * (input + cache_read + cache_creation) / window), 0-100.
    used = sum(int(usage.get(k) or 0) for k in ("input_tokens", "cache_read_input_tokens", "cache_creation_input_tokens"))
    return max(0, min(100, round(used * 100 / window(mid, used))))


def read(path):
    # {"model","effort","context"} from the end of the conversation: its last reply (usage) and
    # last main-thread API request (model, effort). Chunks of CHUNK from the end, until both are
    # found or LIMIT is passed.
    reply = request = None
    with open(path, "rb") as f:
        f.seek(0, 2)
        size = f.tell()
        end, carry = size, b""
        while end > 0 and size - end < LIMIT and not (reply and request):
            start = max(0, end - CHUNK)
            f.seek(start)
            lines = (f.read(end - start) + carry).split(b"\n")
            end = start
            carry = b""
            if end > 0:
                carry, lines = lines[0], lines[1:]  # the first line may be cut: it ends the next chunk
            for raw in reversed(lines):
                if reply and request:
                    break
                if (reply is None and b'"type":"assistant"' in raw) or (request is None and b'"type":"api-request"' in raw):
                    try:
                        j = json.loads(raw)
                    except Exception:
                        continue
                    if j.get("type") == "assistant" and reply is None and (j.get("message") or {}).get("usage") and not j.get("isSidechain"):
                        reply = j
                    elif j.get("type") == "api-request" and request is None and j.get("querySource", "repl_main_thread") == "repl_main_thread":
                        request = j
    params = (request or {}).get("params") or {}
    mid = params.get("model") or ((reply or {}).get("message") or {}).get("model")
    effort = (params.get("output_config") or {}).get("effort") or (params.get("effort") or {}).get("effort")
    return {
        "model": model_name(mid),
        "effort": effort if isinstance(effort, str) else None,
        "context": context_pct(reply["message"]["usage"], mid) if reply else None,
    }


def collect(wanted):
    found, newest = {}, {}
    for f in glob.glob(os.path.join(glob.escape(HOME), ".claude", "sessions", "*.json")):
        try:
            with open(f, encoding="utf-8") as fh:
                s = json.load(fh)
            pid = int(s.get("pid"))
        except Exception:
            continue
        if not alive(pid):
            continue
        term = terminal_of(pid)
        if not term or not TERMINAL.fullmatch(term) or term not in wanted:
            continue
        path = transcript_of(s.get("sessionId"), s.get("cwd"))
        # Two live sessions in one terminal (a nested `claude -p` inherits HC_TERMINAL_ID): the one
        # whose transcript was written last is the agent the terminal shows.
        try:
            at = os.path.getmtime(path) if path else 0
        except OSError:
            at = 0
        if term in newest and newest[term] >= at:
            continue
        try:
            found[term] = read(path) if path else {"model": None, "effort": None, "context": None}
            newest[term] = at
        except Exception:
            continue
    return found


def main(argv):
    if os.name == "nt":
        json.dump({}, sys.stdout)
        return
    wanted = {a for a in argv if TERMINAL.fullmatch(a)}
    found = collect(wanted) if wanted else {}
    json.dump(found, sys.stdout, separators=(",", ":"))


if __name__ == "__main__":
    main(sys.argv[1:])
