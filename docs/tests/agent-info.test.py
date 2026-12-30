"""Tests of agent-info.py: python3 docs/tests/agent-info.test.py. A fake ~/.claude (made up here, never a real one) in a temporary folder."""
from importlib import util
from pathlib import Path
import json
import os
import stat
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "packages/spaces-sidebar/mods/spaces-sidebar/agent-info.py"
sys.dont_write_bytecode = True


def load(home):
    os.environ["HOME"] = str(home)
    os.environ.pop("TRADAONL_AGENTS_CACHE", None)
    spec = util.spec_from_file_location("agent_info", SCRIPT)
    mod = util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def line(**o):
    return json.dumps(o, separators=(",", ":"))


def reply(usage, model="claude-opus-5-5", **o):
    return line(type="assistant", message={"model": model, "usage": usage, "content": [{"type": "text", "text": "SECRET-REPLY"}]}, **o)


def request(model="claude-opus-5-5", effort="high", **o):
    return line(type="api-request", params={"model": model, "output_config": {"effort": effort}}, **o)


class AgentInfo(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.home = Path(self.tmp.name)
        self.ai = load(self.home)
        self.ai.terminal_of = lambda pid: {os.getpid(): "t9"}.get(pid)

    def tearDown(self):
        self.tmp.cleanup()

    def session(self, lines, session="abc-123", cwd="/work/demo", pid=None):
        (self.home / ".claude/sessions").mkdir(parents=True, exist_ok=True)
        (self.home / ".claude/sessions/1.json").write_text(json.dumps({"pid": pid or os.getpid(), "sessionId": session, "cwd": cwd}))
        folder = self.home / ".claude/projects" / self.ai.re.sub(r"[^A-Za-z0-9]", "-", cwd)
        folder.mkdir(parents=True, exist_ok=True)
        (folder / f"{session}.jsonl").write_text("\n".join(lines) + "\n")

    def run_main(self, *terminals):
        import io
        from contextlib import redirect_stdout
        out = io.StringIO()
        with redirect_stdout(out):
            self.ai.main(list(terminals))
        return json.loads(out.getvalue())

    def test_model_effort_and_context_from_the_transcript_tail(self):
        usage = {"input_tokens": 10, "cache_read_input_tokens": 80000, "cache_creation_input_tokens": 10000}
        self.session([line(type="user", message={"content": "SECRET-PROMPT"}), request(), reply({"input_tokens": 1}), request(effort="max"), reply(usage)])
        got = self.run_main("t9")
        self.assertEqual(got, {"t9": {"model": "Opus 5.5", "effort": "max", "context": 9}})  # 90010 of 1M

    def test_cache_file_holds_only_the_three_fields_in_a_private_folder(self):
        self.session([request(), reply({"input_tokens": 500000})])
        self.run_main("t9")
        out = self.home / ".cache/tradaonl/agents"
        self.assertEqual(stat.S_IMODE(out.stat().st_mode), 0o700)
        text = (out / "t9.json").read_text()
        self.assertEqual(set(json.loads(text)), {"model", "effort", "context"})
        for secret in ("SECRET", "abc-123", "/work", str(self.home)):
            self.assertNotIn(secret, text)
        self.assertEqual([p.name for p in out.iterdir()], ["t9.json"])  # no temporary file left

    def test_window_is_200k_before_the_5_family_and_1m_for_1m_ids(self):
        self.assertEqual(self.ai.context_pct({"input_tokens": 100000}, "claude-sonnet-4-5"), 50)
        self.assertEqual(self.ai.context_pct({"input_tokens": 100000}, "claude-sonnet-4-5[1m]"), 10)
        self.assertEqual(self.ai.context_pct({"input_tokens": 100000}, "claude-opus-5-5"), 10)
        self.assertEqual(self.ai.context_pct({"input_tokens": 300000}, "claude-sonnet-4-5"), 30)  # over 200k: it is the 1M one
        self.assertEqual(self.ai.context_pct({"input_tokens": 5_000_000}, "claude-opus-5-5"), 100)  # clamped
        self.assertEqual(self.ai.context_pct({}, "claude-opus-5-5"), 0)

    def test_only_asked_terminals_are_read(self):
        self.session([request(), reply({"input_tokens": 1000})])
        self.assertEqual(self.run_main("t1"), {})
        self.assertEqual(list(self.run_main("t1", "t9")), ["t9"])
        self.assertEqual(self.run_main(), {})

    def test_a_missing_transcript_gives_empty_details_and_a_dead_process_none(self):
        self.session([request()], session="other")
        (self.home / ".claude/projects/-work-demo/other.jsonl").unlink()
        self.assertEqual(self.run_main("t9"), {"t9": {"model": None, "effort": None, "context": None}})
        self.session([request()], pid=2 ** 22 + 12345)
        self.assertEqual(self.run_main("t9"), {})

    def test_a_subagent_reply_and_a_side_request_are_skipped(self):
        self.session([request(effort="low"), reply({"input_tokens": 100000}, model="claude-sonnet-4-5"),
                      reply({"input_tokens": 190000}, isSidechain=True), line(type="api-request", querySource="compact", params={"model": "x", "output_config": {"effort": "min"}})])
        got = self.run_main("t9")["t9"]
        self.assertEqual((got["effort"], got["context"]), ("low", 10))

    def test_a_long_transcript_is_read_from_its_end(self):
        filler = [line(type="user", message={"content": "x" * 2000}) for _ in range(400)]  # about 800 KB, past one chunk
        self.session([request(effort="medium"), reply({"input_tokens": 100000})] + filler)
        self.assertEqual(self.run_main("t9")["t9"]["effort"], "medium")

    def test_stale_files_go_after_a_minute(self):
        self.session([request(), reply({"input_tokens": 1})])
        out = self.home / ".cache/tradaonl/agents"
        out.mkdir(parents=True)
        old, fresh = out / "t5.json", out / "t6.json"
        old.write_text("{}"), fresh.write_text("{}")
        os.utime(old, (1, 1))
        self.run_main("t9")
        self.assertFalse(old.exists())
        self.assertTrue(fresh.exists())

    def test_old_temporary_files_go(self):
        self.session([request(), reply({"input_tokens": 1})])
        out = self.home / ".cache/tradaonl/agents"
        out.mkdir(parents=True)
        old, fresh = out / "t5.json.123.tmp", out / "t6.json.124.tmp"
        old.write_text("{}"), fresh.write_text("{}")
        os.utime(old, (1, 1))
        self.run_main("t9")
        self.assertFalse(old.exists())
        self.assertTrue(fresh.exists())

    def two_sessions(self, newer):
        # Two live sessions (this process and its parent) in terminal t9; `newer` is the one whose transcript is newer.
        sessions = self.home / ".claude/sessions"
        sessions.mkdir(parents=True, exist_ok=True)
        folder = self.home / ".claude/projects/-work-demo"
        folder.mkdir(parents=True, exist_ok=True)
        pids = {"a": os.getpid(), "b": os.getppid()}
        for name, effort in (("a", "low"), ("b", "max")):
            (sessions / f"{name}.json").write_text(json.dumps({"pid": pids[name], "sessionId": f"s-{name}", "cwd": "/work/demo"}))
            p = folder / f"s-{name}.jsonl"
            p.write_text(request(effort=effort) + "\n" + reply({"input_tokens": 1}) + "\n")
            os.utime(p, (1000 if name != newer else 2000,) * 2)
        self.ai.terminal_of = lambda pid: "t9"
        return sessions

    def test_the_newest_transcript_wins_whatever_the_glob_order(self):
        for newer, effort in (("a", "low"), ("b", "max")):
            for order in (sorted, lambda x: sorted(x, reverse=True)):
                sessions = self.two_sessions(newer)
                real = self.ai.glob.glob
                self.ai.glob.glob = lambda pat, real=real, order=order: order(real(pat))
                try:
                    self.assertEqual(self.run_main("t9")["t9"]["effort"], effort)
                finally:
                    self.ai.glob.glob = real

    def test_a_cache_folder_with_glob_characters_only_cleans_itself(self):
        out = self.home / "cache[x]"
        sibling = self.home / "cachex"
        sibling.mkdir()
        out.mkdir()
        for d in (out, sibling):
            (d / "t5.json").write_text("{}")
            os.utime(d / "t5.json", (1, 1))
        self.session([request(), reply({"input_tokens": 1})])
        self.ai.OUT = str(out)
        self.run_main("t9")
        self.assertFalse((out / "t5.json").exists())
        self.assertTrue((sibling / "t5.json").exists())
        self.assertTrue((out / "t9.json").exists())

    def test_model_names(self):
        self.assertEqual(self.ai.model_name("claude-opus-5-5"), "Opus 5.5")
        self.assertEqual(self.ai.model_name("us.anthropic.claude-sonnet-4-5-v1:0"), "Sonnet 4.5")
        self.assertIsNone(self.ai.model_name(None))


if __name__ == "__main__":
    unittest.main()
