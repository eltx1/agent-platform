#!/usr/bin/env python3
import sqlite3,json
d=sqlite3.connect("file:/var/lib/docker/volumes/agent-platform-engines_router-data/_data/storage.sqlite?mode=ro",uri=True)
for k,v in d.execute("SELECT key,value FROM key_value WHERE namespace='compression' AND key IN ('enabled','defaultMode','autoTriggerTokens','cacheMinutes','comboOverrides','preserveSystemPrompt','activeComboId','mcpAccessibility')"):
 try:o=json.loads(v)
 except:o=v
 if k=="activeComboId":o=bool(o)
 if k=="comboOverrides":
  if isinstance(o,dict):o={"count":len(o),"modes":sorted(set(str(x) for x in o.values() if isinstance(x,(bool,int,str)) and str(x) in ("off","lite","rtk","auto","true","false")))}
  else:o={"count":len(o) if isinstance(o,list) else 0}
 if isinstance(o,dict) and k!="comboOverrides":o={"count":len(o)}
 print(k,"=",o)
for n,r in d.execute("SELECT name,data FROM combos WHERE name IN ('chat','agent')"):
 p=json.loads(r);c=p.get("config") or {};print(n,"compressionMode",c.get("compressionMode"),"safe mode",c.get("mode"),"quality strategy",c.get("autoStrategy"),"contextCacheProtection column")
print("usage rows24h and input/output/reasoning avg/max",d.execute("SELECT count(*),round(avg(tokens_input)),max(tokens_input),round(avg(tokens_output)),max(tokens_output),round(avg(tokens_reasoning)),max(tokens_reasoning) FROM usage_history WHERE julianday(timestamp)>=julianday('now','-1 day')").fetchone())
print("compression analytics",d.execute("SELECT mode,count(*),sum(original_tokens),sum(compressed_tokens) FROM compression_analytics GROUP BY mode").fetchall())
print("compression profile",d.execute("SELECT name,is_default,output_mode,output_mode_intensity FROM compression_combos").fetchall())
d.close()
