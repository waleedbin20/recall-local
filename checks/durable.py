"""Integration check for a frozen Recall engine. Uses a disposable synthetic vault."""

import sys
import json, os, subprocess, tempfile, time, sqlite3
from pathlib import Path
from statistics import median
from time import perf_counter as now

with tempfile.TemporaryDirectory() as root:
    home = Path(root)
    env = dict(
        os.environ,
        HOME=root,
        USERPROFILE=root,
        CLAUDE_CONFIG_DIR=root + "/.claude",
        CODEX_HOME=root + "/.codex",
    )
    exe = str(
        Path(
            sys.argv[1]
            if len(sys.argv) > 1
            else "desktop/out/linux-unpacked/resources/engine/recall-engine"
        ).resolve()
    )

    def start():
        return subprocess.Popen(
            [exe, "--vault", str(home / "test.db")],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            env=env,
            text=True,
        )

    def call(method, **a):
        print(json.dumps(dict(id=1, method=method, args=a)), file=p.stdin, flush=True)
        ret = json.loads(p.stdout.readline())
        assert "result" in ret, ret
        return ret["result"]

    folder = home / ".claude/projects/Atlas"
    folder.mkdir(parents=True)

    def row(i, j, s):
        return (
            json.dumps(
                dict(
                    type="user",
                    sessionId=f"session-{i}",
                    uuid=f"id-{i}-{j}",
                    timestamp=f"2026-03-{j+1:02d}T10:00:00Z",
                    cwd=root + "/Atlas",
                    message=dict(content=s),
                )
            )
            + "\n"
        )

    topics = [
        "email notification schedules",
        "invoice totals",
        "product label font sizes",
        "shipping options",
        "order buttons",
        "basket controls",
        "user permissions",
        "homepage layout",
        "support chat",
        "translation settings",
    ]
    for i in range(100):
        with (folder / f"{i}.jsonl").open("w") as f:
            for j in range(20):
                text = f"Review {topics[(i+j)%10]} for issue {200*i+j}. Include tests for the mobile client."
                if i == 1 and j == 2:
                    text = "Use SQLite for our prototype."
                if i == 72 and j == 18:
                    text = "Switch to PostgreSQL for concurrent writes."
                if i == 30 and j == 10:
                    text = "Add a password reset link to the login page."
                f.write(row(i, j, text))
    t = now()
    p = start()
    call("sources", sources=["claude"])
    for _ in range(1000):
        status = call("status")
        if status["phase"] == "embedding" and status["done"] >= 192:
            break
        time.sleep(0.02)
    assert status["phase"] == "embedding", status
    p.kill()
    p.wait()
    print("Killed during embedding", status, flush=True)
    p = start()

    def sync():
        call("sync")
        for _ in range(2000):
            state = call("status")
            if state["phase"] == "idle":
                break
            time.sleep(0.03)
        return state

    assert not sync()["errors"]
    h = call("home")
    assert h["vectors"] == 2000 and len(h["sessions"]) == 100
    print("recovered", h["vectors"], "in", round(now() - t, 2), "s")
    qs = [
        (
            "How can someone who forgot their credentials regain access?",
            "password reset",
        ),
        ("What was the first Atlas database?", "SQLite"),
        ("Which datastore did we settle on?", "PostgreSQL"),
    ]
    timings = []
    for q, answer in qs * 5:
        a = now()
        result = call("search", query=q)
        timings.append((now() - a) * 1000)
        assert answer in result[0]["body"], (q, result[:1])
    print(
        "15 searches median ms",
        round(median(timings), 1),
        "max",
        round(max(timings), 1),
    )
    target = h["sessions"][0]["sid"]
    call("instructions", sid=target, value="Keep the migration plan.")
    call(
        "handoff",
        sid=h["sessions"][1]["sid"],
        target=target,
        body="Check the payment service.",
    )
    source = Path(call("session", sid=target)["origin"])
    prior = source.read_text()
    source.write_text(prior + '{"unfinished"')
    assert sync()["errors"] and call("home")["vectors"] == 2000
    source.write_text(prior + row(int(source.stem), 20, "Review the export button."))
    assert not sync()["errors"] and call("home")["vectors"] == 2001
    detail = call("session", sid=target)
    assert (
        detail["instructions"] == "Keep the migration plan."
        and len(detail["mail"]) == 1
    )
    p.stdin.close()
    assert p.wait(timeout=5) == 0
    with sqlite3.connect(home / "test.db") as db:
        assert db.execute("pragma integrity_check").fetchone() == ("ok",)
        assert not db.execute("pragma foreign_key_check").fetchall()
    print(
        "PASS interrupted embeddings, exact count, queries, failed import, recovery, notes, inbox and integrity"
    )
