"""SQLite is the authority. FTS is disposable. A vault is one database."""
import datetime as dt
import hashlib
import json
import re
import sqlite3
from pathlib import Path
from adapters import clean, read, stamp

SCHEMA = """
BEGIN IMMEDIATE;
CREATE TABLE IF NOT EXISTS sessions(sid TEXT PRIMARY KEY, source TEXT, title TEXT, origin TEXT);
CREATE TABLE IF NOT EXISTS turns(rowid INTEGER PRIMARY KEY, id TEXT UNIQUE, sid TEXT REFERENCES sessions ON DELETE CASCADE,
  seq INTEGER, role TEXT, at TEXT, body TEXT, UNIQUE(sid,seq));
CREATE TABLE IF NOT EXISTS confirmed(n INTEGER PRIMARY KEY, name TEXT, value TEXT, at TEXT,
  evidence TEXT REFERENCES turns(id) ON DELETE CASCADE);
CREATE INDEX IF NOT EXISTS history ON confirmed(name,at);
CREATE TABLE IF NOT EXISTS skipped(sid TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS imports(path TEXT PRIMARY KEY, size INTEGER, mtime INTEGER);
CREATE VIRTUAL TABLE IF NOT EXISTS idx USING fts5(body, title, tokenize='porter unicode61');
CREATE TRIGGER IF NOT EXISTS added AFTER INSERT ON turns BEGIN
 INSERT INTO idx(rowid,body,title) SELECT new.rowid,new.body,title FROM sessions WHERE sid=new.sid;
END;
CREATE TRIGGER IF NOT EXISTS removed AFTER DELETE ON turns BEGIN
 DELETE FROM idx WHERE rowid=old.rowid;
END;
PRAGMA user_version=1;
COMMIT;
"""


def connect(path, readonly=False):
    path = Path(path).expanduser().resolve()
    if not readonly:
        path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        if not path.exists():
            path.touch(mode=0o600, exist_ok=True)
    db = sqlite3.connect(path.as_uri()+('?mode=ro' if readonly else ''), uri=True, timeout=15)
    db.row_factory = sqlite3.Row
    version = db.execute('PRAGMA user_version').fetchone()[0]
    if version not in (0,1) or (readonly and not version):
        raise ValueError('Unsupported or missing vault schema')
    db.execute('PRAGMA foreign_keys=ON')
    if not readonly:
        db.execute('PRAGMA journal_mode=WAL')
        db.execute('PRAGMA synchronous=FULL')
        db.execute('PRAGMA secure_delete=ON')
        if not version:
            db.executescript(SCHEMA)
    return db


def digest(*data):
    return hashlib.sha256(json.dumps(data, ensure_ascii=False).encode()).hexdigest()[:24]


def ingest(db, source, path, force=False, on_session=None):
    path = path.resolve()
    key = source + ':' + str(path)
    stat = path.stat()
    marker = (key, stat.st_size, stat.st_mtime_ns)
    if not force and db.execute('SELECT 1 FROM imports WHERE path=? AND size=? AND mtime=?', marker).fetchone():
        return None
    total = seen = 0
    vectors = db.execute("SELECT 1 FROM sqlite_master WHERE name='vectors_v1'").fetchone()
    if vectors:
        db.execute('CREATE TEMP TABLE IF NOT EXISTS saved_vectors AS SELECT * FROM vectors_v1 LIMIT 0')
    with db:
        db.execute('BEGIN IMMEDIATE')
        for native, title, rows in read(path, source):
            seen += 1
            sid = digest(source, native)
            if db.execute('SELECT 1 FROM skipped WHERE sid=?', (sid,)).fetchone():
                continue
            # Replace a changed session as one transaction. Preserve confirmations
            # only while their exact supporting messages still exist.
            facts = db.execute('SELECT c.* FROM confirmed c JOIN turns t ON t.id=c.evidence WHERE t.sid=?', (sid,)).fetchall()
            if vectors:
                db.execute('DELETE FROM saved_vectors')
                db.execute('INSERT INTO saved_vectors SELECT v.* FROM turns t JOIN vectors_v1 v ON v.tid=t.id WHERE t.sid=?',(sid,))
            db.execute('DELETE FROM sessions WHERE sid=?', (sid,))
            db.execute('INSERT INTO sessions VALUES(?,?,?,?)', (sid, source, title, str(path)))
            ids = set()
            for seq, (key_id, role, date, text) in enumerate(rows):
                tid = digest(sid, key_id, role, date, text)
                if tid in ids:
                    continue
                ids.add(tid)
                db.execute('INSERT INTO turns(id,sid,seq,role,at,body) VALUES(?,?,?,?,?,?)', (tid, sid, seq, role, date, text))
            db.executemany('INSERT INTO confirmed VALUES(?,?,?,?,?)', [tuple(f) for f in facts if f['evidence'] in ids])
            if vectors:
                db.execute('INSERT INTO vectors_v1 SELECT v.* FROM saved_vectors v JOIN turns t ON t.id=v.tid')
                db.execute('DELETE FROM saved_vectors')
            if on_session:
                on_session(db,source,path,sid,native,title,rows)
            total += len(ids)
        if not seen:
            raise ValueError('No readable user or assistant messages')
        after = path.stat()
        if (after.st_size, after.st_mtime_ns) != marker[1:]:
            raise ValueError('Source changed during read. Retry sync')
        db.execute('INSERT OR REPLACE INTO imports VALUES(?,?,?)', marker)
    return total


def forget(db, sid):
    with db:
        if not db.execute('DELETE FROM sessions WHERE sid=?', (sid,)).rowcount:
            raise ValueError('Unknown session')
        db.execute('INSERT INTO skipped VALUES(?)', (sid,))


def confirm(db, name, value, evidence):
    if not re.fullmatch(r'[a-z0-9][a-z0-9._-]{0,99}', name) or not clean(value):
        raise ValueError('Use a lowercase key and a nonempty value')
    with db:
        if not db.execute('SELECT 1 FROM turns WHERE id=?', (evidence,)).fetchone():
            raise ValueError('Unknown evidence ID')
        now = stamp(dt.datetime.now(dt.timezone.utc).isoformat())
        db.execute('INSERT INTO confirmed(name,value,at,evidence) VALUES(?,?,?,?)', (name, clean(value), now, evidence))


def history(db, name):
    return [dict(r) for r in db.execute('''SELECT c.name,c.value,c.at,c.evidence,t.sid,s.source
      FROM confirmed c JOIN turns t ON t.id=c.evidence JOIN sessions s ON t.sid=s.sid
      WHERE c.name=? ORDER BY c.n DESC''', (name,))]


STOP = set('''a an the in about of by my me who this it we you did our i was what do does which where
 how when were why is have has that had again can could would tell remind from and or for to use using
 on at with be should there any said say last earlier recently previous latest first ask asked questions
 decide decided discuss discussed choose chosen pick picked for change changed before after please would could our us across sessions
 previously chat chats asked discussing question suggest suggested assistant user'''.split())


def words(text):
    return list(dict.fromkeys(t for t in re.findall(r'[^\W_]+', text.lower()) if t not in STOP))[:20]


def window(body, terms, size=650):
    if len(body) <= size:
        return body
    offsets = [m.start() for term in terms for m in [re.search(re.escape(term), body, re.I)] if m]
    center = min(offsets, default=0)
    start = max(0, min(center - 160, len(body)-size))
    return ('…' if start else '') + body[start:start+size] + ('…' if start+size < len(body) else '')


def search(db, query, limit=6, source=None, since=None, until=None, role=None, order='relevance', strict=False):
    terms = words(query)
    if not terms:
        return []
    where, args = ['idx MATCH ?'], [(' AND ' if strict else ' OR ').join('"'+t+'"' for t in terms)]
    for column, val in [('s.source', source), ('t.role', role)]:
        if val:
            where.append(column+'=?')
            args.append(val)
    for op, date in [('>=', since), ('<', until)]:
        if date:
            if not stamp(date):
                raise ValueError('Invalid ISO date')
            where.append("t.at!='' AND t.at"+op+"?")
            args.append(stamp(date))
    if order in ('first','latest'):
        where.append("t.at!=''")
    sql = '''SELECT t.id,t.sid,t.seq,t.role,t.at,t.body,s.source,s.title,bm25(idx,1,0.25) AS rank
      FROM idx JOIN turns t ON idx.rowid=t.rowid JOIN sessions s ON s.sid=t.sid WHERE '''
    sort = {'first':'t.at ASC,', 'latest':'t.at DESC,', 'relevance':''}[order]
    sql += ' AND '.join(where)+' ORDER BY '+sort+' rank,t.at DESC,t.id LIMIT 300'
    candidates = []
    for r in db.execute(sql,args):
        row = dict(r)
        text = (row['title']+' '+row['body']).lower()
        hits = sum(t in text for t in terms)
        row['score'] = (hits, -row.pop('rank'), row['at'])
        candidates.append(row)
    if order == 'relevance':
        candidates.sort(key=lambda r:r['score'], reverse=True)
    found, used = [], set()
    for r in candidates:
        if r['id'] in used:
            continue
        r.pop('score')
        r['body'] = window(r['body'],terms)
        used.add(r['id'])
        # Pair an immediate question and reply. Apply time and speaker filters
        # to all evidence, including context.
        if not role:
            peer = db.execute('SELECT id,role,at,body FROM turns WHERE sid=? AND seq=?',
                              (r['sid'],r['seq']+(1 if r['role']=='user' else -1))).fetchone()
            if (peer and peer['role'] != r['role'] and
                    (not since or peer['at'] >= stamp(since)) and
                    (not until or (peer['at'] and peer['at'] < stamp(until)))):
                r['context'] = dict(peer,body=window(peer['body'],terms,420))
                used.add(peer['id'])
        found.append(r)
        if len(found) >= limit:
            break
    return found


def check(db):
    status = db.execute('PRAGMA integrity_check').fetchone()[0]
    if status != 'ok' or db.execute('PRAGMA foreign_key_check').fetchone():
        raise ValueError('Vault integrity check failed')
    with db:
        db.execute("INSERT INTO idx(idx) VALUES('integrity-check')")
        if db.execute('''SELECT count(*) FROM turns t JOIN sessions s USING(sid)
          LEFT JOIN idx ON idx.rowid=t.rowid WHERE idx.body IS NOT t.body OR idx.title IS NOT s.title''').fetchone()[0]:
            raise ValueError('Search index content mismatch')
        counts = {name:db.execute('SELECT count(*) FROM '+name).fetchone()[0]
                  for name in ('sessions','turns','idx','confirmed','skipped')}
        if counts['idx'] != counts['turns']:
            raise ValueError('Search index count mismatch')
    return counts


def rebuild(db):
    with db:
        db.execute('DELETE FROM idx')
        db.execute('INSERT INTO idx(rowid,body,title) SELECT t.rowid,t.body,s.title FROM turns t JOIN sessions s USING(sid)')
    return check(db)


def backup(db, dest):
    p = Path(dest).expanduser()
    p.touch(mode=0o600, exist_ok=False)
    out = sqlite3.connect(p)
    try:
        db.backup(out)
        return check(out)
    finally:
        out.close()
