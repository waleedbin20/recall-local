import json
import sqlite3
import subprocess
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch

import adapters
import clients
import evaluate
import memory


class RecallTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.path = self.root/'db'
        self.db = memory.connect(self.path)
        self.addCleanup(self.db.close)
        evaluate.populate(self.db,self.root)
        self.row = memory.search(self.db,'SQLite')[0]

    def test_reopen_backup_restore(self):
        dest = self.root/'backup.db'
        self.assertEqual(memory.backup(self.db,dest)['turns'],7)
        db = memory.connect(dest, True)
        self.addCleanup(db.close)
        self.assertEqual(self.row,memory.search(db,'SQLite')[0])
        with self.assertRaises(FileExistsError):
            memory.backup(self.db,dest)

    def test_reindex(self):
        self.db.execute('DELETE FROM idx')
        self.db.commit()
        with self.assertRaises(ValueError):
            memory.check(self.db)
        self.assertEqual(memory.rebuild(self.db)['idx'],7)
        self.assertEqual(memory.search(self.db,'SQLite')[0],self.row)

    def test_no_ghosts(self):
        for term in ('inactivebranch','duplicate','hidden'):
            self.assertFalse(memory.search(self.db,term))

    def test_partial_write_rollback(self):
        path = self.root/'a.jsonl'
        path.write_text(path.read_text()+'{"partial":')
        with self.assertRaises(ValueError):
            memory.ingest(self.db,'claude',path)
        self.assertEqual(memory.check(self.db)['turns'],7)
        self.assertEqual(memory.search(self.db,'SQLite')[0],self.row)

    def test_reimport_append_pin(self):
        file = self.root/'a.jsonl'
        self.assertIsNone(memory.ingest(self.db,'claude',file))
        memory.confirm(self.db,'atlas.db','SQLite',self.row['id'])
        with file.open('a') as f:
            print(json.dumps({'type':'user','sessionId':'a','message':{'content':'Revisit migration'}}),file=f)
        memory.ingest(self.db,'claude',file)
        self.assertEqual(memory.check(self.db)['turns'],8)
        new = memory.search(self.db,'PostgreSQL')[0]
        memory.confirm(self.db,'atlas.db','PostgreSQL',new['id'])
        self.assertEqual([r['value'] for r in memory.history(self.db,'atlas.db')],['PostgreSQL','SQLite'])
        self.assertEqual(clients.call(self.db,'recall_keys',{'prefix':'atlas.'}),['atlas.db'])
        self.assertEqual(memory.ingest(self.db,'claude',file,True),3)
        self.assertEqual(memory.check(self.db)['confirmed'],2)

    def test_forget(self):
        memory.confirm(self.db,'atlas.db','SQLite',self.row['id'])
        memory.forget(self.db,self.row['sid'])
        self.assertEqual(memory.ingest(self.db,'claude',self.root/'a.jsonl',True),0)
        self.assertEqual(memory.check(self.db)['turns'],5)
        self.assertFalse(memory.search(self.db,'SQLite'))
        self.assertFalse(memory.history(self.db,'atlas.db'))

    def test_manual(self):
        file = self.root/'manual.jsonl'
        file.write_text(json.dumps({'role':'user','content':'bearer abcdefgh api_key="private value" sk-'+'Z'*32}))
        memory.ingest(self.db,'manual',file)
        result = memory.search(self.db,'bearer')[0]
        self.assertEqual(result['body'].count('[redacted]'),3)
        self.assertEqual(result['at'],'')
        self.assertFalse(memory.search(self.db,'bearer',order='latest'))

    def test_zip(self):
        path = self.root/'export.zip'
        with zipfile.ZipFile(path,'w') as z:
            z.write(self.root/'conversations-001.json','folder/conversations-002.json')
            z.writestr('../ignore.json','other')
        memory.ingest(self.db,'chatgpt',path)
        self.assertEqual(memory.check(self.db)['turns'],7)
        self.assertFalse((self.root.parent/'ignore.json').exists())

    def test_transaction_across_export(self):
        c = json.loads((self.root/'conversations-001.json').read_text())[0]
        c['mapping']['x']['message']['content']['parts']=['replacement']
        path = self.root/'bad.json'
        path.write_text(json.dumps([c,{'id':'bad','mapping':{}}]))
        with self.assertRaises(ValueError):
            memory.ingest(self.db,'chatgpt',path)
        self.assertFalse(memory.search(self.db,'replacement'))
        self.assertTrue(memory.search(self.db,'provider'))

    def test_utc_boundary(self):
        self.assertFalse(memory.search(self.db,'SQLite',until='2026-01-02T12:00:00+01:00'))
        self.assertNotIn('context',memory.search(self.db,'SQLite',until='2026-01-02T11:00:30Z')[0])
        self.assertEqual(len(memory.search(self.db,'SQLite',since='2026-01-02T11:00Z')),1)

    def test_claude_filter(self):
        f = self.root/'extra.jsonl'
        f.write_text(json.dumps({'type':'user','message':{'content':[{'type':'tool_result','content':'privatetool'},{'type':'text','text':'validtext'}]}}))
        memory.ingest(self.db,'claude',f)
        self.assertFalse(memory.search(self.db,'privatetool'))
        self.assertTrue(memory.search(self.db,'validtext'))

    def test_ag_discovery(self):
        logs = self.root/'b/.system_generated/logs'
        full = logs/'transcript_full.jsonl'
        full.write_bytes((logs/'transcript.jsonl').read_bytes())
        self.assertEqual(list(adapters.files('antigravity',self.root)),[full])
        memory.ingest(self.db,'antigravity',full)
        self.assertEqual(memory.check(self.db)['turns'],7)

    def test_model_output_guard(self):
        good = {'claim':'Prototype','id':self.row['id'],'quote':'use SQLite'}
        with patch('clients.local',return_value={'claims':[good,dict(good,id='no'),dict(good,quote='fiction')]}):
            self.assertEqual(clients.answer('local','Which database?',[self.row]),[good])
        with self.assertRaises(ValueError):
            clients.local('name:cloud','',{},{})

    def test_read_only(self):
        db = memory.connect(self.path,True)
        self.addCleanup(db.close)
        self.assertEqual(clients.call(db,'recall_read',{'id':self.row['id']})['body'],self.row['body'])
        with self.assertRaises(sqlite3.OperationalError):
            db.execute('DELETE FROM sessions')
        for name,args in [('forget',{}),('recall_search',{'query':'test','limit':999})]:
            with self.assertRaises(ValueError):
                clients.call(db,name,args)

    def test_stdio(self):
        reqs = [('initialize',{'protocolVersion':'2025-06-18'}),('tools/list',{}),
                ('tools/call',{'name':'recall_search','arguments':{'query':'PostgreSQL'}})]
        lines = [json.dumps({'jsonrpc':'2.0','method':m,'id':i,'params':p}) for i,(m,p) in enumerate(reqs)]
        run = subprocess.run([sys.executable,str(Path(__file__).with_name('recall.py')),'--vault',str(self.path),'mcp'],
                             input='\n'.join(lines)+'\n',text=True,capture_output=True,check=True)
        init, listing, answer = [json.loads(s)['result'] for s in run.stdout.splitlines()]
        self.assertEqual(init['protocolVersion'],'2025-06-18')
        self.assertEqual(len(listing['tools']),4)
        self.assertIn('PostgreSQL',answer['content'][0]['text'])

    def test_chatgpt_folder_zip_discovery(self):
        folder = self.root/'cg_exports'
        folder.mkdir()
        good_zip = folder/'chatgpt-export.zip'
        with zipfile.ZipFile(good_zip,'w') as z:
            z.write(self.root/'conversations-001.json','conversations.json')
        other_zip = folder/'unrelated.zip'
        with zipfile.ZipFile(other_zip,'w') as z:
            z.writestr('notes.txt','hello')
        conv_json = folder/'conversations-001.json'
        conv_json.write_bytes((self.root/'conversations-001.json').read_bytes())
        found = sorted(p.name for p in adapters.files('chatgpt',folder))
        self.assertEqual(found,['chatgpt-export.zip','conversations-001.json'])

    def test_chatgpt_saved_memories_manual_import(self):
        import workspace as ws
        self.db.executescript(ws.DDL)
        raw = '- Prefers concise answers\n* Uses Windows PowerShell 5.1\napi_key="topsecretvalue"\n'
        res = ws.import_chatgpt_memories(self.db,raw)
        self.assertEqual(res['count'],3)
        self.assertEqual(res['title'],'ChatGPT Saved Memories (Manual Import)')
        hits = memory.search(self.db,'PowerShell',source='chatgpt')
        self.assertEqual(len(hits),1)
        self.assertIn('Windows PowerShell',hits[0]['body'])
        redacted = memory.search(self.db,'api_key',source='chatgpt')[0]['body']
        self.assertIn('[redacted]',redacted)
        self.assertNotIn('topsecretvalue',redacted)
        # Re-importing the same memory preserves confirmations and avoids duplicates.
        memory.confirm(self.db,'shell.pref','PowerShell 5.1',hits[0]['id'])
        res2 = ws.import_chatgpt_memories(self.db,json.dumps([
            {'content':'Uses Windows PowerShell 5.1'},
            {'content':'Uses Windows PowerShell 5.1'},
            'Writes TypeScript strictly',
        ]))
        self.assertEqual(res2['count'],2)
        self.assertEqual(memory.history(self.db,'shell.pref')[0]['value'],'PowerShell 5.1')
        # Blank or oversized input fails cleanly.
        with self.assertRaises(ValueError):
            ws.import_chatgpt_memories(self.db,'   ')
        with self.assertRaises(ValueError):
            adapters.parse_chatgpt_memories('x' * (128 * 1024 + 1))


if __name__=='__main__':
    unittest.main()
