"""Tiny deterministic retrieval benchmark, using fictional data only."""
import argparse
import json
from pathlib import Path
import tempfile

import memory


def populate(db, root):
    def load(src, name, data):
        p = root/name
        p.parent.mkdir(exist_ok=True, parents=True)
        p.write_text(json.dumps(data) if src=='chatgpt' else ''.join(json.dumps(d)+'\n' for d in data), encoding='utf8')
        memory.ingest(db,src,p)
    load('claude','a.jsonl',[
        {'sessionId':'a','timestamp':'2026-01-02T11:00Z','type':'user','message':{'content':'For Atlas, use SQLite as the database for our prototype.'}},
        {'sessionId':'a','timestamp':'2026-01-02T11:01Z','type':'assistant','message':{'content':[{'type':'text','text':'We could test MySQL later.'},{'type':'thinking','thinking':'hidden'}]}}])
    load('antigravity','b/.system_generated/logs/transcript.jsonl',[
        {'type':'USER_INPUT','source':'USER_EXPLICIT','step_index':1,'created_at':'2026-02-12T09:00Z','content':'Change the Atlas database to PostgreSQL because we need concurrent writes.'},
        {'type':'PLANNER_RESPONSE','source':'MODEL','step_index':2,'created_at':'2026-02-12T09:01Z','content':'I can draft a migration plan.'}])
    load('chatgpt','conversations-001.json',[{'id':'c','title':'Boreal billing','current_node':'y','mapping':{
        'x':{'parent':None,'message':{'author':{'role':'user'},'create_time':1768046400,'content':{'parts':['Which billing provider did we test for Boreal?']}}},
        'y':{'parent':'x','message':{'author':{'role':'assistant'},'create_time':1768046450,'content':{'parts':['The test used Stripe in sandbox mode.']}}},
        'z':{'parent':'x','message':{'author':{'role':'assistant'},'content':{'parts':['inactivebranch']}}}}}])
    load('codex','rollout-test.jsonl',[
        {'type':'session_meta','payload':{'id':'d','cwd':'/work/boreal'}},
        {'type':'response_item','payload':{'role':'user','type':'message','content':[{'type':'input_text','text':'duplicate'}]}},
        {'type':'event_msg','timestamp':'2026-03-01T13:00Z','payload':{'type':'user_message','message':'Boreal dashboard crash only happens offline.'}}])


CASES = [
    ('What was the first Atlas database?', {'order':'first','role':'user'}, ['SQLite']),
    ('What was the latest Atlas database?', {'order':'latest','role':'user'}, ['PostgreSQL']),
    ('Atlas database', {}, ['SQLite','PostgreSQL']),
    ('Atlas database', {'until':'2026-02-01'}, ['SQLite']),
    ('Which billing provider did we test?', {}, ['Stripe']),
    ('What did the assistant suggest about MySQL?', {'role':'assistant'}, ['MySQL']),
    ('When did I ask about the dashboard crash?', {'role':'user'}, ['offline']),
    ('concurrent writes', {'source':'antigravity'}, ['PostgreSQL']),
    ('invisiblequasar', {}, []),
    ('MySQL', {'role':'user'}, []),
    ('Which datastore did we settle on?', {}, ['PostgreSQL']),
    ('What did we decide about Atlas payroll?', {}, [])
]


def evaluate(strict):
    with tempfile.TemporaryDirectory() as d:
        db = memory.connect(Path(d)/'test.db')
        try:
            populate(db,Path(d))
            passed = 0
            misses = set()
            for query,opts,expected in CASES:
                hits = memory.search(db,query,limit=max(1,len(expected)),strict=strict,**opts)
                text = ' '.join(h['body']+' '+h.get('context',{}).get('body','') for h in hits)
                ok = all(x in text for x in expected) if expected else not hits
                print('PASS' if ok else 'MISS',query,opts)
                passed += int(ok)
                if not ok:
                    misses.add(query)
            print(f'{passed}/{len(CASES)} synthetic retrieval checks. No answer model evaluated.')
            return misses
        finally:
            db.close()


if __name__=='__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check',action='store_true',help='Fail on any new miss relative to the original baseline.')
    args = parser.parse_args()
    regressions = []
    for strict in (False,True):
        print("Strict" if strict else "Broad")
        misses = evaluate(strict)
        known = {'Which datastore did we settle on?'}
        if not strict:
            known.add('What did we decide about Atlas payroll?')
        regressions.extend(sorted(misses-known))
    if args.check and regressions:
        raise SystemExit('New retrieval regression: '+repr(regressions))
