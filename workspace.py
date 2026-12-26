"""Local project metadata, usage and explicitly routed session handoffs."""
from datetime import datetime,timezone
import json
import os
from pathlib import Path
import re
import shutil
import adapters
import memory
import semantic


DDL=semantic.SCHEMA+"""
CREATE TABLE IF NOT EXISTS preferences(name TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS details(sid TEXT PRIMARY KEY, native TEXT, folder TEXT,
 project TEXT, label TEXT, skills TEXT, tokens_in INTEGER, tokens_out INTEGER,
 model TEXT, custom INTEGER DEFAULT 0, instructions TEXT DEFAULT '', archived INTEGER DEFAULT 0);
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
        found=any((root/path).is_file() for root in locations for path in paths[source])
        if os.name=='nt' and source=='chatgpt':
            packages=Path(os.environ.get('LOCALAPPDATA',str(Path.home()/'AppData/Local')))/'Packages'
            found=found or any(packages.glob('OpenAI.ChatGPT*'))
        result[source]={'app':bool(exe or found),'cli':exe,'logs':0}
    for src,root in adapters.roots():
        if root.is_dir():
            result[src]['logs']+=sum(1 for _ in adapters.files(src,root))
    return result


def metadata(path,source):
    folder=model=''
    usage=None
    skills=set()
    counted=set()
    if source=='chatgpt':
        return folder,model,usage,skills
    with path.open('rb') as f:
        for line in f:
            if not line.strip():
                continue
            e=json.loads(line)
            payload=e.get('payload') or {}
            if not isinstance(payload,dict):
                payload={}
            m=e.get('message') or {}
            if not isinstance(m,dict):
                m={}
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
                for k in ['path','file_path','AbsolutePath']:
                    match=re.search(r'([^/\\]+)[/\\]SKILL\.md$',str(args.get(k,'')),re.I)
                    if match:
                        skills.add(adapters.clean(match[1][:90]))
    return folder,model,usage,skills


def record(db,source,path,sid,native,title,rows):
    folder,model,usage,skills=metadata(path,source)
    if not isinstance(folder,str):
        folder=''
    project=os.path.normcase(os.path.normpath(folder)) if folder else ''
    first=next((r[3] for r in rows if r[1]=='user'),'')
    for _,role,_,body in rows:
        if role=='user':
            skills.update(re.findall(r'(?m)^\$([a-z][\w-]{1,60})\b',body))
    label=title if source=='chatgpt' else (first or title)
    label=' '.join(label.split())[:115]
    db.execute('''INSERT INTO details(sid,native,folder,project,label,skills,tokens_in,tokens_out,model)
     VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(sid) DO UPDATE SET
     native=excluded.native, folder=excluded.folder,
     project=CASE WHEN custom THEN project ELSE excluded.project END, label=excluded.label,
     skills=excluded.skills,tokens_in=excluded.tokens_in,tokens_out=excluded.tokens_out,model=excluded.model''',
     (sid,native,folder,project,label,json.dumps(sorted(skills)),*(usage or [None,None]),str(model)[:80]))


def catalog(db):
    rows=db.execute('''SELECT s.sid,s.source,coalesce(d.label,s.title) AS title,coalesce(d.project,'') AS project,
     d.tokens_in,d.tokens_out,d.model,d.archived,d.skills,
     (SELECT count(*) FROM mail WHERE target=s.sid AND seen=0) AS unread,
     COUNT(t.id) AS messages, MAX(t.at) AS at, MIN(nullif(t.at,'')) AS started,
     SUM(t.role='user') AS prompts
     FROM sessions s JOIN turns t ON t.sid=s.sid LEFT JOIN details d ON d.sid=s.sid
     GROUP BY s.sid ORDER BY at DESC,s.sid''')
    return [dict(r,skills=json.loads(r['skills'] or '[]')) for r in rows]


def inbox(db,sid):
    return [dict(r) for r in db.execute('''SELECT m.*,d.label AS sender_name FROM mail m
       LEFT JOIN details d ON m.sender=d.sid WHERE target=? ORDER BY m.id DESC''',(sid,))]


def detail(db,sid,offset=0):
    row=db.execute('SELECT s.source,s.origin,d.* FROM sessions s LEFT JOIN details d USING(sid) WHERE s.sid=?',(sid,)).fetchone()
    if not row:
        raise ValueError('Session no longer exists')
    msgs=[dict(t) for t in db.execute('SELECT id,seq,role,at,substr(body,1,12000) AS body,length(body) AS size FROM turns WHERE sid=? ORDER BY seq DESC LIMIT 80 OFFSET ?',(sid,offset))]
    return dict(row,skills=json.loads(row['skills'] or '[]'),messages=msgs[::-1],mail=inbox(db,sid))


def transfer(db,sender,target,body):
    if sender==target or db.execute('SELECT count(*) FROM sessions WHERE sid IN (?,?)',(sender,target)).fetchone()[0]!=2:
        raise ValueError('Select a different destination')
    if not body.strip() or len(body)>16000:
        raise ValueError('Handoffs must contain 1 to 16,000 characters')
    with db:
        db.execute('INSERT INTO mail(sender,target,at,body) VALUES(?,?,?,?)',
                   (sender,target,datetime.now(timezone.utc).isoformat(),adapters.clean(body)))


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
    return dict(project=project,sid=sid,instructions=session['instructions'],skills=session['skills'],
                decisions=decisions,mail=session['mail'][:4])
