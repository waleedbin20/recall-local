"""Integration check for a frozen Recall engine. Uses a disposable synthetic vault."""

import sys
from pathlib import Path
import subprocess, json, zipfile, tempfile, os, time

exe = str(
    Path(
        sys.argv[1]
        if len(sys.argv) > 1
        else "desktop/out/linux-unpacked/resources/engine/recall-engine"
    ).resolve()
)
with tempfile.TemporaryDirectory() as tmp:
    home = Path(tmp)
    env = dict(
        os.environ,
        HOME=tmp,
        USERPROFILE=tmp,
        CLAUDE_CONFIG_DIR=tmp + "/.claude",
        CODEX_HOME=tmp + "/.codex",
    )
    archive = home / "Chats.zip"
    msg = {
        "author": {"role": "user"},
        "content": {
            "content_type": "text",
            "parts": ["Choose Stripe for subscriptions."],
        },
        "create_time": 1771111100,
    }
    with zipfile.ZipFile(archive, "w") as f:
        f.writestr(
            "exports/conversations-001.json",
            json.dumps(
                [
                    {
                        "id": "cg-1",
                        "title": "Billing",
                        "mapping": {"n": {"message": msg, "parent": None}},
                        "current_node": "n",
                    }
                ]
            ),
        )
    app = subprocess.Popen(
        [exe, "--vault", str(home / "vault.db")],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        text=True,
        env=env,
    )

    def call(k, **kw):
        print(json.dumps(dict(id=1, method=k, args=kw)), file=app.stdin, flush=True)
        r = json.loads(app.stdout.readline())
        assert "result" in r, r
        return r["result"]

    call("add", source="chatgpt", path=str(archive))
    for _ in range(200):
        if call("status")["phase"] == "idle":
            break
        time.sleep(0.05)
    assert call("home")["vectors"] == 1
    sid = call("home")["sessions"][0]["sid"]
    call("project", sid=sid, value="Atlas")
    call("pin", project="Atlas", value=True)
    assert (
        "Stripe"
        in call(
            "search", query="Which payment processor did we choose?", project="Atlas"
        )[0]["body"]
    )
    assert "Stripe" in call("export", project="Atlas")
    assert call("backup", path=str(home / "save.db"))["turns"] == 1
    call("forget", sid=sid)
    assert call("home")["vectors"] == 0
    app.stdin.close()
    assert app.wait(10) == 0
    for tool, args, match in [
        ("recall_semantic", {"query": "payment processor"}, "Stripe"),
        ("recall_decisions", {"project": "Atlas"}, "Stripe"),
        ("recall_context", {"sid": sid}, "Atlas"),
        ("recall_inbox", {"sid": sid}, "[]"),
    ]:
        req = dict(
            id=1,
            jsonrpc="2.0",
            method="tools/call",
            params=dict(name=tool, arguments=args),
        )
        data = subprocess.check_output(
            [exe, "--vault", str(home / "save.db"), "--mcp"],
            input=json.dumps(req) + "\n",
            text=True,
            env=env,
            timeout=12,
        )
        assert match in json.loads(data)["result"]["content"][0]["text"], data
    print(
        "PASS packaged ChatGPT ZIP import, manual project assignment, search, Markdown, backup, deletion, all four desktop MCP tools on backup"
    )
