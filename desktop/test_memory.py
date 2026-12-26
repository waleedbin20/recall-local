"""Exercise the local model and real SQLite database with no network calls."""
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch
import subprocess
import socket
import memory
import semantic
import workspace as ws
from engine import Engine
from desktop.fixtures import fixtures


class LocalMemory(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        home=Path(tmp.name)
        self.home=home
        self.projects=fixtures(home)
        self.atlas=os.path.normcase(str(self.projects[0]))
        self.boreal=os.path.normcase(str(self.projects[1]))
        env=patch.dict(os.environ,HOME=tmp.name,USERPROFILE=tmp.name,CLAUDE_CONFIG_DIR=str(home/'.claude'),CODEX_HOME=str(home/'.codex'))
        env.start()
        self.addCleanup(env.stop)
        no_network=patch.object(socket.socket,'connect',side_effect=AssertionError('unexpected network call'))
        no_network.start()
        self.addCleanup(no_network.stop)
        self.engine=Engine(home/'test.db')
        self.addCleanup(self.engine.close)
        self.call=self.engine.call
        self.call('sources',{'sources':['claude','antigravity','codex']})
        self.wait()

    def wait(self):
        self.engine.worker.join(40)
        self.assertEqual(self.engine.status['phase'],'idle')
        self.assertFalse(self.engine.status['errors'])

    def search(self,q,**opts):
        return self.call('search',dict(query=q,**opts))

    def test_meaning(self):
        paraphrases=[
          ('How can someone who forgot their credentials regain access?','password reset'),
          ('shoppers leaving before paying because of postage','delivery fee'),
          ('Which datastore did we settle on?','PostgreSQL'),
          ('Where are we storing information?','PostgreSQL'),
          ('Which payment processor did we choose?','Adyen')]
        for i,(q,text) in enumerate(paraphrases):
            matches=self.search(q,project=self.atlas if i>=2 else '')
            self.assertTrue(matches,q)
            self.assertIn(text,matches[0]['body'],q)
        self.assertIn('SQLite', self.search('What was the first Atlas database?',project=self.atlas)[0]['body'])
        self.assertFalse(self.search('spacecraft on Saturn'))
        self.assertFalse(self.search('What did we decide about Atlas payroll?'))
        self.assertFalse(self.search('forgotten credentials',project=self.boreal))
        self.assertFalse(self.search('SQLite',until='2000-01-01'))
        self.assertTrue(all(x['source']=='claude' for x in self.search('SQLite',source='claude')))

    def test_live_rooms(self):
        ids=[self.call('room',dict(source='recall',folder='',title=n)) for n in ['One','Two','Three']]
        a,b,c=ids
        self.assertEqual(len(set(ids)),3)
        self.call('skill',dict(sid=b,value='review'))
        self.assertEqual(self.call('context',dict(sid=b))['chosen'],'review')
        self.assertFalse(self.call('context',dict(sid=c))['chosen'])
        for target in [a,'missing']:
            with self.assertRaises(ValueError):
                self.call('handoff',dict(sid=a,target=target,body='Should never be sent'))
        mid=self.call('handoff',dict(sid=a,target=b,body='Use the confirmed schema'))
        self.assertEqual(self.call('session',dict(sid=c))['mail'],[])
        self.call('seen',dict(sid=c,id=mid))
        self.assertEqual(self.call('session',dict(sid=b))['mail'][0]['seen'],0)
        self.call('seen',dict(sid=b,id=mid))
        self.assertEqual(self.call('session',dict(sid=a))['sent'][0]['seen'],1)
        with self.engine.db as db:
            db.execute("INSERT INTO room_log(sid,role,body) VALUES(?,'user','private')",(b,))
        self.call('forget',dict(sid=b))
        for table in ['rooms','room_log','session_skills','details']:
            self.assertFalse(db.execute('SELECT 1 FROM '+table+' WHERE sid=?',(b,)).fetchone())
        self.assertEqual(self.call('session',dict(sid=a))['sent'],[])
        self.assertEqual(self.call('home',{})['vectors'],16)

    def test_revisions(self):
        g={x['key']:x for x in self.call('decisions',{'project':self.atlas})}
        self.assertEqual(g['Database']['current']['value'],'PostgreSQL')
        self.assertEqual(g['Database']['previous']['value'],'SQLite')
        self.assertEqual(g['Payments']['current']['value'],'Adyen')
        self.assertEqual(g['Payments']['previous']['value'],'Stripe')
        other=self.call('decisions',{'project':self.boreal})
        self.assertEqual(other[0]['current']['value'],'MongoDB')
        self.assertIsNone(other[0]['previous'])
        for sentence in ['Should we use Stripe?', 'Consider switching to Azure.', 'Do not use React.', 'Maybe switch to Clerk.']:
            self.assertFalse(semantic.extract(sentence))
        latest=g['Database']['current']
        self.call('confirm',dict(name=g['Database']['name'],value=latest['value'],evidence=latest['id']))
        path=Path(ws.detail(self.engine.db,latest['sid'])['origin'])
        with path.open('a') as f:
            print(json.dumps({'type':'USER_INPUT','step_index':3,'created_at':'2099-04-01T09:00Z','content':'Switch back to SQLite.'}),file=f)
        self.call('sync',{})
        self.wait()
        updated=self.call('decisions',{'project':self.atlas})[0]
        self.assertEqual(updated['current']['value'],'SQLite')
        self.assertEqual(updated['confirmed'][0]['value'],'PostgreSQL')
        self.assertEqual(updated['previous']['value'],'PostgreSQL')
        packet=self.call('context',{'sid':latest['sid']})
        self.assertEqual(packet['decisions'][0]['value'],'PostgreSQL')
        self.assertTrue(packet['decisions'][0]['review'])
        self.assertIn('database-review',packet['skills'])
        self.assertIn('Confirmed by you',self.call('export',{'project':self.atlas}))
        self.assertEqual(self.call('home',{})['vectors'],17)

    def test_ingestion_and_erasure(self):
        h=self.call('home',{})
        self.assertEqual(len(h['sessions']),8)
        self.assertEqual(h['vectors'],16)
        self.assertEqual(sum(x['tokens_in'] for x in h['sessions']),25956)
        self.assertEqual(sum(x['tokens_out'] for x in h['sessions']),7236)
        self.assertEqual(h['sessions'][0]['skills'],['database-review'])
        a,b=h['sessions'][:2]
        self.call('handoff',dict(sid=a['sid'],target=b['sid'],body='Remember the earlier decision.'))
        self.assertEqual(len(self.call('session',{'sid':b['sid']})['mail']),1)
        self.call('forget',{'sid':a['sid']})
        self.call('sync',{})
        self.wait()
        self.assertEqual(self.call('home',{})['vectors'],14)
        self.assertEqual(self.call('session',{'sid':b['sid']})['mail'],[])
        self.assertEqual(memory.check(self.engine.db)['sessions'],7)

    def test_long_passage_and_mcp(self):
        path=self.home/'long.jsonl'
        path.write_text(json.dumps({'role':'user','content':'detail '*520+' The emergency exit door is beside the stairwell.'}))
        self.call('add',dict(source='manual',path=str(path)))
        self.wait()
        self.assertGreater(self.call('home',{})['vectors'],17)
        self.assertIn('stairwell',self.search('emergency exit door',source='manual')[0]['body'])
        req={'id':1,'jsonrpc':'2.0','method':'tools/call','params':{'name':'recall_semantic',
             'arguments':{'query':'Which datastore did we settle on?','project':self.atlas}}}
        result=subprocess.run([sys.executable,'engine.py','--mcp','--vault',str(self.engine.path)],
            input=json.dumps(req)+'\n',capture_output=True,check=True,text=True,timeout=35)
        text=json.loads(result.stdout)['result']['content'][0]['text']
        self.assertIn('PostgreSQL',json.loads(text)[0]['body'])


if __name__=='__main__':
    unittest.main()
