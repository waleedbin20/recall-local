"""Local, bounded-batch inference and exact cosine retrieval. No hub or HTTP client."""
import os
import re
import sys
from pathlib import Path
import threading
import memory

os.environ['TOKENIZERS_PARALLELISM']='false'
os.environ['HF_HUB_OFFLINE']='1'
os.environ['OPENBLAS_NUM_THREADS']='1'
import numpy as np
from tokenizers import Tokenizer
import onnxruntime as ort

SCHEMA = """
CREATE TABLE IF NOT EXISTS vectors_v1(
  tid TEXT REFERENCES turns(id) ON DELETE CASCADE,
  part INTEGER, start INTEGER, stop INTEGER, vec BLOB, PRIMARY KEY(tid,part)
);
"""
MODEL = Path(getattr(sys,'_MEIPASS',Path(__file__).parent/'desktop'))/'model'


class Encoder:
    def __init__(self):
        self.lock=threading.Lock()
        self.tokenizer=Tokenizer.from_file(str(MODEL/'tokenizer.json'))
        self.tokenizer.no_padding()
        self.tokenizer.enable_truncation(max_length=256,stride=32)
        config=ort.SessionOptions()
        config.intra_op_num_threads=min(os.cpu_count() or 1,4)
        config.inter_op_num_threads=1
        config.log_severity_level=3
        ort.disable_telemetry_events()
        self.net=ort.InferenceSession(str(MODEL/'model_quantized.onnx'),config,providers=['CPUExecutionProvider'])

        descriptions=[
            'database storage data store persistence SQL databases database engine',
            'payment processing subscriptions recurring billing gateway payment provider',
            'frontend framework user interface','cloud infrastructure hosting provider deployment',
            'authentication user identity service','message broker event queue']
        self.topic_vectors=self.encode([self.tokenizer.encode(x) for x in descriptions])

    def encode(self, parts):
        n=max(len(p.ids) for p in parts)
        ids=np.zeros((len(parts),n),dtype=np.int64)
        for i,p in enumerate(parts):
            ids[i,:len(p.ids)]=p.ids
        mask=(ids!=0).astype(np.int64)
        with self.lock:
            outputs=self.net.run(None,{'input_ids':ids,'attention_mask':mask,'token_type_ids':np.zeros_like(ids)})[0]
        summed=(outputs*mask[:,:,None]).sum(axis=1)
        return (summed/np.maximum(np.linalg.norm(summed,axis=1,keepdims=True),1e-10)).astype('<f4')

    def index(self,db,report=lambda *a:None,stop=lambda:False):
        def pending():
            return ' FROM turns t WHERE NOT EXISTS(SELECT 1 FROM vectors_v1 v WHERE v.tid=t.id)'
        total=db.execute('SELECT count(*)'+pending()).fetchone()[0]
        done=0
        while not stop():
            rows=db.execute('SELECT id,body'+pending()+' ORDER BY t.rowid DESC LIMIT 32').fetchall()
            if not rows:
                break
            parts=[]
            for tid,body in rows:
                # Bound tokenizer allocations even when logs contain pasted files.
                seq=0
                for pos in range(0,len(body),16000):
                    enc=self.tokenizer.encode(body[pos:pos+16000])
                    for p in [enc,*enc.overflowing]:
                        offsets=[(i,j) for i,j in p.offsets if j>i]
                        start,end=(offsets[0][0],offsets[-1][1]) if offsets else (0,0)
                        parts.append((tid,seq,pos+start,pos+end,p))
                        seq+=1
            batch=[]
            for j in range(0,len(parts),12):
                if stop():
                    return done
                chunk=parts[j:j+12]
                for x,v in zip(chunk,self.encode([p[-1] for p in chunk])):
                    batch.append((*x[:4],v.tobytes(),x[0]))
            with db:
                db.executemany('''INSERT OR IGNORE INTO vectors_v1
                  SELECT ?,?,?,?,? WHERE EXISTS(SELECT 1 FROM turns WHERE id=?)''',batch)
            done+=len(rows)
            report(done,total)
        return done

    def search(self,db,query,project='',source='',role='',limit=15,since='',until='',**kw):
        from adapters import stamp
        if not query.strip():
            return []
        # Treat a unique, explicit project name as scope rather than evidence of relevance.
        projects=[r[0] for r in db.execute("SELECT DISTINCT project FROM details WHERE project!=''")]
        named=[p for p in projects if len(Path(p).name)>2 and re.search(r'\b'+re.escape(Path(p).name)+r'\b',query,re.I)]
        if len(named)==1 and (not project or named[0]==project):
            rest=re.sub(r'\b'+re.escape(Path(named[0]).name)+r'\b','',query,flags=re.I)
            if memory.words(rest):
                query,project=rest,named[0]
        earliest=bool(re.search(r'\b(first|initial|initially|original|originally|earliest)\b',query,re.I))
        v=self.encode([self.tokenizer.encode(query[:1000])])[0]
        where=['1']
        args=[]
        for col,val in [('d.project',project),('s.source',source),('t.role',role)]:
            if val:
                where.append(col+'=?')
                args.append(val)
        for op,when in [('>=',since),('<',until)]:
            if when:
                if not stamp(when):
                    raise ValueError('Invalid date')
                where.append("t.at!='' AND t.at"+op+"?")
                args.append(stamp(when))
        joins=''' JOIN sessions s ON t.sid=s.sid LEFT JOIN details d ON d.sid=s.sid WHERE '''+' AND '.join(where)
        cursor=db.execute('SELECT v.tid,v.start,v.stop,v.vec FROM vectors_v1 v JOIN turns t ON v.tid=t.id'+joins,args)
        scores={}
        while True:
            rows=cursor.fetchmany(1024)
            if not rows:
                break
            sims=np.frombuffer(b''.join(r[3] for r in rows),dtype='<f4').reshape(-1,384)@v
            for j in np.flatnonzero(sims>=.29):
                tid,start,end,_=rows[j]
                if tid not in scores or scores[tid][0]<sims[j]:
                    scores[tid]=(float(sims[j]),start,end)
        top=dict(sorted(scores.items(),key=lambda p:-p[1][0])[:max(60,limit*3)])
        terms=memory.words(query)
        exact={}
        if terms:
            clause=' OR '.join('"'+w+'"' for w in terms)
            sql='SELECT t.id FROM idx JOIN turns t ON t.rowid=idx.rowid'+joins+' AND idx MATCH ? ORDER BY bm25(idx,1,0.15) LIMIT 60'
            exact={r[0]:i for i,r in enumerate(db.execute(sql,args+[clause]))}
        topics={}
        weights=self.topic_vectors@v
        if max(weights)>.395 and role!='assistant':
            key=list(TOPICS)[int(weights.argmax())]
            for g in timeline(db,project):
                if g['key']==key:
                    items=list(reversed(g['items'])) if earliest else g['items']
                    for i,item in enumerate(items[:20]):
                        topics[item['id']]=(.86 if i==0 and not g['ambiguous'] else .62,key)
        results=[]
        for tid in set(top)|set(exact)|set(topics):
            row=db.execute('SELECT t.*,s.title,s.source,d.project FROM turns t'+joins+' AND t.id=?',args+[tid]).fetchone()
            if not row:
                continue
            sim,start,end=scores.get(tid,(0,0,0))
            text=row['body']
            words=set(re.findall(r'[^\W_]+',text.lower()))
            coverage=sum(t in words for t in terms)/max(len(terms),1)
            boost=0.10/(1+exact[tid]*.15) if tid in exact else 0
            score=sim+.18*coverage+boost
            if tid not in topics and sim<.33 and coverage<.5 and query.lower() not in text.lower():
                continue
            if tid in topics:
                score=max(score,topics[tid][0]+.08*sim)
                if earliest and topics[tid][0]>.8:
                    score+=.5
            snippet=memory.window(text,terms,680)
            if end and len(text)>680 and coverage<.5:
                snippet=('…' if start else '')+text[start:end][:900]+('…' if end<len(text) or end-start>900 else '')
            results.append(dict(row,body=snippet,score=round(score,5),similarity=round(sim,4),topic=topics.get(tid,(0,None))[1]))
        results.sort(key=lambda h:(h['score'],h['at'],h['id']),reverse=True)
        return results[:limit]


# Conservative extraction. A candidate always keeps the author's exact supporting turn.
TOPICS={
    'Database':r'postgres(?:ql)?|mysql|sql(?:ite| server)|mongo(?:db)?|mariadb|dynamodb|supabase',
    'Payments':r'stripe|adyen|paypal|braintree|checkout\.com|paddle',
    'Frontend':r'react(?:\.js)?|vue(?:\.js)?|svelte|angular|next\.js|flutter',
    'Hosting':r'azure|aws|vercel|cloudflare|gcp|netlify',
    'Authentication':r'auth0|clerk|keycloak|cognito|duende',
    'Queue':r'rabbitmq|kafka|azure service bus|amazon sqs'
}
def extract(text):
    found={}
    for sentence in re.split(r'(?<=[.!?])\s+|\n+',text[:8000]):
        if not sentence or '?' in sentence or re.search(r"\b(?:might|maybe|could|should|consider|suggest|if|never|do not|don't|not sure|would|proposal|example|hypothetical|avoid|reject|won't)\b",sentence,re.I):
            continue
        if not re.search(r"^(?:(?:for|in|on) [^,]{1,70},\s*)?(?:(?:we|i|let['’]s)\s+)?(?:have |will |are |now |finally |please )?(?:decid\w*|choos\w*|chose|us(?:e|ing)|pick\w*|go with|went with|adopt\w*|switch\w*|replac\w*|mov\w*|migrat\w*|chang\w*|keep|settled on|set|stick with|standardiz\w*)\b",sentence.strip(),re.I):
            continue
        tail=re.split(r'\s+(?:instead of|rather than|over|because|not)\s+',sentence,flags=re.I)[0]
        tail=re.split(r'\b(?:to|with)\s+(?=\S)',tail,flags=re.I)[-1] if re.search(r'\b(?:from|replace|replaced|change|switch|move)\b',tail,re.I) else tail
        for topic,pattern in TOPICS.items():
            matches=re.findall(r'\b(?:'+pattern+r')\b',tail,re.I)
            if len(matches)==1:
                found[topic]=matches[0]
        generic=re.search(r'\b(?:set|change|changed|switch|switched) (?:the )?([\w -]{2,36}?) (?:from .{1,45} )?to ([^.,;]{1,48})',sentence,re.I)
        if generic and not any(re.search(r'\b(?:'+p+r')\b',sentence,re.I) for p in TOPICS.values()):
            found[generic[1].strip().capitalize()]=generic[2].strip()
    return found


def timeline(db,project=''):
    histories={}
    rows=db.execute('''SELECT t.id,t.sid,t.at,t.body,s.source,d.project FROM turns t
        JOIN sessions s USING(sid) JOIN details d USING(sid)
        WHERE role='user' AND (?='' OR d.project=?) ORDER BY t.at,t.rowid''',(project,project))
    for row in rows:
        for key,value in extract(row['body']).items():
            group=row['project'] or 'session:'+row['sid']
            bucket=histories.setdefault((group,key),[])
            item=dict(row,body=memory.window(row['body'],[value]),key=key,value=value)
            bucket.append(item)
    result=[]
    for (_,key),items in histories.items():
        dated=[x for x in items if x['at']]
        last=dated[-1] if dated else items[-1]
        prev=next((x for x in reversed(dated[:-1]) if x['value'].casefold()!=last['value'].casefold() and x['at']!=last['at']),None)
        result.append(dict(key=key,project=last['project'],current=last,previous=prev,items=items[::-1],
                           ambiguous=any(not x['at'] or (x['at']==last['at'] and x['value'].casefold()!=last['value'].casefold()) for x in items)))
    return sorted(result,key=lambda x:x['current']['at'],reverse=True)
