# Recall Desktop

[Windows builds](https://github.com/waleedbin20/recall-local/actions/workflows/desktop.yml) · [Earlier v0.2 walkthrough](desktop.mp4) · [Source formats](../README.md#choose-sources)

## First ten minutes

1. Open the x64 installer from this private repository on Windows. It installs for the current user. Launch **Recall**. The preview is unsigned. Check the SHA-256 against the published checksum before opening it and respect device restrictions.
2. Check the detected histories. Leave the sources you want selected and choose **Set up Recall**. For ChatGPT, select an authorized export ZIP or conversations JSON. To add a custom log directory later, choose its format in **Settings → Additional sources**.
3. Watch the import status at the bottom left. **Settings** shows the vault path, passage count and import errors. If your conversations span different folders, open each one and use **Details → Assign project** to assign the same project. Pin it from the filtered Sessions list or the pinned projects menu.
4. Press **Ctrl K** and ask a question within the project. Filter by speaker or tool. Select a result to open the original conversation at that message. Search returns excerpts that you can verify. A connected agent can use these to compose a longer answer.
5. Open **Memory → Review**. Follow an evidence row to see the source. Select the value that applies and confirm. Recheck it when later messages disagree.

![Two changes in one fictional project](desktop-decisions.png)

## Move work between tools

Use **Ctrl N** to open each tool, or open an imported conversation and select **Resume**. Give new sessions short names. Open **Sessions → Open side by side** to show up to three matching processes. **Alt 1**, **Alt 2** and **Alt 3** change the layout. Hiding a pane keeps its terminal running. Use the session menu to focus or stop a process. **Interrupt** sends Ctrl+C and may end a CLI. Closing Recall closes its managed processes. Save drafts before quitting.

![Three active panes with synthetic provider histories](desktop-workspace.png)

Suppose you chose SQLite in Claude Code, switched to PostgreSQL in Antigravity and want Codex to implement it.

1. In **Memory**, confirm the choice. Save the rollback requirement under **Details** and optionally select the skill you want.
2. In the sending pane choose **Hand off** and select the Codex session. Use **Context** to include the project, instructions, skill names, confirmed decisions and up to four recent handoffs. You can also add the latest saved message or selected terminal output. With no selection the output button uses recent nonempty lines. Inspect and edit the message, then select **Send to inbox**.
3. In the receiving pane open **Review**. **Reply** writes back to the sender. **Insert in draft** adds the text without typing into the CLI. Check the terminal is at a trusted prompt and review the destination and text. Click the send arrow or press **Ctrl Enter**. Submission converts control characters and line breaks to spaces, writes one line to that process and sends Enter. Some interactive tools need a further Enter or approval. A terminal may react immediately to keystrokes. Never send untrusted instructions.

![Incoming message alongside two offline workers](desktop-receive.png)

Each launched process has a local inbox immediately. A fresh provider workspace and the provider's later indexed transcript are separate entries. To continue that exact provider conversation after quitting, use **Resume** on the imported transcript when available. **Start** on the original workspace opens a new process. Recall cannot take over an existing IDE window. Native tools control their own histories and usage reporting.

**Offline rehearsal** — Start three **Recall Local** sessions. Send a question from the first to the second, insert it and submit. The search process returns up to three excerpts and evidence IDs. In its terminal, type `/inbox` to see message numbers. Type `/reply 12 Checked the schema` using the actual number to send a local reply directly to the originating session. Try `/decisions` to list candidate values or `/exit` to quit. Each local process runs its own model, searches the entire indexed vault, and retains its questions and answers separately so excerpts do not get indexed repeatedly. These are retrieval sessions. They do not generate code or call a cloud model.

| Tool | Local discovery | Interactive control |
| --- | --- | --- |
| Claude Code | Project JSONL, including a custom CLAUDE_CONFIG_DIR | Installed `claude --resume ID` |
| Codex | Session rollout JSONL, including a custom CODEX_HOME | Installed `codex resume ID` |
| Antigravity | Readable app, CLI and IDE brain transcripts | Installed `agy --conversation ID` for CLI logs |
| Recall Local | Included with the installer | Independent local search terminals and inbox replies |
| ChatGPT | Windows installation hint and a user-selected export | Read and hand off imported history only |
| Other | User-selected JSONL in the documented format | Read and hand off only |

Discovery checks PATH, common executable locations, Windows app directories and known log folders. The counts are transcript files. A single export can contain many conversations. Some installations use custom locations or store binary or remote state. A detected desktop application alone does not provide CLI access. Each CLI needs its own authentication, local session files, compatible version and permissions. If the original folder is missing, choose a trusted folder when prompted.

The app recognizes recorded skill invocations and certain SKILL.md reads. The underlying agent owns its skill definitions and execution rules. Recall cannot recover skills absent from logs or force a different agent to install or run them. Instructions saved in Recall travel in reviewed context or through a connected client. They are never silently submitted.

## Usage and notes

**Usage** shows 7 or 14 days of activity. Each session and all its prompts and tokens count on the day it was last active. Codex uses the last reported cumulative token totals. Other supported counters are summed, deduplicating message IDs where available. Missing counters are excluded. Cached tokens, provider charges and quotas can differ. Select a tool row to browse its sessions.

![Example usage breakdown](desktop-usage.png)

In **Projects**, use the book icon to write a new Markdown file to an Obsidian vault or any other folder. The note includes decisions, dates, session names and evidence IDs. It is a snapshot. Export again to a new filename to update it. A synced vault may copy its contents off the device.

## Architecture

```mermaid
flowchart TD
    A["Selected logs and exports"] --> B["Import worker"]
    B --> C["SQLite sessions and FTS5"]
    C --> D["Local MiniLM encoder"]
    D --> E["Passage vectors in SQLite"]
    E --> F["Hybrid search"]
    C --> F
    C --> G["Project decision history"]
    G --> F
    G --> H["Memory engine"]
    F --> H
    H <--> I["Electron main and preload"]
    H --> J["Optional read-only MCP client"]
    I <--> K["Sandboxed workspace"]
    I <--> L["Independent pseudo-terminals"]
    L <--> N["Installed CLIs"]
    L <--> O["Offline search workers"]
    O <--> C
    C <--> P["Session inboxes"]
    P <--> H
    I --> M["Backups and Markdown"]
```

The renderer uses local Inter and Lucide assets. Electron restricts IPC to the app window, blocks renderer web requests and external navigation, and launches the bundled engine over standard I/O. No listening server is required. The desktop engine and the separate MCP process use the same file. The old command-line tool supports keyword searches and manual confirmation independently.

### Handoff state chart

```mermaid
stateDiagram-v2
    [*] --> Draft
    Draft --> Inbox : Send locally
    Inbox --> Reviewed : Open message
    Reviewed --> Draft : Reply to sender
    Reviewed --> Editable : Insert
    Editable --> Submitted : Send to ready process
    Editable --> Discarded : Clear
    Submitted --> [*]
    Discarded --> [*]
```

A check mark records local delivery. Two checks mean the receiving pane opened the message. Neither confirms an agent completed a task.

### Memory state chart

```mermaid
stateDiagram-v2
    [*] --> Detected
    Detected --> Importing : Select source
    Importing --> Retry : Invalid snapshot
    Retry --> Importing : Repair and sync
    Importing --> Indexed : Commit text
    Indexed --> Embedding : Missing vectors
    Embedding --> Ready : Save batches
    Ready --> Importing : File changes
    Ready --> Review : Candidate decision
    Review --> Confirmed : Select evidence
    Confirmed --> Review : New statement differs
    Ready --> Forgotten : Forget session
    Confirmed --> Forgotten : Forget session
    Forgotten --> [*]
```

The diagram describes the user-visible lifecycle. Import and indexing run in the background. While the app is open, a poll every 30 seconds checks the chosen sources. A failed snapshot preserves the last good version. Unchanged turns retain their vectors. After interruption, the worker picks up turns that lack vectors. Text search can work before semantic indexing finishes.

### What the model can infer

The build verifies both quantized [MiniLM](https://huggingface.co/Xenova/all-MiniLM-L6-v2) files against pinned hashes. At runtime the CPU encoder creates normalized 384-dimensional vectors locally. Long messages are segmented with 256-token windows and a 32-token overlap within each 16,000-character block. Search combines cosine similarity, FTS5 rank, term coverage and relevance to common decision topics. It scans matching vectors in batches. Performance depends on the number of passages and disk speed.

Decision candidates come from the user's statements. The extractor uses English patterns for database, payments, frontend, hosting, authentication, messaging and explicit changes such as “set retention to 30 days”. It groups by project and topic, compares dated values and flags ambiguous histories. Unassigned sessions remain separate. It can miss indirect wording, merge two distinct choices in the same category or misinterpret a pasted instruction. Confirmations remain tied to the underlying evidence. A conflicting candidate does not overwrite a confirmation. If its supporting text disappears, the associated confirmation is removed.

## Privacy, recovery and agent access

- The desktop vault defaults to `%USERPROFILE%\.recall\memory.db` on Windows. It is shared with the legacy CLI and stored in plaintext. Back up existing data before upgrading. Use an encrypted local disk, avoid synced directories and restrict access to your OS account. Secret masking is best effort. Raw files, backups, exports and the clipboard are separate copies.
- Switching a source off stops future imports. Archiving only hides a session from the normal list. **Forget session** removes its indexed data and associated handoffs and blocks reimport under that identity. It leaves the source files intact. Deleting a source file alone leaves its last imported snapshot available.
- Choose **Settings → Back up** and select an unused filename. To restore, quit Recall and all clients, retain the old vault and any matching WAL and SHM files together in a recovery directory, and copy the verified backup into the vault location as `memory.db`. Launch and check counts, pins and decisions before removing the recovery copy.
- For optional agent access, **Settings → Connect an agent** supplies the local stdio configuration. Merge only the Recall entry into a trusted client. The tools include `recall_semantic`, `recall_decisions`, `recall_context` and `recall_inbox`. Access covers the entire vault. Project filters are for relevance and provide no authorization boundary. Remove the configuration to revoke future launches and stop existing MCP processes.
- Recall performs indexing and retrieval locally. Third-party agent processes and MCP clients can transmit content to their providers under their own settings. For strictly offline review, use Recall without launching those agents or connecting clients.

## Build and verify

Use Node 24 and Python 3.12 in an isolated environment. The build needs internet access for dependencies, Electron, packaging tools and the model. The packaged indexer needs no Python installation, model server or API key.

```powershell
python -m pip install -r desktop/requirements.txt
npm ci
npm run prepare:app
python -m unittest -v desktop.test_memory
npm run test:app
npm run freeze
npm run win
```

Run `npm start` for development. For Linux packaging use `npm run linux` after freezing. The [Windows workflow](../.github/workflows/desktop.yml) installs the generated executable on a fresh runner, runs the installed binary with synthetic histories, and uploads the verified installer only on success. The desktop workflow also supports a manual rebuild from Actions. The Windows package is x64 only.

**Test scope.** Five engine tests use a real embedding model with Python socket connections blocked. Five paraphrases must return the intended top result. Negative queries, project isolation, a reversal after confirmation, erasure, a long message, Markdown output and an MCP subprocess are checked separately. The Electron test uses eight fictional sessions, three source formats and three simultaneous pseudo-terminals with stand-ins named `claude`, `codex` and `agy`. It checks resume arguments and routes a unique packet through each one. It then starts three independent bundled search processes. Each receives its own prompt, returns indexed evidence, reads its inbox and replies through the shared vault. It exercises import, pinning, search, source navigation, confirmation, usage, handoff, terminal input and restart. It fails on renderer HTTP requests or page errors. This is a small regression suite. It does not measure accuracy on personal histories, prove all operating-system processes stay offline or authenticate to third-party services.

### Packaged engine checks

Run the following from the project root after packaging Linux. On Windows, pass the installed path to `resources\engine\recall-engine.exe` as the first argument to either script. Use a normal Python interpreter with assertions enabled.

```sh
python checks/durable.py
python checks/zipcheck.py
```

The Linux recovery test stopped the engine after 192 of 2,000 synthetic messages in 100 sessions. On restart it completed all 2,000 passages. It found a password reset from a credentials question, distinguished the first and latest database choices, rejected a malformed update and accepted the corrected message. The final count was 2,001. Notes and the inbox survived. SQLite integrity and foreign key checks passed.

The export check imported a fictional ChatGPT ZIP, assigned it to Atlas, searched by meaning, produced a Markdown note, backed up the vault and forgot the original session. The four additional MCP tools were exercised against the backup. No real provider received a prompt.
