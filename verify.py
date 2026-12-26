"""Exercise installed processes in a disposable home. No personal sources or cloud."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time

import evaluate
import memory

ROOT = Path(__file__).resolve().parent
PY = sys.executable


def main():
    if not __debug__:
        raise SystemExit('Run without -O to enable verification.')
    with tempfile.TemporaryDirectory(prefix='Recall test ') as tmp:
        home = Path(tmp).resolve()
        env = dict(os.environ, HOME=str(home),USERPROFILE=str(home),CLAUDE_CONFIG_DIR=str(home/'.claude'),
                   CODEX_HOME=str(home/'.codex'),PYTHONUTF8='1')
        db = memory.connect(home/'fixture.db')
        evaluate.populate(db, home)
        db.close()
        for src, dst in [('a.jsonl','.claude/projects/work/a.jsonl'),('b','.gemini/antigravity-ide/brain/b'),
                         ('rollout-test.jsonl','.codex/sessions/2026/03/01/rollout-test.jsonl')]:
            (home/dst).parent.mkdir(parents=True,exist_ok=True)
            shutil.move(str(home/src),str(home/dst))
        app = home/'.recall/recall.pyz'

        def run(*args, file=app, stdin=''):
            r = subprocess.run([PY,str(file),*args],env=env,cwd=home,input=stdin,capture_output=True,
                               timeout=40,text=True,encoding='utf8')
            if r.returncode:
                raise RuntimeError(r.stderr+' '+r.stdout)
            return r.stdout

        run(file=ROOT/'install.py')
        assert json.loads(run('check'))['turns']==0
        run('--local',file=ROOT/'install.py')
        assert json.loads(run('check'))['turns']==5
        run('sync','--chatgpt','conversations-001.json')
        assert json.loads(run('check'))['turns']==7
        run('--interactive',file=ROOT/'install.py',stdin='n\nAtlas\n\n')
        assert json.loads(run('check'))['turns']==7
        print('PASS install, opt-in, source discovery, four adapters, interactive reinstall')
        hits = json.loads(run('ask','Atlas database','--role','user','--order','latest','--json'))['matches']
        assert [h['source'] for h in hits]==['antigravity','claude']
        for h in reversed(hits):
            assert json.loads(run('read',h['id']))['body']==h['body']
            run('confirm','atlas.db',h['body'],'--cite',h['id'])
        assert 'PostgreSQL' in json.loads(run('ask','atlas.db'))['confirmed']['value']
        assert len(json.loads(run('history','atlas.db')))==2
        print('PASS process restart, chronological retrieval, citations, confirmation history')
        cfg = run('connect').split('\n\nCodex')[0].split('\n',1)[1]
        server = json.loads(cfg)['mcpServers']['recall']
        assert Path(server['args'][0])==app
        req = [{'id':1,'method':'initialize','params':{'protocolVersion':'2025-06-18'}},
               {'method':'notifications/initialized'},
               {'id':2,'method':'tools/list'},
               {'id':3,'method':'tools/call','params':{'name':'recall_search','arguments':{'query':'Stripe'}}},
               {'id':4,'method':'tools/call','params':{'name':'recall_history','arguments':{'key':'atlas.db'}}}]
        payload = ''.join(json.dumps(dict(q,jsonrpc='2.0'))+'\n' for q in req)
        res = subprocess.run([server['command'],*server['args']],env=env,cwd=home,input=payload,
                             capture_output=True,text=True,timeout=20,check=True)
        results = [json.loads(x)['result'] for x in res.stdout.splitlines()]
        assert len(results)==4 and 'Stripe' in str(results[2]) and 'PostgreSQL' in str(results[3])
        print('PASS generated MCP config, stdio handshake, search and history')
        watcher = subprocess.Popen([PY,str(app),'watch','--local','--seconds','5'],cwd=home,env=env,
                                   stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
        try:
            time.sleep(0.5)
            with (home/'.claude/projects/work/a.jsonl').open('a',encoding='utf8') as f:
                print(json.dumps({'type':'user','sessionId':'a','timestamp':'2026-03-01T10:00Z',
                                 'message':{'content':'Launch comparison zebra42'}}),file=f)
            for _ in range(40):
                if json.loads(run('search','zebra42','--json'))['matches']:
                    break
                time.sleep(.3)
            else:
                raise AssertionError('Watcher did not capture appended message')
        finally:
            watcher.terminate()
            watcher.communicate(timeout=5)
        assert json.loads(run('check'))['turns']==8
        print('PASS watcher, concurrent reads, appended message, interrupted process recovery')
        run('backup','restore.db')
        run('forget',hits[0]['sid'])
        run('sync','--local','--force')
        assert not json.loads(run('search','PostgreSQL','--json'))['matches']
        assert 'PostgreSQL' in run('--vault','restore.db','search','PostgreSQL')
        assert json.loads(run('rebuild'))['turns']==6
        print('PASS verified backup, restore, forgetting, forced sync and index rebuild')


if __name__=='__main__':
    main()
