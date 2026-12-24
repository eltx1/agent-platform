#!/usr/bin/env python3
import os,subprocess,json,sqlite3,pathlib,statistics,sys,re,http.client,time,hmac,warnings
from http.cookies import SimpleCookie
assert os.geteuid()==0
def run(*a): return subprocess.run(a,check=True,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,timeout=15).stdout
def inspect(n): return json.loads(run("docker","inspect",n))[0]
P="/var/lib/docker/volumes/agent-platform-engines_router-data/_data/storage.sqlite"
db=sqlite3.connect("file:"+P+"?mode=ro",uri=True,timeout=8)
def decode(x):
  try:return json.loads(x)
  except:return x
def clean(x):
 if type(x) in (bool,int,float) or x is None:return x
 if type(x)==str:return x if len(x)<80 and re.fullmatch(r"[A-Za-z0-9_.:-]+",x) and (x in ("off","lite","rtk","standard","aggressive","ultra","stacked","caveman","default","auto","balanced","quality","hybrid","safeguard","cache-ttl","disabled","enabled","true","false") or x.isdigit()) else "[text omitted]"
 if isinstance(x,list):return [clean(y) for y in x[:10]]
 if isinstance(x,dict):return {k:clean(v) for k,v in x.items() if not re.search(r"secret|credential|password|api.?key|email|prompt|text|url|token$",k,re.I)}
 return "[omitted]"
try:
 settings=db.execute("SELECT key,value FROM key_value WHERE namespace='settings' AND (lower(key) LIKE '%compress%' OR lower(key) LIKE '%context%' OR lower(key) LIKE '%routing%' OR lower(key) LIKE '%combo%')").fetchall()
 print("LIVE ROUTER SETTINGS:",json.dumps({k:clean(decode(v)) for k,v in settings},ensure_ascii=False)[:2200],flush=True)
 tables=[x[0] for x in db.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()]
 print("USAGE TABLES:",[x for x in tables if re.search("usage|combo",x,re.I)],flush=True)
 if "combos" in tables:
  cols=[r[1] for r in db.execute("PRAGMA table_info(combos)")]
  print("COMBO COLUMNS:",cols,flush=True)
  if "name" in cols:
   # Only route metadata; never provider credentials or prompts.
   safe=[k for k in cols if k in ("name","strategy","routing_strategy","config","models","enabled","is_active","context_window")]
   if safe:
    for row in db.execute("SELECT "+",".join(safe)+" FROM combos WHERE lower(name) LIKE '%agent%' OR lower(name) LIKE '%chat%'"):
      d=dict(zip(safe,row)); out={}
      for k,v in d.items():
       if k=="name": out[k]=v
       elif k=="models": 
        mv=decode(v);out["model_count"]=len(mv) if isinstance(mv,list) else None
       else:out[k]=clean(decode(v))
      print("COMBO:",json.dumps(out,ensure_ascii=False)[:1300],flush=True)
 # Token statistics from numeric columns only; no customer prompt/history access.
 for table in tables:
  if not re.fullmatch(r"[A-Za-z0-9_]+",table) or not re.search(r"usage",table,re.I):continue
  cols=[r[1] for r in db.execute("PRAGMA table_info("+table+")")]
  nums=[k for k in cols if k.lower() in ("prompt_tokens","input_tokens","completion_tokens","output_tokens","total_tokens","cached_tokens","cache_read_tokens","reasoning_tokens")]
  if nums:
   expr=",".join("ROUND(AVG("+k+"),1),MAX("+k+")" for k in nums)
   # Restrict the aggregate to the last day if a verifiable date column exists.
   timestamp=next((k for k in cols if k in ("timestamp","created_at","date","createdAt")),None)
   where=""
   if timestamp: 
    typ=db.execute("SELECT typeof("+timestamp+") FROM "+table+" LIMIT 1").fetchone()
    if typ and typ[0]=="text":where=" WHERE "+timestamp+">=datetime('now','-1 day')"
   if not where:print("TOKEN AGG SKIP",table,"no reliable text timestamp",flush=True);continue
   row=db.execute("SELECT COUNT(*),"+expr+" FROM "+table+where).fetchone()
   print("24H TOKEN AGG",table,"n=",row[0],"avg/max=",dict(zip(nums,zip(row[1::2],row[2::2]))),flush=True)
except Exception as e: print("Router metadata partial:",type(e).__name__,flush=True)
# Read configuration only, never tenant sessions, prompts or memory.
def claw_summary(cfg):
 a=cfg.get("agents",{}).get("defaults",{})
 out={}
 for k in ("compaction","contextPruning","contextTokens","contextWindow","bootstrapMaxChars","bootstrapTotalMaxChars","reserveTokensFloor","maxConcurrent"):
  if k in a:out[k]=clean(a[k])
 windows=[];maxouts=[]
 for p in cfg.get("models",{}).get("providers",{}).values():
  for m in p.get("models",[]) if isinstance(p,dict) else []:
   if isinstance(m,dict):
    if isinstance(m.get("contextWindow"),int):windows.append(m["contextWindow"])
    if isinstance(m.get("maxTokens"),int):maxouts.append(m["maxTokens"])
 out["model_context_windows"]=sorted(set(windows));out["model_max_output"]=sorted(set(maxouts))
 return out
try:
 ids=run("docker","ps","-q").decode().splitlines()
 admin=None; tenant=[]; candidates=[]
 for i in ids:
  c=inspect(i)
  name=c.get("Name","").lower(); image=c.get("Config",{}).get("Image","").lower()
  if "openclaw" not in (name+" "+image):continue
  ms=c.get("Mounts",[])
  for m in ms:
   p=pathlib.Path(m.get("Source",""))
   if p.is_dir() and (p/"openclaw.json").is_file():p=p/"openclaw.json"
   if p.name=="openclaw.json" and p.is_file():
    val=claw_summary(json.loads(p.read_text()))
    if name.endswith("agent-platform-engines-openclaw-1"):admin=val
    else:tenant.append(val)
    break
 print("LIVE ADMIN CLAW:",json.dumps(admin,ensure_ascii=False),flush=True)
 print("RUNNING TENANT CONFIGS:",len(tenant),"unique summaries:",json.dumps(list({json.dumps(t,sort_keys=True) for t in tenant})[:4]),flush=True)
 if not tenant:
  # Search only known engine config directory for config files, never descend into workspace/session trees.
  eng=pathlib.Path("/opt/agent-platform/engines")
  for child in eng.iterdir():
   if not child.is_dir() or child.name in ("claw-admin","workspace","sessions"):continue
   if (child/"openclaw.json").is_file():candidates.append(child/"openclaw.json")
   if re.search("tenant|claw|users",child.name,re.I):
    for sub in child.iterdir():
     if sub.is_dir() and (sub/"openclaw.json").is_file():candidates.append(sub/"openclaw.json")
  vals=[claw_summary(json.loads(p.read_text())) for p in candidates[:30]]
  print("ON-DISK TENANT CONFIGS:",len(candidates),"unique sample summaries:",json.dumps(list({json.dumps(t,sort_keys=True) for t in vals})[:4]),flush=True)
except Exception as e:print("Claw config partial:",type(e).__name__,flush=True)

# Preview is dry-run only, never sends provider calls. No access to real prompts.
sysmsg="SYSTEM-KEEP-UNALTERED: ممنوع حذف البيانات أو تغيير صلاحيات الأمان. Preserve JSON IDs, all error diagnostics and code exactly."
old="OLD-FACT-KEEP: العميل التجريبي اختار PostgreSQL port 5544 و invoice 9007199254740991؛ لا تستخدم fallback 3306."
code="CODE-KEEP:\n```python\ndef net(x):\n    return x * 19 - 7\n```"
rows=[]
for i in range(2200):
 rows.append("INFO [build] Running standard compile stage: success; repeated cache hit; module already processed.\n")
for idx,marker in [(0,"ERROR E731 FIRST-DIAG line 17: missing ABI 17"),(1100,"ERROR E932 MIDDLE-DIAG invoice 8912345678901234 amount 12345.67"),(2199,"ERROR E955 LAST-DIAG: rollback flag DISABLED")]:
 rows[idx]=marker+"\n"+rows[idx]
toolA="TOOL-CALL-ID tool_qa_6632 function=read_job arguments={\"job\":778899001122,\"file\":\"/test/run.log\"}"
toolB="TOOL-RESULT-ID tool_qa_6632: { \"job\":778899001122, \"invoice\":9007199254740991, \"amount\": 12345.67, \"status\":\"needs-review\" }\n"+''.join(rows)
latest="LATEST-REQUEST-KEEP: استخرج الدياجنوسيس الثلاثة واربط tool_qa_6632 واحتفظ بالمبلغ 12345.67 والشروط؛ do not invent."
msgs=[{"role":"system","content":sysmsg},{"role":"user","content":old},{"role":"assistant","content":code},{"role":"assistant","content":toolA,"tool_calls":[{"id":"tool_qa_6632","type":"function","function":{"name":"read_job","arguments":"{\"job\":778899001122}"}}]},{"role":"tool","content":toolB,"tool_call_id":"tool_qa_6632"},{"role":"user","content":latest}]
checks={"system":sysmsg,"old":old,"code":code,"call":toolA,"result_id":"TOOL-RESULT-ID tool_qa_6632","first":"ERROR E731 FIRST-DIAG line 17: missing ABI 17","middle":"ERROR E932 MIDDLE-DIAG invoice 8912345678901234 amount 12345.67","last":"ERROR E955 LAST-DIAG: rollback flag DISABLED","json_id":"9007199254740991","job_id":"778899001122","amount":"12345.67","latest":latest}
def api(path,body):
 # Use supported installed CLI helper only, inside the local container. No new salt/token, no password.
 node=r'''
const fs=require("fs"),path=require("path"),url=require("url");
(async()=>{
 if(process.env.OMNIROUTE_DISABLE_CLI_TOKEN==="true") throw new Error("CLI disabled");
 const bases=[process.cwd(),"/app","/app/standalone","/app/.next/standalone","/usr/local/lib/node_modules/omniroute"];
 let helper=bases.map(x=>path.join(x,"bin/cli/utils/cliToken.mjs")).find(x=>fs.existsSync(x));
 if(!helper)throw new Error("installed CLI helper unavailable");
 if(!process.env.OMNIROUTE_CLI_SALT){
   if(!process.env.DATA_DIR)throw new Error("explicit DATA_DIR unavailable");
   const p=path.join(process.env.DATA_DIR,"cli-token-salt.json");
   const s=JSON.parse(fs.readFileSync(p,"utf8")).salt;
   if(!/^[0-9a-f]{64}$/.test(s))throw new Error("existing salt invalid");
 }
 const mod=await import(url.pathToFileURL(helper).href);
 const token=await mod.getCliToken();
 if(!token)throw new Error("local CLI auth unavailable");
 const raw=fs.readFileSync(0,"utf8");
 const r=await fetch("http://127.0.0.1:20128"+process.argv[1],{method:"POST",headers:{"content-type":"application/json","x-omniroute-cli-token":token},body:raw,signal:AbortSignal.timeout(45000)});
 const b=await r.text();
 console.log(JSON.stringify({status:r.status,body:b}));
})().catch(e=>{console.log(JSON.stringify({status:0,body:"local CLI helper unavailable"}))});
'''
 p=subprocess.run(["docker","exec","-i","agent-platform-engines-omniroute-1","node","-e",node,path],input=json.dumps(body,ensure_ascii=False).encode(),stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,timeout=55)
 try:
  result=json.loads(p.stdout.decode().splitlines()[-1])
  return result["status"],result["body"]
 except Exception:return 0,"local CLI execution unavailable"
try:
 status,raw=api("/api/compression/preview",{"messages":[{"role":"user","content":"dry run"}],"mode":"off"})
 if status!=200:raise RuntimeError("preview route unavailable HTTP "+str(status))
 for mode in ("off","lite","rtk"):
  st,rb=api("/api/compression/preview",{"messages":msgs,"mode":mode,"compressToolResults":False,"fidelityGate":{"enabled":True},"riskGate":{"enabled":True}})
  if st!=200:print("PREVIEW",mode,"HTTP",st,flush=True);continue
  obj=json.loads(rb); cmp=obj.get("compressed","")
  exist={k: v in cmp for k,v in checks.items()}
  print("PREVIEW",mode,"before/after",obj.get("originalTokens"),obj.get("compressedTokens"),"saved%",obj.get("savingsPct"),"ms",obj.get("durationMs"),"fallback",obj.get("fallbackApplied"),"checks",sum(exist.values()),"/",len(exist),"missing",[k for k,v in exist.items() if not v],flush=True)
 print("Structured tool-call pairing NOT certified by preview: schema strips tool_calls/tool_call_id and exposes flattened text. Text call/result IDs only.",flush=True)
except Exception as e:print("Preview blocked:",type(e).__name__,str(e)[:110],flush=True)
finally:db.close()
