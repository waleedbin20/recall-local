#!/usr/bin/env python3
"""Recall • local session memory. Python 3.10+ with SQLite FTS5."""
import argparse
import json
import os
import shlex
import sqlite3
import sys
import tempfile
import time
from pathlib import Path

import adapters
import clients
import memory


def parser():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--vault', type=Path, default=Path.home()/'.recall'/'memory.db', help='SQLite file for one trust boundary')
    sub = p.add_subparsers(dest='cmd',required=True)
    for cmd in ('discover','demo','check','rebuild','mcp','connect','keys'):
        sub.add_parser(cmd)
    for cmd in ('sync','watch'):
        q = sub.add_parser(cmd)
        q.add_argument('--local',action='store_true',help='All supported local Claude Code, Codex and Antigravity roots')
        for src in adapters.SOURCES:
            q.add_argument('--'+src,type=Path,action='append',default=[],metavar='PATH')
        q.add_argument('--force',action='store_true',help='Re-read unchanged files')
        if cmd=='watch':
            q.add_argument('--seconds',type=int,default=30)
    for cmd in ('ask','search'):
        q = sub.add_parser(cmd)
        q.add_argument('query')
        q.add_argument('--source', choices=adapters.SOURCES)
        q.add_argument('--role',choices=['user','assistant'])
        q.add_argument('--order',choices=['first','latest','relevance'],default='relevance')
        q.add_argument('--since')
        q.add_argument('--until')
        q.add_argument('--limit',type=int,choices=range(1,11),default=6,metavar='1-10')
        q.add_argument('--json',action='store_true')
        q.add_argument('--strict',action=argparse.BooleanOptionalAction,default=(cmd=='ask'),
                       help='Require every keyword. On by default for ask.')
        if cmd=='ask':
            q.add_argument('--model',help='Optional local Ollama model for query expansion and cited answers')
    sub.add_parser('read').add_argument('id')
    sub.add_parser('forget').add_argument('sid')
    sub.add_parser('backup').add_argument('destination')
    sub.add_parser('history').add_argument('key')
    q = sub.add_parser('confirm')
    q.add_argument('key')
    q.add_argument('value')
    q.add_argument('--cite',required=True)
    return p


def sync(db,a):
    roots = [(s,p) for s in adapters.SOURCES for p in getattr(a,s)]
    if a.local:
        roots.extend((s,p) for s,p in adapters.roots() if p.is_dir())
    if not roots:
        raise ValueError('No sources selected or found. Run discover or specify a transcript.')
    changed = skipped = errors = total = 0
    for src,path in roots:
        try:
            matches = list(adapters.files(src,path))
            if not matches:
                print('No matching files in',path,file=sys.stderr)
            for f in matches:
                try:
                    count = memory.ingest(db,src,f,a.force)
                    if count is None:
                        skipped += 1
                    else:
                        changed += 1
                        total += count
                except Exception as err:
                    errors += 1
                    print(f'{f}: {type(err).__name__}. Check format, permissions or incomplete writes.', file=sys.stderr)
        except OSError as err:
            print('Source unavailable',path,type(err).__name__,file=sys.stderr)
            errors += 1
    print(f'{changed} files processed, {skipped} unchanged, {errors} failed, {total} messages in processed sessions.',flush=True)
    return int(bool(errors or not changed+skipped))


def show(hits,claims=None):
    if claims is not None:
        if not claims:
            print('No supported answer returned. Review the matches below.')
        for c in claims:
            print(f"{c['claim']} [{c['id']}]\n  “{c['quote']}”")
    if not hits:
        print('No matching evidence. Try different keywords or check the imported sources.')
        return
    print('Matching messages · verify the wording and speaker')
    for h in hits:
        print(f"\n{h['source']} · {h['title']} · session {h['sid']}")
        lines = [h]
        if h.get('context'):
            lines.insert(0 if h['role']=='assistant' else 1,h['context'])
        for m in lines:
            print(f"  {m['at'] or 'undated'} {m['role']} [{m['id']}]\n  {m['body']}")


def configs(path):
    cmd = [sys.executable,str(Path(sys.argv[0]).resolve()),'--vault',str(path.expanduser().resolve()),'mcp']
    print('Claude Code or Antigravity CLI · JSON server configuration')
    print(json.dumps({'mcpServers':{'recall':{'command':cmd[0],'args':cmd[1:]}}},indent=2))
    print('\nCodex · TOML server configuration')
    print('[mcp_servers.recall]\ncommand = '+json.dumps(cmd[0])+'\nargs = '+json.dumps(cmd[1:]))
    if os.name == 'posix':
        print('\nClaude Code · alternative terminal command for this project')
        print('claude mcp add --transport stdio --scope local recall -- '+shlex.join(cmd))


def main():
    a = parser().parse_args()
    if a.cmd=='discover':
        for s,p in adapters.roots():
            print(f'{s:14} {sum(1 for _ in adapters.files(s,p)) if p.is_dir() else 0:5} files  {p}')
        return
    if a.cmd=='connect':
        return configs(a.vault)
    if a.cmd=='demo':
        from evaluate import populate
        with tempfile.TemporaryDirectory() as d:
            db = memory.connect(Path(d)/'demo.db')
            try:
                populate(db,Path(d))
                print('Synthetic example · What changed about the Atlas database?')
                show(memory.search(db,'Atlas database',order='latest'))
            finally:
                db.close()
        return
    db = memory.connect(a.vault,readonly=a.cmd in ('mcp','read','ask','search','history','keys'))
    try:
        if a.cmd=='mcp':
            return clients.serve(db)
        if a.cmd=='sync':
            return sync(db,a)
        if a.cmd=='watch':
            while True:
                sync(db,a)
                time.sleep(max(5,a.seconds))
        if a.cmd in ('ask','search'):
            if a.cmd=='ask' and not any([a.since,a.until,a.role,a.source]):
                pinned = memory.history(db,a.query)
                if pinned:
                    print(json.dumps({'confirmed':pinned[0],'earlier_versions':len(pinned)-1},indent=2,ensure_ascii=False))
                    return
            model = getattr(a,'model',None)
            opts = {k:getattr(a,k) for k in ('source','role','since','until','limit','order','strict')}
            try:
                hits = clients.recall(db,a.query,model,**opts)
                claims = clients.answer(model,a.query,hits) if model else None
            except (OSError, KeyError, ValueError, TypeError, AttributeError, clients.http.client.HTTPException) as err:
                if not model:
                    raise
                print(f'Model unavailable or invalid response ({type(err).__name__}). Showing lexical results.',file=sys.stderr)
                hits,claims = memory.search(db,a.query,**opts),None
            if a.json:
                print(json.dumps({'claims':claims,'matches':hits},indent=2,ensure_ascii=False))
            else:
                show(hits,claims)
            return
        if a.cmd=='read':
            row = db.execute('SELECT t.*,s.origin,s.source,s.title FROM turns t JOIN sessions s USING(sid) WHERE t.id=?',(a.id,)).fetchone()
            if not row:
                raise ValueError('Unknown evidence ID')
            data = dict(row)
        elif a.cmd=='confirm':
            memory.confirm(db,a.key,a.value,a.cite)
            data = memory.history(db,a.key)
        elif a.cmd=='history':
            data = memory.history(db,a.key)
        elif a.cmd=='keys':
            data = [r[0] for r in db.execute('SELECT DISTINCT name FROM confirmed ORDER BY name')]
        elif a.cmd=='forget':
            memory.forget(db,a.sid)
            data = {'forgotten_session':a.sid}
        elif a.cmd=='backup':
            data = memory.backup(db,a.destination)
        elif a.cmd=='rebuild':
            data = memory.rebuild(db)
        elif a.cmd=='check':
            data = memory.check(db)
        print(json.dumps(data,indent=2,ensure_ascii=False))
    finally:
        db.close()


if __name__=='__main__':
    if os.name=='posix':
        os.umask(0o077)
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        sys.exit(130)
    except (OSError,sqlite3.Error,ValueError) as err:
        sys.exit(f'Recall: {err}. Check the vault path and run sync before your first search.')
