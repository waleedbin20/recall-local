"""Read visible message text only. No platform SDK, private API or binary store."""
import datetime as dt
import json
import os
import re
import zipfile
from pathlib import Path

SOURCES = ('claude', 'antigravity', 'codex', 'chatgpt', 'manual')
EXPORT = re.compile(r'conversations(?:[-_ ]?\d+)?\.json$', re.I)
MAX = 256 * 1024**2


def stamp(value):
    if value is None or value == '':
        return ''
    try:
        if isinstance(value, (int, float)):
            d = dt.datetime.fromtimestamp(value / (1000 if value > 10**11 else 1), dt.timezone.utc)
        else:
            d = dt.datetime.fromisoformat(str(value).replace('Z', '+00:00'))
        return d.replace(tzinfo=d.tzinfo or dt.timezone.utc).astimezone(dt.timezone.utc).isoformat(timespec='milliseconds')
    except (ValueError, TypeError, OSError, OverflowError):
        return ''


def strip_wrappers(s):
    """Strip IDE XML wrapper blocks (e.g. Antigravity USER_REQUEST/METADATA) cleanly."""
    if not s or '<' not in s:
        return s
    m = re.search(r'<USER_REQUEST>\s*(.*?)\s*</USER_REQUEST>', s, re.S)
    if m:
        return m.group(1).strip()
    s = re.sub(r'(?s)<(?:ADDITIONAL_METADATA|USER_SETTINGS_CHANGE)>.*?</(?:ADDITIONAL_METADATA|USER_SETTINGS_CHANGE)>', '', s)
    return s.strip()


def clean(s):
    # Best effort only. Source files and arbitrary secrets can still be sensitive.
    s = re.sub(r'(?s)-----BEGIN [^-]*PRIVATE KEY-----.*?-----END [^-]*PRIVATE KEY-----', '[private key omitted]', s)
    s = re.sub(r'(?i)\b(?:sk-[\w-]{16,}|gh[pousr]_[\w]{16,}|github_pat_[\w]{16,}|AKIA[A-Z0-9]{16})', '[redacted]', s)
    s = re.sub(r'''(?i)(\b(?:password|api[_-]?key|secret|access[_-]?token|token)\b["']?\s*[:=]\s*|\bbearer\s+)(?:"[^"\n]*"|'[^'\n]*'|[^\s,;]+)''', r'\1[redacted]', s)
    return re.sub(r'[\x00-\x08\x0b-\x1f\x7f-\x9f]', '', s).strip()


def visible(content):
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return '\n'.join(p if isinstance(p, str) else p['text'] for p in content
                         if isinstance(p, str) or (isinstance(p, dict) and
                         p.get('type') in ('text', 'input_text', 'output_text') and isinstance(p.get('text'), str)))
    return ''


def turn(role, content, date, key):
    if role in ('user', 'assistant'):
        body = clean(visible(content))
        if body:
            return (str(key), role, stamp(date), body)


def conversations(data):
    if isinstance(data, dict):
        data = [data] if 'mapping' in data else data['conversations']
    for conv in data:
        cid = conv.get('conversation_id') or conv.get('id')
        nodes, node = conv['mapping'], conv.get('current_node')
        if not cid or not nodes:
            raise ValueError('Invalid conversation')
        if not node:
            leaves = set(nodes) - {m.get('parent') for m in nodes.values()}
            if len(leaves) != 1:
                raise ValueError('Ambiguous conversation branch')
            node = leaves.pop()
        found, rows = set(), []
        while node:
            if node in found or node not in nodes:
                raise ValueError('Invalid conversation branch')
            found.add(node)
            item = nodes[node]
            m = item.get('message') or {}
            if (not (m.get('metadata') or {}).get('is_visually_hidden_from_conversation')
                    and m.get('recipient') in (None, 'all') and m.get('channel') in (None, 'final')):
                c = m.get('content') or {}
                if c.get('content_type', 'text') in ('text', 'multimodal_text'):
                    t = turn((m.get('author') or {}).get('role'), c.get('parts'), m.get('create_time'), node)
                    if t:
                        rows.append(t)
            node = item.get('parent')
        if rows:
            yield str(cid), clean(conv.get('title') or 'ChatGPT'), rows[::-1]


def read(path, source):
    if source == 'chatgpt':
        if path.suffix.lower() == '.zip':
            with zipfile.ZipFile(path) as z:
                for p in z.infolist():
                    if EXPORT.fullmatch(Path(p.filename).name):
                        if p.file_size > MAX:
                            raise ValueError('Export part exceeds 256 MiB')
                        with z.open(p) as f:
                            yield from conversations(json.load(f))
        else:
            if path.stat().st_size > MAX:
                raise ValueError('Export part exceeds 256 MiB')
            yield from conversations(json.loads(path.read_bytes()))
        return
    cid, title = path.stem, path.parent.name
    if source == 'antigravity':
        cid = path.parents[2].name if path.parent.name == 'logs' else path.stem
        title = 'Antigravity'
    rows, events = [], []
    with path.open('rb') as stream:
        for i, line in enumerate(stream, 1):
            if not line.strip():
                continue
            try:
                e = json.loads(line)
            except json.JSONDecodeError:
                if source == 'antigravity':
                    continue
                raise ValueError(f'Incomplete or invalid JSON at line {i}') from None
            when = e.get('timestamp') or e.get('created_at')
            kind = e.get('type')
            t = None
            if source == 'claude':
                cid = e.get('sessionId') or cid
                title = e.get('customTitle') or (title if e.get('type') != 'custom-title' else (e.get('title') or title))
                title = e.get('cwd') or title
                if kind in ('user', 'assistant') and not (e.get('isMeta') or e.get('isCompactSummary')):
                    m = e.get('message') or {}
                    t = turn(kind, m.get('content'), when, e.get('uuid') or i)
            elif source == 'antigravity':
                role = {'USER_INPUT':'user', 'PLANNER_RESPONSE':'assistant'}.get(kind)
                if role != 'user' or e.get('source') in (None, 'USER_EXPLICIT'):
                    raw = e.get('content')
                    if role == 'user' and isinstance(raw, str):
                        raw = strip_wrappers(raw)
                    t = turn(role, raw, when, e.get('step_index', i))
            elif source == 'codex':
                p = e.get('payload') or {}
                if kind == 'session_meta':
                    cid, title = p.get('id') or cid, p.get('cwd') or title
                if kind == 'event_msg':
                    role = {'user_message':'user', 'agent_message':'assistant'}.get(p.get('type'))
                    ev = turn(role, p.get('message'), when, i)
                    if ev:
                        events.append(ev)
                if kind == 'response_item' and p.get('type') == 'message':
                    t = turn(p.get('role'), p.get('content'), when, i)
                    if t and t[1] == 'user' and t[3].startswith(('<environment_context>', '# AGENTS.md instructions for ')):
                        t = None
            elif source == 'manual':
                cid = e.get('session_id') or cid
                title = e.get('title') or title
                t = turn(e.get('role'), e.get('content'), when, e.get('id') or i)
            if t:
                rows.append(t)
    if events:
        # Prefer the user-visible event representation per role, avoid double indexing.
        roles = {e[1] for e in events}
        rows = sorted(events + [t for t in rows if t[1] not in roles], key=lambda t: int(t[0]))
    if rows:
        yield str(cid), clean(title), rows


def roots():
    home = Path.home()
    yield 'claude', Path(os.getenv('CLAUDE_CONFIG_DIR', home/'.claude'))/'projects'
    for product in ('antigravity', 'antigravity-cli', 'antigravity-ide'):
        yield 'antigravity', home/'.gemini'/product/'brain'
    yield 'codex', Path(os.getenv('CODEX_HOME', home/'.codex'))/'sessions'


def parse_chatgpt_memories(text):
    """Parse manually copied ChatGPT saved memories (plain text, bullets, or JSON list)."""
    if not isinstance(text, str):
        raise ValueError('Paste or load UTF-8 memory text.')
    raw = text.strip()
    if not raw:
        raise ValueError('Paste at least one saved memory first.')
    if len(raw.encode('utf-8')) > 128 * 1024:
        raise ValueError('Saved memory import exceeds 128 KiB.')
    items = []
    if raw[0] in ('[', '{'):
        try:
            parsed = json.loads(raw)
        except json.JSONDecodeError:
            parsed = None
        if isinstance(parsed, dict):
            parsed = parsed.get('memories') or parsed.get('items') or []
        if isinstance(parsed, list):
            for entry in parsed:
                if isinstance(entry, str):
                    items.append(entry)
                elif isinstance(entry, dict):
                    val = entry.get('content') or entry.get('text') or entry.get('memory') or ''
                    if isinstance(val, str):
                        items.append(val)
    if not items:
        for line in raw.splitlines():
            s = re.sub(r'^\s*(?:[-*•]+|\d+[.)])\s+', '', line).strip()
            if s:
                items.append(s)
    cleaned = []
    seen = set()
    for item in items:
        c = clean(item)
        if c and c not in seen:
            seen.add(c)
            cleaned.append(c)
        if len(cleaned) >= 500:
            break
    if not cleaned:
        raise ValueError('No readable saved memories found.')
    return cleaned


def _is_chatgpt_zip(path):
    try:
        if not zipfile.is_zipfile(path):
            return False
        with zipfile.ZipFile(path) as z:
            return any(EXPORT.fullmatch(Path(info.filename).name) for info in z.infolist())
    except (OSError, zipfile.BadZipFile):
        return False


def files(source, path):
    path = path.expanduser()
    if path.is_file():
        yield path
        return
    if not path.is_dir():
        raise FileNotFoundError(path)
    if source == 'antigravity':
        for d in path.rglob('.system_generated/logs'):
            for name in ('transcript_full.jsonl', 'transcript.jsonl'):
                if (d/name).is_file() and not (d/name).is_symlink():
                    yield d/name
                    break
    elif source == 'chatgpt':
        for p in sorted(path.iterdir()):
            if not p.is_file() or p.is_symlink():
                continue
            if p.suffix.lower() == '.json' and EXPORT.fullmatch(p.name):
                yield p
            elif p.suffix.lower() == '.zip' and _is_chatgpt_zip(p):
                yield p
    else:
        glob = 'rollout-*.jsonl' if source == 'codex' else '*.jsonl'
        for f in path.rglob(glob):
            if not f.is_symlink() and not (source == 'claude' and 'subagents' in f.parts):
                yield f
