"""Local project metadata, usage and explicitly routed session handoffs."""
from datetime import datetime,timezone
import json
import uuid
import os
from pathlib import Path
import re
import shutil
import sqlite3
import adapters
import memory
import semantic


DDL=semantic.SCHEMA+"""
CREATE TABLE IF NOT EXISTS preferences(name TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS details(sid TEXT PRIMARY KEY, native TEXT, folder TEXT,
 project TEXT, label TEXT, skills TEXT, tokens_in INTEGER, tokens_out INTEGER,
 model TEXT, custom INTEGER DEFAULT 0, instructions TEXT DEFAULT '', archived INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS rooms(
 sid TEXT PRIMARY KEY REFERENCES sessions(sid) ON DELETE CASCADE,
 created TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS room_log(
 sid TEXT REFERENCES rooms(sid) ON DELETE CASCADE, id INTEGER PRIMARY KEY, at TEXT, role TEXT, body TEXT);
CREATE INDEX IF NOT EXISTS room_log_order ON room_log(sid,id);
CREATE TABLE IF NOT EXISTS session_skills(sid TEXT PRIMARY KEY,skill TEXT NOT NULL);
CREATE TRIGGER IF NOT EXISTS erase_skill AFTER INSERT ON skipped BEGIN
 DELETE FROM session_skills WHERE sid=new.sid;
END;
CREATE TABLE IF NOT EXISTS pinned(project TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS mail(id INTEGER PRIMARY KEY, sender TEXT, target TEXT,
 at TEXT, body TEXT, seen INTEGER DEFAULT 0);
CREATE INDEX IF NOT EXISTS mail_target ON mail(target,seen);
CREATE TRIGGER IF NOT EXISTS erase_desktop AFTER INSERT ON skipped BEGIN
 DELETE FROM details WHERE sid=new.sid;
 DELETE FROM mail WHERE sender=new.sid OR target=new.sid;
END;
"""


def pref(db,key,default=None):
    row=db.execute('SELECT value FROM preferences WHERE name=?',(key,)).fetchone()
    return json.loads(row[0]) if row else default


def put(db,key,value):
    with db:
        db.execute('INSERT OR REPLACE INTO preferences VALUES(?,?)',(key,json.dumps(value)))


def detect():
    locations=[Path(os.environ[k]) for k in ('LOCALAPPDATA','ProgramFiles','ProgramFiles(x86)','APPDATA') if k in os.environ]
    paths={
        'claude':['Programs/Claude/Claude.exe','Claude/Claude.exe','Programs/claude-code/claude.exe'],
        'codex':['Programs/Codex/Codex.exe','OpenAI/Codex/Codex.exe'],
        'antigravity':['Programs/Antigravity/Antigravity.exe','Programs/Antigravity IDE/Antigravity IDE.exe','Antigravity/Antigravity.exe'],
        'chatgpt':['Programs/ChatGPT/ChatGPT.exe','OpenAI/ChatGPT/ChatGPT.exe']}
    result={}
    for source,cli in [('claude','claude'),('codex','codex'),('antigravity','agy'),('chatgpt',None)]:
        exe=shutil.which(cli) if cli else None
        if cli and not exe:
            for f in [Path.home()/'.local/bin'/f'{cli}.exe',Path.home()/'AppData/Roaming/npm'/f'{cli}.cmd',Path.home()/'.local/bin'/cli]:
                if f.is_file():
                    exe=str(f)
                    break
        if source=='claude' and not exe and os.environ.get('APPDATA'):
            bundled=sorted((Path(os.environ['APPDATA'])/'Claude'/'claude-code').glob('*/*/claude.exe'),key=lambda p:p.stat().st_mtime,reverse=True)
            if bundled:
                exe=str(bundled[0])
        found=any((root/path).is_file() for root in locations for path in paths[source])
        if os.name=='nt' and source=='chatgpt':
            packages=Path(os.environ.get('LOCALAPPDATA',str(Path.home()/'AppData/Local')))/'Packages'
            found=found or any(packages.glob('OpenAI.ChatGPT*')) or any(packages.glob('OpenAI.Codex*'))
        result[source]={'app':bool(exe or found),'cli':exe,'logs':0}
    for src,root in adapters.roots():
        if root.is_dir():
            result[src]['logs']+=sum(1 for _ in adapters.files(src,root))
    return result


def _infer_project_from_paths(paths):
    """Best-effort project folder inference from tool-call file paths (for Antigravity)."""
    home = str(Path.home())
    home_norm = os.path.normcase(os.path.normpath(home))
    counts = {}
    for raw in paths:
        if not isinstance(raw, str) or not raw:
            continue
        norm = os.path.normpath(raw)
        if not os.path.isabs(norm):
            continue
        norm_c = os.path.normcase(norm)
        # Skip internal agent/gemini/app-data folders
        if any(seg in norm_c for seg in (os.sep + '.gemini' + os.sep, os.sep + '.claude' + os.sep, os.sep + 'appdata' + os.sep)):
            continue
        # If directly under home dir, take first child directory as the project root
        if norm_c.startswith(home_norm + os.sep):
            rel = norm[len(home) + 1:].split(os.sep)
            if len(rel) >= 2 and not rel[0].startswith('.'):
                cand = os.path.join(home, rel[0])
                counts[cand] = counts.get(cand, 0) + 1
        elif os.path.isdir(norm):
            counts[norm] = counts.get(norm, 0) + 1
        else:
            parent = os.path.dirname(norm)
            if parent and parent != norm and os.path.isdir(parent):
                counts[parent] = counts.get(parent, 0) + 1
    if not counts:
        return ''
    best = max(counts.items(), key=lambda kv: kv[1])[0]
    return best if os.path.isdir(best) else ''


def metadata(path,source):
    folder=model=custom_title=''
    usage=None
    skills=set()
    counted=set()
    hint_paths=[]
    if source=='chatgpt':
        return folder,model,usage,skills,custom_title
    with path.open('rb') as f:
        for line in f:
            if not line.strip():
                continue
            try:
                e=json.loads(line)
            except ValueError:
                continue
            if not isinstance(e,dict):
                continue
            payload=e.get('payload') or {}
            if not isinstance(payload,dict):
                payload={}
            m=e.get('message') or {}
            if not isinstance(m,dict):
                m={}
            if source=='claude' and (e.get('customTitle') or (e.get('type')=='custom-title' and e.get('title'))):
                custom_title=str(e.get('customTitle') or e.get('title')).strip()
            work=e.get('workspacePaths') or []
            folder=e.get('cwd') or payload.get('cwd') or (work[0] if isinstance(work,list) and work else '') or folder
            model=m.get('model') or e.get('model') or payload.get('model') or model
            stats=m.get('usage') or e.get('usage') or {}
            if source=='codex' and payload.get('type')=='token_count':
                stats=(payload.get('info') or {}).get('total_token_usage') or {}
            if source=='antigravity' and e.get('type')=='PLANNER_RESPONSE':
                stats=e
            if isinstance(stats,dict) and ('input_tokens' in stats or 'output_tokens' in stats):
                point=[max(0,int(stats.get(k) or 0)) for k in ('input_tokens','output_tokens')]
                key=m.get('id')
                if source=='codex':
                    usage=point
                elif not key or key not in counted:
                    usage=[a+b for a,b in zip(usage or [0,0],point)]
                    if key:
                        counted.add(key)
            for part in [*(m.get('content') if isinstance(m.get('content'),list) else []),*(e.get('tool_calls') or []),payload]:
                if not isinstance(part,dict):
                    continue
                name=str(part.get('name','')).lower()
                args=part.get('input') or part.get('args') or part.get('arguments') or {}
                if isinstance(args,str):
                    try:
                        args=json.loads(args)
                    except ValueError:
                        continue
                if not isinstance(args,dict):
                    continue
                if name in ('skill','use_skill','activate_skill','load_skill','skills__read'):
                    item=args.get('skill') or args.get('name') or args.get('package')
                    if isinstance(item,str):
                        skills.add(adapters.clean(item[:90]))
                for k in ['path','file_path','AbsolutePath','Path','TargetFile','DirectoryPath','SearchPath','cwd','Cwd']:
                    val=args.get(k,'')
                    if isinstance(val,str) and val:
                        match=re.search(r'([^/\\]+)[/\\]SKILL\.md$',val,re.I)
                        if match:
                            skills.add(adapters.clean(match[1][:90]))
                        elif source=='antigravity' and not folder and len(hint_paths)<30:
                            hint_paths.append(val)
    if not folder and source=='antigravity' and hint_paths:
        folder=_infer_project_from_paths(hint_paths)
    return folder,model,usage,skills,custom_title


def _normalize_project(folder):
    if not isinstance(folder,str) or not folder:
        return ''
    norm=os.path.normpath(folder)
    # Collapse Claude Code worktrees back to the parent repo/project root.
    m=re.split(r'[\\/]\.claude[\\/]worktrees[\\/]',norm,maxsplit=1,flags=re.I)
    return os.path.normcase(m[0]) if m else os.path.normcase(norm)


def _ensure_detail_cols(db):
    cols={r[1] for r in db.execute('PRAGMA table_info(details)')}
    for name,defn in [('pinned_session','INTEGER DEFAULT 0'),('is_subagent','INTEGER DEFAULT 0')]:
        if name not in cols:
            db.execute(f'ALTER TABLE details ADD COLUMN {name} {defn}')


def _decode_file_uri(uris_raw):
    try:
        arr=json.loads(uris_raw) if isinstance(uris_raw,str) else (uris_raw or [])
    except ValueError:
        return ''
    from urllib.parse import unquote, urlparse
    for u in arr:
        if isinstance(u,str) and u.lower().startswith('file:'):
            parsed=urlparse(u)
            p=unquote(parsed.path or '')
            if os.name=='nt' and re.match(r'^/[a-zA-Z]:',p):
                p=p[1:]
            p=os.path.normpath(p)
            if p and os.path.isabs(p):
                return p
    return ''


def ag_metadata_map():
    """Read Antigravity exact titles, pinned flags, workspace_uris, and subagent flags."""
    home=Path.home()
    meta={}
    for prod in ('antigravity','antigravity-ide','antigravity-cli'):
        dbp=home/'.gemini'/prod/'conversation_summaries.db'
        if dbp.is_file():
            try:
                sdb=sqlite3.connect(dbp.as_uri()+'?mode=ro',uri=True)
                for cid,title,preview,uris,pinned,sub in sdb.execute(
                    'SELECT conversation_id,title,preview,workspace_uris,pinned,non_top_level FROM conversation_summaries'
                ):
                    if not cid:
                        continue
                    cur=meta.setdefault(str(cid),{'title':'','folder':'','pinned':False,'sub':False})
                    best=(title or '').strip() or (preview or '').strip()
                    if best and not cur['title']:
                        cur['title']=best
                    if uris and not cur['folder']:
                        cur['folder']=_decode_file_uri(uris)
                    if pinned:
                        cur['pinned']=True
                    if sub:
                        cur['sub']=True
                sdb.close()
            except Exception:
                pass
        ann=home/'.gemini'/prod/'annotations'
        if ann.is_dir():
            for f in ann.glob('*.pbtxt'):
                cid=f.stem
                try:
                    txt=f.read_text(encoding='utf-8',errors='replace')
                except OSError:
                    continue
                cur=meta.setdefault(cid,{'title':'','folder':'','pinned':False,'sub':False})
                mt=re.search(r'title:\s*"((?:\\.|[^"])*)"',txt)
                if mt:
                    cur['title']=mt.group(1).replace('\\"','"').strip()
                if re.search(r'\bpinned:\s*true\b',txt):
                    cur['pinned']=True
    return meta


def refresh_ag_meta(db):
    """Apply latest Antigravity titles, pinned flags, workspaces, and subagent markers to existing rows."""
    _ensure_detail_cols(db)
    meta=ag_metadata_map()
    if not meta:
        return 0
    updated=0
    rows=db.execute("SELECT d.sid,d.native,d.folder,d.project,d.label,d.custom,d.pinned_session,d.is_subagent FROM details d JOIN sessions s USING(sid) WHERE s.source='antigravity'").fetchall()
    with db:
        for r in rows:
            info=meta.get(r['native'])
            if not info:
                continue
            new_label=adapters.clean(info['title'])[:115] if info['title'] else r['label']
            new_folder=r['folder'] or info['folder']
            new_proj=r['project'] if r['custom'] else (_normalize_project(new_folder) if new_folder else r['project'])
            new_pin=1 if info['pinned'] else int(r['pinned_session'] or 0)
            new_sub=1 if info['sub'] else 0
            if (new_label,new_folder,new_proj,new_pin,new_sub)!=(r['label'],r['folder'],r['project'],int(r['pinned_session'] or 0),int(r['is_subagent'] or 0)):
                db.execute('UPDATE details SET label=?,folder=?,project=?,pinned_session=?,is_subagent=? WHERE sid=?',
                           (new_label,new_folder,new_proj,new_pin,new_sub,r['sid']))
                updated+=1
    return updated


def record(db,source,path,sid,native,title,rows):
    _ensure_detail_cols(db)
    folder,model,usage,skills,custom_title=metadata(path,source)
    if not isinstance(folder,str):
        folder=''
    ag_info=ag_metadata_map().get(native,{}) if source=='antigravity' else {}
    if source=='antigravity' and ag_info.get('folder') and not folder:
        folder=ag_info['folder']
    project=_normalize_project(folder)
    first=next((adapters.strip_wrappers(r[3]) for r in rows if r[1]=='user'),'')
    for _,role,_,body in rows:
        if role=='user':
            skills.update(re.findall(r'(?m)^\$([a-z][\w-]{1,60})\b',body))
    if source=='claude' and custom_title:
        label=custom_title
    elif source=='antigravity' and ag_info.get('title'):
        label=ag_info['title']
    elif source=='chatgpt':
        label=title
    else:
        label=first or title
    label=' '.join(label.split())[:115]
    pinned_sess=1 if ag_info.get('pinned') else 0
    is_sub=1 if ag_info.get('sub') else 0
    db.execute('''INSERT INTO details(sid,native,folder,project,label,skills,tokens_in,tokens_out,model,pinned_session,is_subagent)
     VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(sid) DO UPDATE SET
     native=excluded.native, folder=CASE WHEN excluded.folder!='' THEN excluded.folder ELSE folder END,
     project=CASE WHEN custom THEN project WHEN excluded.project!='' THEN excluded.project ELSE project END, label=excluded.label,
     skills=excluded.skills,tokens_in=excluded.tokens_in,tokens_out=excluded.tokens_out,model=excluded.model,
     pinned_session=MAX(coalesce(pinned_session,0),excluded.pinned_session),is_subagent=excluded.is_subagent''',
     (sid,native,folder,project,label,json.dumps(sorted(skills)),*(usage or [None,None]),str(model)[:80],pinned_sess,is_sub))


def catalog(db):
    _ensure_detail_cols(db)
    rows=db.execute('''SELECT s.sid,s.source,s.origin,coalesce(d.label,s.title) AS title,coalesce(d.project,'') AS project,
     d.tokens_in,d.tokens_out,d.model,d.archived,d.skills,d.native,d.folder,d.instructions,
     coalesce(d.pinned_session,0) AS pinned, coalesce(d.is_subagent,0) AS subagent,
     (SELECT count(*) FROM mail WHERE target=s.sid AND seen=0) AS unread,
     COUNT(t.id) AS messages, MAX(t.at) AS at, MIN(nullif(t.at,'')) AS started,
     SUM(t.role='user') AS prompts
     FROM sessions s JOIN turns t ON t.sid=s.sid LEFT JOIN details d ON d.sid=s.sid
     GROUP BY s.sid ORDER BY at DESC,s.sid''')
    rooms=db.execute('''SELECT s.sid,s.source,s.origin,d.label AS title,d.project,d.tokens_in,d.tokens_out,d.model,
     d.archived,d.skills,d.native,d.folder,d.instructions,
     coalesce(d.pinned_session,0) AS pinned, coalesce(d.is_subagent,0) AS subagent,
     (SELECT count(*) FROM mail WHERE target=s.sid AND seen=0) AS unread,
     COUNT(t.id) AS messages,coalesce(MAX(t.at),r.created) AS at,r.created AS started,
     coalesce(SUM(t.role='user'),0) AS prompts FROM rooms r JOIN sessions s USING(sid)
     JOIN details d USING(sid) LEFT JOIN room_log t USING(sid) GROUP BY s.sid''')
    rows=sorted([*rows,*rooms],key=lambda x:x['at'] or '',reverse=True)
    return [dict(r,skills=json.loads(r['skills'] or '[]'),pinned=bool(r['pinned']),subagent=bool(r['subagent'])) for r in rows]


def inbox(db,sid):
    return [dict(r) for r in db.execute('''SELECT m.*,d.label AS sender_name FROM mail m
       LEFT JOIN details d ON m.sender=d.sid WHERE target=? ORDER BY m.id DESC''',(sid,))]


def detail(db,sid,offset=0):
    row=db.execute('SELECT s.source,s.origin,d.*,EXISTS(SELECT 1 FROM rooms WHERE sid=s.sid) AS is_room FROM sessions s LEFT JOIN details d USING(sid) WHERE s.sid=?',(sid,)).fetchone()
    if not row:
        raise ValueError('Session no longer exists')
    msgs=[dict(t) for t in db.execute('SELECT id,seq,role,at,substr(body,1,12000) AS body,length(body) AS size FROM turns WHERE sid=? ORDER BY seq DESC LIMIT 80 OFFSET ?',(sid,offset))]
    if row['is_room']:
        msgs=[dict(t) for t in db.execute('SELECT id,role,at,body,length(body) AS size FROM room_log WHERE sid=? ORDER BY id DESC LIMIT 80 OFFSET ?',(sid,offset))]
    chosen=db.execute('SELECT skill FROM session_skills WHERE sid=?',(sid,)).fetchone()
    sent=db.execute('SELECT id,target,at,seen FROM mail WHERE sender=? ORDER BY id DESC LIMIT 5',(sid,))
    return dict(row,chosen=chosen[0] if chosen else '',sent=[dict(x) for x in sent],skills=json.loads(row['skills'] or '[]'),messages=msgs[::-1],mail=inbox(db,sid))


def import_chatgpt_memories(db,text,label='ChatGPT Saved Memories (Manual Import)'):
    """Store manually pasted or file-loaded ChatGPT saved memories as a dedicated local record."""
    _ensure_detail_cols(db)
    entries=adapters.parse_chatgpt_memories(text)
    sid=memory.digest('chatgpt-memory','manual-saved-memories')
    now=adapters.stamp(datetime.now(timezone.utc).isoformat())
    title=(adapters.clean(label) or 'ChatGPT Saved Memories (Manual Import)')[:115]
    origin='manual://chatgpt-saved-memory'
    vectors=db.execute("SELECT 1 FROM sqlite_master WHERE name='vectors_v1'").fetchone()
    if vectors:
        db.execute('CREATE TEMP TABLE IF NOT EXISTS saved_vectors AS SELECT * FROM vectors_v1 LIMIT 0')
    with db:
        db.execute('BEGIN IMMEDIATE')
        db.execute('DELETE FROM skipped WHERE sid=?',(sid,))
        facts=db.execute('SELECT c.* FROM confirmed c JOIN turns t ON t.id=c.evidence WHERE t.sid=?',(sid,)).fetchall()
        if vectors:
            db.execute('DELETE FROM saved_vectors')
            db.execute('INSERT INTO saved_vectors SELECT v.* FROM turns t JOIN vectors_v1 v ON v.tid=t.id WHERE t.sid=?',(sid,))
        db.execute('DELETE FROM sessions WHERE sid=?',(sid,))
        db.execute('INSERT INTO sessions VALUES(?,?,?,?)',(sid,'chatgpt',title,origin))
        ids=set()
        for seq,body in enumerate(entries):
            # Omit timestamp from tid so re-importing unchanged memories preserves confirmations.
            tid=memory.digest(sid,'memory',body)
            if tid in ids:
                continue
            ids.add(tid)
            db.execute('INSERT INTO turns(id,sid,seq,role,at,body) VALUES(?,?,?,?,?,?)',(tid,sid,seq,'user',now,body))
        db.executemany('INSERT INTO confirmed VALUES(?,?,?,?,?)',[tuple(f) for f in facts if f['evidence'] in ids])
        if vectors:
            db.execute('INSERT INTO vectors_v1 SELECT v.* FROM saved_vectors v JOIN turns t ON t.id=v.tid')
            db.execute('DELETE FROM saved_vectors')
        db.execute('''INSERT INTO details(sid,native,folder,project,label,skills,tokens_in,tokens_out,model,custom,pinned_session,is_subagent)
         VALUES(?,?,?,?,?,?,?,?,?,1,0,0) ON CONFLICT(sid) DO UPDATE SET
         label=excluded.label, project=excluded.project, model=excluded.model, custom=1''',
         (sid,'','','ChatGPT Saved Memory',title,json.dumps([]),None,None,'manual-memory'))
    return {'sid':sid,'count':len(ids),'title':title}


def transfer(db,sender,target,body):
    if sender==target or db.execute('SELECT count(*) FROM sessions WHERE sid IN (?,?)',(sender,target)).fetchone()[0]!=2:
        raise ValueError('Select a different destination')
    if not body.strip() or len(body)>16000:
        raise ValueError('Handoffs must contain 1 to 16,000 characters')
    with db:
        cursor=db.execute('INSERT INTO mail(sender,target,at,body) VALUES(?,?,?,?)',
                   (sender,target,datetime.now(timezone.utc).isoformat(),adapters.clean(body)))


    return cursor.lastrowid


def create_room(db,source,folder,label):
    if source not in ('recall','claude','codex','antigravity'):
        raise ValueError('Unsupported session')
    sid=uuid.uuid4().hex
    label=adapters.clean(label).strip()[:100] or Path(folder).name or 'Recall'
    with db:
        db.execute('INSERT INTO sessions VALUES(?,?,?,?)',(sid,source,label,''))
        db.execute('INSERT INTO rooms VALUES(?,?)',(sid,datetime.now(timezone.utc).isoformat()))
        db.execute('INSERT INTO details(sid,native,folder,project,label,skills,model) VALUES(?,?,?,?,?,?,?)',
           (sid,'',folder,os.path.normcase(folder),label,'[]','MiniLM' if source=='recall' else ''))
    return sid


def changes(db,project):
    groups=semantic.timeline(db,project)
    for group in groups:
        item=group['current']
        key='project.'+memory.digest(group['project'] or item['sid'],group['key'])
        group['name']=key
        group['confirmed']=memory.history(db,key)
    return groups


def markdown(db,project):
    def literal(s):
        return re.sub(r'([\\#*_<>\[\]!|\x60])',r'\\\1',' '.join(str(s).split()))
    lines=['# '+literal(Path(project).name or project),'','## Decisions','']
    for g in changes(db,project):
        lines+=['### '+literal(g['key']),'']
        if g['confirmed']:
            lines+=['Confirmed by you — '+literal(g['confirmed'][0]['value']),'']
        lines+=['Detected statements to review','']
        for x in g['items']:
            lines.append(f"- {x['at'][:10] or 'Undated'} · {x['source']} · {literal(x['value'])} · {x['id']}")
        lines.append('')
    lines+=['## Sessions','']
    for x in catalog(db):
        if x['project']==project:
            lines.append(f"- {x['at'][:10]} · {x['source']} · {literal(x['title'])} · {x['sid']}")
    return '\n'.join(lines)+'\n'


def _skill_roots():
    home=Path.home()
    return [
        ('claude','personal',Path(os.getenv('CLAUDE_CONFIG_DIR',home/'.claude'))/'skills'),
        ('claude','plugin',Path(os.getenv('CLAUDE_CONFIG_DIR',home/'.claude'))/'plugins'),
        ('antigravity','personal',home/'.gemini'/'config'/'skills'),
        ('antigravity','plugin',home/'.gemini'/'config'/'plugins'),
        ('antigravity','builtin',home/'.gemini'/'antigravity'/'builtin'/'skills'),
        ('shared','shared',home/'.agents'/'skills'),
    ]


def _parse_skill_meta(skill_md):
    name=skill_md.parent.name
    desc=''
    try:
        text=skill_md.read_text(encoding='utf-8',errors='replace')[:4000]
    except OSError:
        return name,desc,''
    fm=re.match(r'^---\s*\r?\n(.*?)\r?\n---',text,re.S)
    if fm:
        block=fm.group(1)
        mn=re.search(r'^name:\s*(.+)$',block,re.M)
        if mn:
            val=mn.group(1).strip().strip('"\'')
            if val:
                name=adapters.clean(val)[:80]
        md=re.search(r'^description:\s*(.+)$',block,re.M)
        if md:
            val=md.group(1).strip().strip('"\'')
            if val and val not in ('|','>','|-','>-'):
                desc=adapters.clean(val)[:240]
            else:
                after=block[md.end():]
                lines=[]
                for ln in after.splitlines():
                    if ln.startswith((' ','\t')):
                        lines.append(ln.strip())
                    elif ln.strip():
                        break
                desc=adapters.clean(' '.join(lines))[:240]
    return name,desc,text[:12000]


def skills_catalog():
    by_key={}
    for source,scope,root in _skill_roots():
        if not root.is_dir():
            continue
        for md in sorted(root.rglob('SKILL.md')):
            if md.is_symlink() or not md.is_file():
                continue
            name,desc,_=_parse_skill_meta(md)
            key=name.lower()
            entry=by_key.get(key)
            if not entry:
                entry={
                    'name':name,
                    'description':desc,
                    'sources':[],
                    'scopes':[],
                    'path':str(md.parent),
                    'paths':{},
                }
                by_key[key]=entry
            elif not entry['description'] and desc:
                entry['description']=desc
            if source not in entry['sources']:
                entry['sources'].append(source)
            if scope not in entry['scopes']:
                entry['scopes'].append(scope)
            entry['paths'].setdefault(source,str(md.parent))
    return sorted(by_key.values(),key=lambda x:x['name'].lower())


def read_skill(skill_dir):
    target=Path(skill_dir).resolve()
    allowed=[r.resolve() for _,_,r in _skill_roots() if r.is_dir()]
    if not any(target==r or r in target.parents for r in allowed):
        raise ValueError('Skill path is outside known skill folders')
    md=target/'SKILL.md'
    if not md.is_file():
        raise ValueError('SKILL.md not found')
    name,desc,body=_parse_skill_meta(md)
    return {'name':name,'description':desc,'body':body,'path':str(target)}


def share_skill(skill_dir,target_tool):
    if target_tool not in ('claude','antigravity','shared'):
        raise ValueError('Unsupported target tool')
    src=Path(skill_dir).resolve()
    allowed=[r.resolve() for _,_,r in _skill_roots() if r.is_dir()]
    if not any(src==r or r in src.parents for r in allowed):
        raise ValueError('Skill path is outside known skill folders')
    md=src/'SKILL.md'
    if not md.is_file():
        raise ValueError('SKILL.md not found')
    name,_,_=_parse_skill_meta(md)
    safe_name=re.sub(r'[^a-zA-Z0-9._-]','-',name).strip('-') or src.name
    home=Path.home()
    dest_root={
        'claude':Path(os.getenv('CLAUDE_CONFIG_DIR',home/'.claude'))/'skills',
        'antigravity':home/'.gemini'/'config'/'skills',
        'shared':home/'.agents'/'skills',
    }[target_tool]
    dest_root.mkdir(parents=True,exist_ok=True)
    dest=dest_root/safe_name
    if dest.exists():
        raise ValueError(f'{safe_name} is already installed in {target_tool}')
    shutil.copytree(src,dest,symlinks=False)
    return {'name':safe_name,'target':target_tool,'path':str(dest)}


def _run_git(folder, args, timeout=6):
    import subprocess
    return subprocess.run(
        ['git', '-C', str(folder), *args],
        capture_output=True, text=True, encoding='utf-8', errors='replace',
        timeout=timeout, shell=False,
    )


def git_info(folder):
    if not folder or not os.path.isdir(folder):
        return {'isRepo': False, 'branch': '', 'files': [], 'diff': ''}
    try:
        top = _run_git(folder, ['rev-parse', '--show-toplevel'])
        if top.returncode != 0:
            return {'isRepo': False, 'branch': '', 'files': [], 'diff': ''}
        br = _run_git(folder, ['rev-parse', '--abbrev-ref', 'HEAD'])
        branch = br.stdout.strip() if br.returncode == 0 else ''
        st = _run_git(folder, ['status', '--porcelain', '-uall'])
        files = []
        if st.returncode == 0:
            for line in st.stdout.splitlines()[:100]:
                if len(line) >= 4:
                    files.append({'status': line[:2].strip() or '?', 'path': line[3:].strip()})
        d = _run_git(folder, ['diff', 'HEAD', '--no-color'])
        if d.returncode != 0:
            d = _run_git(folder, ['diff', '--no-color'])
        diff = (d.stdout or '')[:80000]
        return {'isRepo': True, 'root': top.stdout.strip(), 'branch': branch, 'files': files, 'diff': diff}
    except Exception:
        return {'isRepo': False, 'branch': '', 'files': [], 'diff': ''}


def create_worktree(folder, label=''):
    if not folder or not os.path.isdir(folder):
        raise ValueError('Choose a valid Git repository folder')
    top = _run_git(folder, ['rev-parse', '--show-toplevel'])
    if top.returncode != 0:
        raise ValueError('Selected folder is not a Git repository')
    root = Path(top.stdout.strip()).resolve()
    slug = re.sub(r'[^a-z0-9]+', '-', (label or 'session').lower()).strip('-')[:24] or 'session'
    short = uuid.uuid4().hex[:6]
    wt_root = root / '.recall-worktrees'
    wt_root.mkdir(parents=True, exist_ok=True)
    wt_path = wt_root / f'{slug}-{short}'
    branch = f'recall/{slug}-{short}'
    res = _run_git(str(root), ['worktree', 'add', '-b', branch, str(wt_path), 'HEAD'], timeout=20)
    if res.returncode != 0:
        raise ValueError((res.stderr or 'Could not create worktree').strip()[:200])
    return {'path': str(wt_path), 'branch': branch, 'repo': str(root)}


def context(db,sid):
    """Only explicit confirmations enter the handoff summary."""
    session=detail(db,sid)
    project=session['project']
    decisions=[]
    for group in changes(db,project):
        if not project and group['current']['sid']!=sid:
            continue
        if group['confirmed']:
            latest=group['confirmed'][0]
            decisions.append({'topic':group['key'],'value':latest['value'],'evidence':latest['evidence'],
                              'review':latest['value'].casefold()!=group['current']['value'].casefold()})
    return dict(project=project,sid=sid,instructions=session['instructions'],skills=session['skills'],chosen=session['chosen'],
                decisions=decisions,mail=session['mail'][:4])
