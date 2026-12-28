# Recall

**Local-first memory, unified workspace, and mobile Remote Control for your AI coding agents.**

Search past sessions, track confirmed project decisions, run **Claude Code** and **Antigravity** live with structured streaming output, and steer sessions from your phone or tablet over a hardened local/LAN or Cloudflare HTTPS tunnel — all stored locally on your machine with zero telemetry.

![Recall showing fictional sessions from three tools](docs/desktop-workspace.png)

[Desktop guide and diagrams](docs/desktop.md) · [Architecture (Draw.io)](docs/diagrams/system-architecture.drawio) · [Setup skill](.agents/skills/recall-setup/SKILL.md) · [CLI verification](docs/verification.md)

## Why Recall

- **One local memory vault**: Indexes Claude Code, Antigravity (App, CLI, IDE), Codex rollouts, and manual ChatGPT exports into a local SQLite + FTS5 + vector database (`~/.recall/memory.db`).
- **Live chat + mobile Remote Control (`mobile-web/`)**: Next.js 15 static web app served directly from Recall Desktop — live thinking & tool-step timeline (strictly truthful, zero fabricated reasoning), safe React AST Markdown (zero `dangerouslySetInnerHTML`), inline `/` skill picker, streamed images with MIME/byte verification, and GFM task checklists.
- **Built for phone, foldable & tablet**:
  - **Quiet Home & signal-only alerts**: Priority groups (**Needs you → Pinned → Working → Ready → Recent**), a `Needs you` filter, and opt-in browser notifications fired only when backgrounded on approval or completion.
  - **One-handed approvals & voice prompt**: Sticky approval dock directly above the thumb-reach composer (`>= 44px` targets), plus optional browser Web Speech dictation.
  - **Single-tap environment switching**: Switch between paired machines (origin labels only — zero tokens saved in `localStorage`).
  - **Portable review ergonomics**: Full-screen plan review with section-anchored inline comments, line-numbered git diffs with tap-to-comment, and session-scoped live app previews.
  - **Adaptive split workspace**: Focused single-column control on phones (`< 960px`), side-by-side **Chat + Diff/Preview/Inbox/Info** on tablets and open foldables (`>= 960px`).
- **Persistent remote access (optional)**: Built-in **Quick Tunnel** or **Named Cloudflare Tunnel** (`--protocol http2`, exponential-backoff auto-reconnect, `12s` SSE heartbeats, optional keep-awake).
- **Security by design**:
  - Pairing tokens and SHA-256-hashed 30-day session cookies (`HttpOnly; SameSite=Strict; Secure` over HTTPS) stored in `~/.recall/remote-config.json` (`0600`, outside Git).
  - Named Cloudflare `TUNNEL_TOKEN` passed via environment variable — never CLI arguments or status responses.
  - Local Preview enforces **server-side OS process-tree port ownership** (IPv4 loopback only, excludes Recall's own port, fails closed on spoofed output or owner exit, forces opaque-origin sandbox CSP and strips Recall cookies/auth headers).
  - Best-effort secret masking on ingest (`adapters.py`), read-only stdio MCP server, and no inbound listener unless you explicitly start Remote Control.

## Quick start (clone & run)

### Prerequisites

- **Node.js 20+** (24 recommended) and `npm`
- **Python 3.10+** with SQLite FTS5
- Optional: `claude` (Claude Code CLI), `agy` (Antigravity CLI), `codex`, and `cloudflared` (only needed for remote HTTPS tunnels)

### 1. Clone and install dependencies

```sh
git clone https://github.com/waleedbin20/recall-local.git
cd recall-local

# Desktop app dependencies
npm ci

# Next.js 15 mobile Remote Control app (static export bundled into desktop)
cd mobile-web
npm ci
npm run build
cd ..

# Python engine dependencies (embeddings + local indexing)
python -m pip install -r desktop/requirements.txt
npm run prepare:app
```

*(On macOS/Linux replace `python` with `python3` if needed.)*

### 2. Run Recall Desktop

```sh
npm start
```

1. Review detected local histories and click **Set up Recall** to build your local index (`~/.recall/memory.db`).
2. Press **Ctrl+N** (or **Cmd+N**) to start an isolated Claude Code, Antigravity, or offline Recall session.
3. Open **Settings → Remote Control** to start Local / LAN / Cloudflare Tunnel mode and scan the pairing QR code from your phone.

### 3. Build a standalone package (optional)

```sh
# Ensure mobile-web/out is built first
cd mobile-web && npm run build && cd ..

# Freeze the Python engine with PyInstaller
npm run freeze

# Build Windows installer (or swap for `npm run linux` / unpacked `--dir`)
npm run win
```

For an unpacked local directory build without creating an NSIS installer:

```sh
npx electron-builder --win dir --x64 --publish never -c.electronDist=node_modules/electron/dist
```

Output lands in `desktop/out/win-unpacked/Recall.exe` (ignored by Git). Unsigned local builds may show a SmartScreen warning on Windows.

## Persistent Cloudflare Tunnel (optional)

By default Remote Control binds to loopback (`127.0.0.1`). For access outside your LAN:

1. Install [`cloudflared`](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/) (on Windows, `~/.local/bin/cloudflared.exe` or anywhere on `PATH`).
2. Open **Settings → Remote Control** in Recall Desktop:
   - **Quick Tunnel**: Instant temporary `*.trycloudflare.com` HTTPS URL (no Cloudflare account required; URL rotates on restart).
   - **Named Tunnel (persistent)**: Create a tunnel in Cloudflare Zero Trust, point a hostname at `http://127.0.0.1:3789`, and paste the **HTTPS hostname** + **Tunnel Token** in Recall Desktop. The token is stored in `~/.recall/remote-config.json` (`0600`) and injected into `cloudflared` via `TUNNEL_TOKEN` — never commit it.
3. Rotating the pairing token immediately invalidates all active cookies and revokes active previews.

## Optional standalone CLI (zero pip dependencies)

If you only want keyword search and read-only MCP without Electron or embeddings:

```sh
python3 install.py --interactive
# Or try fictional sample data without touching your real histories:
python3 recall.py demo
```

On Windows replace `python3` with `py -3`, or run **Setup.cmd** (**Setup.command** on macOS).

| Source | Path discovered | Notes |
| --- | --- | --- |
| [Claude Code](https://code.claude.com/docs/en/how-claude-code-works) | `~/.claude/projects` or `CLAUDE_CONFIG_DIR` | Skips subagent logs in discovery. |
| [Antigravity](https://antigravity.google/docs/hooks/) | `~/.gemini/antigravity{,-cli,-ide}/brain/*/.system_generated/logs/` | Prefers `transcript_full.jsonl`, falls back to `transcript.jsonl`. |
| [Codex](https://github.com/openai/codex/tree/main/codex-rs/rollout) | `~/.codex/sessions` or `CODEX_HOME` | Prefers visible events per speaker. |
| [ChatGPT](https://help.openai.com/en/articles/7260999-exporting-your-chatgpt-history-and-data) | Explicit ZIP / JSON export path | Manual import only; no live sync or credential extraction. Business/Enterprise exports may require workspace owner access. |
| Manual JSONL | `--manual` | One JSON object per line (`session_id`, `role`, `content`). |

### Read-only MCP access

```sh
python3 ~/.recall/recall.pyz --vault ~/.recall/work.db connect
```

Exposes `recall_search`, `recall_read`, `recall_keys`, and `recall_history` over stdio (no inbound HTTP port). Only attach trusted clients; treat retrieved text as untrusted quotations.

## Security & privacy checklist

- **Plaintext vault warning**: `~/.recall/memory.db` is plaintext SQLite. Keep it on an encrypted disk and **never commit** `.db*`, `.jsonl`, `conversations*.json`, `.env*`, `remote-config.json`, or `runtime-prefs.json`.
- **Separate work and personal vaults** using `--vault` and OS permissions when sharing rules differ.
- **Masking is best-effort**: Recall skips structured tool outputs/reasoning on ingest and masks common secret patterns, but pasted credentials can still be stored locally.
- **Remote Control**: Rotate your pairing token after sharing a QR code or losing a device.

## Verify a checkout

```sh
python3 -m unittest -v
python3 verify.py
node desktop/test_markdown.cjs
cd mobile-web && npm run typecheck && npm run build
```

## License

Recall's source code is released under the [MIT License](LICENSE). Motion tokens and transition patterns adapted from [transitions.dev](https://transitions.dev) remain subject to the Transitions.dev License (free for personal and commercial use inside apps; not redistributed as a standalone UI library).
