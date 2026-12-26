"""Fictional histories for UI and engine checks. Never packaged."""
from datetime import datetime,timedelta,timezone
import json
from pathlib import Path
import sys
from uuid import UUID

def fixtures(home):
    projects=[home/'Work'/name for name in ['Atlas','Boreal','Solstice']]
    for p in projects:
        p.mkdir(parents=True,exist_ok=True)
    base=datetime.now(timezone.utc)-timedelta(minutes=8)
    samples=[
        ('claude',0,11,'For Atlas, use SQLite as the database for our prototype.','SQLite works for a local prototype. We can revisit it when more people start writing concurrently.','architecture'),
        ('codex',0,7,'Use Stripe for subscriptions.','I will keep the billing webhook idempotent.','billing'),
        ('claude',1,5,'Use MongoDB for the catalogue.','I suggest switching to PostgreSQL.','data-model'),
        ('codex',2,4,'Add a password reset link to the login page.','The recovery link expires in fifteen minutes and works only once.','frontend'),
        ('antigravity',0,3,'Replace Stripe with Adyen for recurring billing.','I will leave the existing payment records intact.','payments'),
        ('claude',0,2,'Customers abandon their carts when the delivery fee appears.','We should show the shipping charge before checkout.','research'),
        ('codex',0,1,'Improve the onboarding flow for new teams.','I simplified the invitation screen and kept the existing permissions.','design-review'),
        ('antigravity',0,0,'Change the Atlas database to PostgreSQL because we need concurrent writes.','I will prepare a migration plan and check the rollback steps before changing the schema.','database-review')]
    for i,(src,p,days,q,r,skill) in enumerate(samples,1):
        native=str(UUID(int=i))
        folder=str(projects[p])
        dt=base-timedelta(days=days,minutes=(8-i)*15)
        t=dt.isoformat()
        u=(dt+timedelta(minutes=3)).isoformat()
        usage={'input_tokens':i*721,'output_tokens':i*201}
        if src=='claude':
            path=home/'.claude/projects'/projects[p].name/(native+'.jsonl')
            data=[{'type':role,'sessionId':native,'cwd':folder,'timestamp':at,'message':msg} for role,at,msg in [
                ('user',t,{'content':q}),('assistant',u,{'usage':usage,'model':'Claude','content':[
                    {'type':'tool_use','name':'Skill','input':{'skill':skill}},{'type':'text','text':r}]})]]
        elif src=='codex':
            path=home/'.codex/sessions/2026'/('rollout-'+native+'.jsonl')
            data=[{'type':'session_meta','payload':{'cwd':folder,'id':native}},
              {'type':'event_msg','timestamp':t,'payload':{'type':'user_message','message':q}},
              {'type':'response_item','payload':{'name':'skills__read','arguments':json.dumps({'package':skill})}},
              {'type':'event_msg','timestamp':u,'payload':{'type':'agent_message','message':r}},
              {'type':'event_msg','payload':{'type':'token_count','info':{'total_token_usage':usage}}}]
        else:
            path=home/'.gemini/antigravity-cli/brain'/native/'.system_generated/logs/transcript.jsonl'
            data=[{'type':'USER_INPUT','step_index':0,'cwd':folder,'created_at':t,'content':q},
              {'type':'PLANNER_RESPONSE','step_index':1,'created_at':u,'content':r,'tool_calls':[{'name':'use_skill','args':{'name':skill}}],**usage}]
        path.parent.mkdir(exist_ok=True,parents=True)
        path.write_text(''.join(json.dumps(d)+'\n' for d in data),encoding='utf8')
    return projects

if __name__=='__main__':
    fixtures(Path(sys.argv[1]))
