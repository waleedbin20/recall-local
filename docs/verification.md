# Verification and research notes

## What was exercised

On 26 December 2026, the local Linux test runs used Python 3.12 and 3.13 with SQLite FTS5. All tests used synthetic sessions with fictional project names. Run from the project root.

| Command | Observed result | What it establishes |
| --- | --- | --- |
| `python3 -m unittest -v` | 15 tests passed on each version | Current-branch selection, masking, replay, partial writes, quote checks, time boundaries, deletion, index rebuild, backup and read-only tools |
| `python3 verify.py` | Five groups passed on each version | A fresh home, zipapp install, four input formats, interactive reinstall, independent processes, actual stdio requests, live polling, backup recovery and forced resync |
| `python3 evaluate.py` | Broad 10/12, strict 11/12 | Small retrieval diagnostic with one or two expected snippets per question and negative examples |

[GitHub Actions run 1](https://github.com/waleedbin20/recall-local/actions/runs/51890803678) passed all nine combinations of Windows, macOS and Ubuntu with Python 3.10, 3.12 and 3.13. The follow-up workflow runs `python evaluate.py --check` and fails on any new miss outside the documented exceptions.

The installed client smoke test starts the actual MCP process from its generated JSON config. It checks the handshake, tool list, a ChatGPT export search and confirmation history. It does not launch vendor applications. Ollama output validation uses simulated responses. Live local model quality, platform-specific launcher prompts, large personal archives, native application integrations and abrupt power loss require additional testing. A passing test suite does not guarantee that every future transcript format will work.

## Failures worth keeping

1. “Which datastore did we settle on?” missed a conversation that said “database”. The baseline does keyword matching and stemming. Optional local query expansion may help. Use a project name and a concrete term if needed.
2. “What did we decide about Atlas payroll?” returned an Atlas database message in broad mode. Strict mode withheld the match. It can also hide relevant results when the query contains extra words.

These examples informed the implementation. They are developer checks, not a held-out estimate of real accuracy. Editing an existing transcript can invalidate confirmations. A successfully parsed shorter file can replace an older, fuller snapshot. Keep backups. Large JSON exports are parsed in memory, with a 256 MiB limit per part. JSONL changes reread each changed file. Source timestamps can be missing or wrong. Automatic discovery skips subagent folders in Claude Code and uses supported log names in other products.

## Next experiments

Start with a dated set of questions whose answers and evidence are known. Keep similar projects separate and hold out entire sessions. Use the five capabilities in [LongMemEval](https://proceedings.iclr.cc/paper_files/paper/2025/hash/d813d324dbf0598bbdc9c8e79740ed01-Abstract-Conference.html) as a framework. This project has not run the full benchmark.

| Question type | Test | Metric |
| --- | --- | --- |
| Exact recall | Identifiers, errors, commands | Relevant message in top five |
| Cross-session reasoning | Decision in one tool and rationale in another | Both supporting messages retrieved |
| Time | First request, last revision, cutoff | Correct order and no future leakage |
| Updates | User correction after an assistant proposal | Obsolete answer rate |
| Abstention | Wrong project, unapproved plan or missing topic | Unsupported answer rate |

Compare the lexical baseline with optional expansion, local embeddings combined with lexical results, then a reranker. Count citation correctness separately from answer accuracy. Measure p95 latency, import throughput, peak memory and disk size at increasing history sizes. Require zero cross-vault leakage in isolation tests. Only adopt additional model dependencies if they improve held-out results enough to justify the setup and resource cost.

## Implementation references

- [Claude Code transcript storage](https://code.claude.com/docs/en/how-claude-code-works)
- [Antigravity transcript locations](https://antigravity.google/docs/hooks/) and [observed JSONL fields](https://github.com/tether-org-ai/tether-ai/blob/main/docs/formats/antigravity.md)
- [Codex rollout examples](https://github.com/openai/codex/blob/main/codex-rs/rollout/src/tests.rs)
- [ChatGPT export structure and split files](https://help.openai.com/en/articles/9106926-transfer-exported-conversations-between-chatgpt-accounts)
- [Ollama structured outputs](https://docs.ollama.com/capabilities/structured-outputs)
