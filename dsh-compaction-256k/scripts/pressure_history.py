"""Read one DSH session through retro. Emit only numeric pressure diagnostics."""
import argparse
import collections
import json
import os
from pathlib import Path
import re
import statistics
import sys


def locate(home, session_id):
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,128}", session_id or ""):
        raise ValueError("supply one exact session ID")
    root = home / "sessions"
    paths = [p / session_id / "session.v4.jsonl.zstd" for p in root.iterdir() if p.is_dir()] if root.is_dir() else []
    found = [p for p in paths if p.is_file()]
    if len(found) != 1:
        raise ValueError(f"{len(found)} matches for the requested session, expected 1")
    return found[0]


def number(value):
    return value if type(value) is int and value >= 0 else None


def request_input(usage):
    if not isinstance(usage, dict):
        return None
    counts = [number(usage.get("inputTokens")), number(usage.get("cacheReadTokens", 0)),
              number(usage.get("cacheWriteTokens", 0))]
    return None if None in counts else sum(counts)


def report(records, limit=5):
    active, checkpoints, recent = {}, set(), collections.deque(maxlen=limit)
    gaps = []
    previous = None
    committed = repeated = unmatched = unchanged = elapsed = unpriced = 0
    for line, record in records:
        kind, data = record.get("type"), record.get("data")
        if not isinstance(data, dict):
            continue
        now, turn = number(record.get("time")), number(data.get("turn"))
        key = data.get("compactionId")
        if kind == "assistant/message":
            step, tokens = number(data.get("step")), request_input(data.get("usage"))
            if previous and turn is not None and previous[0] == turn:
                _, prev_step, prev_time, _ = previous
                if (prev_step is not None and step == prev_step + 1 and now is not None
                        and prev_time is not None and now >= prev_time):
                    gaps.append(now - prev_time)
            for row in reversed(recent):
                if row["turn"] == turn and "after" not in row and turn is not None:
                    row["after"] = tokens
            previous = turn, step, now, tokens
        elif kind == "compaction/start" and isinstance(key, str):
            before = previous[3] if previous and turn is not None and previous[0] == turn else None
            active[key] = dict(turn=turn, start=line, time=now, before=before, replaced=False, checkpointOnly=False)
        elif kind == "compaction/summary" and isinstance(key, str) and key in active:
            seqs = data.get("shadowedSeqs")
            if isinstance(seqs, list):
                active[key]["nodes"] = len(seqs)
                active[key]["checkpointOnly"] = len(seqs) == 1 and number(seqs[0]) in checkpoints
        elif kind == "user/message":
            source, op = data.get("source"), record.get("surfaceOp")
            if isinstance(source, dict) and source.get("kind") == "compact-checkpoint":
                seq = number(record.get("seq"))
                if seq is not None:
                    checkpoints.add(seq)
                owner = source.get("compactionId")
                if isinstance(owner, str) and owner in active and isinstance(op, dict) and op.get("op") == "replace":
                    active[owner]["replaced"] = True
        elif kind == "compaction/end":
            row = active.pop(key, None) if isinstance(key, str) else None
            if row is None:
                unmatched += 1
                continue
            start = row.pop("time")
            duration = now - start if None not in (now, start) and now >= start else None
            elapsed += duration or 0
            unpriced += duration is None
            row.update(end=line, durationMs=duration, hasError=data.get("error") is not None)
            committed += row["replaced"]
            unchanged += not row["replaced"]
            repeated += row["replaced"] and row["checkpointOnly"]
            recent.append(row)
    for row in recent:
        row.setdefault("after", None)
    return dict(committed=committed, withoutReplacement=unchanged, checkpointOnly=repeated,
                unclosed=len(active), unmatchedEnds=unmatched, durationMs=elapsed, unknownDurations=unpriced,
                gapCount=len(gaps), medianGapMs=statistics.median(gaps) if gaps else None, recent=list(recent))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--session", default=os.getenv("DSH_SESSION_ID"))
    parser.add_argument("--limit", type=int, choices=range(1, 21), default=5)
    args = parser.parse_args()
    if not os.getenv("DSH_HOME"):
        parser.error("DSH_HOME is required")
    home = Path(os.environ["DSH_HOME"])
    try:
        path = locate(home, args.session)
    except ValueError as exc:
        parser.error(str(exc))
    if sys.version_info < (3, 14):
        parser.error("compressed session history requires Python 3.14+")
    reader = home / "skills" / "retro" / "scripts" / "transcripts.py"
    if not reader.is_file():
        parser.error("install the retro skill under DSH_HOME/skills first")
    sys.path.insert(0, str(reader.parent))
    from transcripts import read_records
    try:
        result = report(read_records(path), args.limit)
    except Exception as exc:
        parser.error(f"cannot read session ({type(exc).__name__})")
    print(json.dumps(result))


if __name__ == "__main__":
    main()
