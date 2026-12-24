#!/usr/bin/env python3
import sqlite3, pathlib, json, subprocess, re
db=sqlite3.connect("file:/var/lib/docker/volumes/agent-platform-engines_router-data/_data/storage.sqlite?mode=ro",uri=True)
def obj(s):
 try:return json.loads(s)
 except:return None
tables=[x[0] for x in db.execute("SELECT name FROM sqlite_master WHERE type='table'")]
print("TABLES:",tables)
print("KV NAMESPACES:",db.execute("SELECT namespace,count(*) FROM key_value GROUP BY namespace").fetchall())
print("KV COMPRESSION KEYS:",db.execute("SELECT namespace,key FROM key_value WHERE lower(key) LIKE '%compress%' OR lower(namespace) LIKE '%compress%'").fetchall())
for t in tables:
 if re.fullmatch(r"[a-zA-Z_0-9]+",t) and re.search("setting|compression|usage_history",t,re.I):
  cols=[x[1] for x in db.execute("PRAGMA table_info("+t+")")]; print("SCHEMA",t,cols)
  if t=="usage_history":
   print("USAGE COLS",cols)
  if re.search("setting",t,re.I) and "key" in cols:
   print("SETTINGS COMPRESSION/CONTEXT KEYS",db.execute("SELECT key FROM "+t+" WHERE lower(key) LIKE '%compress%' OR lower(key) LIKE '%context%'").fetchall())
for n,d in db.execute("SELECT name,data FROM combos WHERE name IN ('chat','agent')"):
 parsed=obj(d) or {}
 print("COMBO",n,"keys",list(parsed.keys()) if isinstance(parsed,dict) else type(parsed).__name__)
 if isinstance(parsed,dict):
   print("COMBO META", {k:v for k,v in parsed.items() if k.lower() in ("strategy","routingstrategy","mode","enabled","compressionmode") and isinstance(v,(str,bool,int)) and len(str(v))<50}, "models",len(parsed.get("models",[])))
for ns,k in db.execute("SELECT namespace,key FROM key_value WHERE lower(namespace) LIKE '%setting%' AND (lower(key) LIKE '%compress%' OR lower(key) LIKE '%config%' OR lower(key)='settings')"):
 v=db.execute("SELECT value FROM key_value WHERE namespace=? AND key=?",(ns,k)).fetchone()[0]
 o=obj(v)
 def scan(x,p=""):
  if isinstance(x,dict):
   for a,b in x.items():
    q=p+"."+a
    if re.search("compress|context",q,re.I) and isinstance(b,(int,float,bool)) : print("COMPRESS META",q,b)
    elif isinstance(b,dict):scan(b,q)
 scan(o,ns+"."+k)
# only schema, boolean existence, mount directory names; never keys, tenant identities, or sessions.
for t in ("compression_combos","compression_combo_assignments"):
 if t in tables:print(t,"count",db.execute("SELECT count(*) FROM "+t).fetchone()[0])
print("RESOURCE:",subprocess.run(["df","-h","/opt/agent-platform"],stdout=subprocess.PIPE,text=True).stdout.splitlines()[-1])
print("MEMORY:",subprocess.run(["free","-m"],stdout=subprocess.PIPE,text=True).stdout.splitlines()[1])
print("ENGINE DIRECTORY NAMES:",[x.name for x in pathlib.Path("/opt/agent-platform/engines").iterdir() if x.is_dir() and x.name in ("claw-admin","claw","tenant","tenants","openclaw","workspaces","users","router")])
db.close()
