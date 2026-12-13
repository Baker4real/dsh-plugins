import json
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from scripts.pressure_history import locate, report


def event(kind, ms, **data):
    return {"type": kind, "time": ms, "data": data}


def message(ms, step, turn=1):
    return event("assistant/message", ms, turn=turn, step=step,
                 usage={"inputTokens": 10, "cacheReadTokens": 20, "cacheWriteTokens": 5,
                        "outputTokens": 70, "totalTokens": 105})


def attempt(ms, key, source):
    return [event("compaction/start", ms, compactionId=key, turn=1),
            event("compaction/summary", ms + 1, compactionId=key, shadowedSeqs=[source], summary=["PRIVATE"]),
            dict(event("user/message", ms + 2, source={"kind": "compact-checkpoint", "compactionId": key}),
                 seq=source + 1, surfaceOp={"op": "replace"}),
            event("compaction/end", ms + 3, compactionId=key, turn=1)]


class PressureHistory(unittest.TestCase):
    def test_only_durable_replacements_and_adjacent_steps_count(self):
        records = [message(10, 1), *attempt(15, "first", 0), *attempt(20, "second", 1),
                   message(30, 2), message(1000, 1, 2), message(1007, 2, 2), message(1010, 4, 2)]
        result = report(enumerate(records, 1), limit=1)
        self.assertEqual((result["committed"], result["checkpointOnly"], result["durationMs"]), (2, 1, 6))
        self.assertEqual((result["gapCount"], result["medianGapMs"]), (2, 13.5))
        self.assertEqual(len(result["recent"]), 1)
        row = result["recent"][0]
        self.assertEqual((row["start"], row["end"], row["before"], row["after"]), (6, 9, 35, 35))
        self.assertNotIn("PRIVATE", json.dumps(result))

    def test_partial_records_missing_usage_and_cross_turn_do_not_fabricate_samples(self):
        records = [event("assistant/message", None, turn=1, step=1),
                   event("compaction/start", 2, compactionId="a", turn=1),
                   event("compaction/end", 7, compactionId="different"),
                   event("compaction/start", 9, compactionId="b", turn=1),
                   event("compaction/end", 14, compactionId="b", error="PRIVATE"),
                   message(19, 1, 2)]
        result = report(enumerate(records, 1))
        self.assertEqual((result["unclosed"], result["unmatchedEnds"], result["withoutReplacement"]), (1, 1, 1))
        self.assertIsNone(result["medianGapMs"])
        self.assertIsNone(result["recent"][0]["before"])
        self.assertIsNone(result["recent"][0]["after"])
        self.assertNotIn("PRIVATE", json.dumps(result))

    def test_error_evidence_does_not_need_timestamps_or_disclose_messages(self):
        records = [{"type": "compaction/start", "data": {"compactionId": "a"}},
                   event("compaction/end", 5, compactionId="a", error="HTTP 502 PRIVATE"),
                   event("compaction/start", 7, compactionId="b"),
                   event("compaction/end", 8, compactionId="b"), *attempt(10, "c", 0)]
        result = report(enumerate(records, 1))
        self.assertEqual([row["hasError"] for row in result["recent"]], [True, False, False])
        self.assertEqual(result["unknownDurations"], 1)
        self.assertIsNone(result["recent"][0]["durationMs"])
        self.assertNotIn("PRIVATE", json.dumps(result))

    def test_session_selection_requires_one_exact_match(self):
        with TemporaryDirectory() as root:
            home = Path(root)
            for name in ["..", "a/b", "a\\b", "", "missing"]:
                with self.assertRaises(ValueError):
                    locate(home, name)
            for project in ("a", "b"):
                path = home / "sessions" / project / "wanted" / "session.v4.jsonl.zstd"
                path.parent.mkdir(parents=True)
                path.touch()
                if project == "a":
                    self.assertEqual(locate(home, "wanted"), path)
            with self.assertRaisesRegex(ValueError, "2 matches"):
                locate(home, "wanted")
