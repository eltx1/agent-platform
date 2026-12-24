#!/usr/bin/env python3
import os, subprocess, json, sqlite3, pathlib, socket, time, re, hmac, warnings
assert os.geteuid()==0
def run(*args): return subprocess.run(args,check=True,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=15).stdout
def inspect(n): return json.loads(run("docker","inspect",n))[0]
O="agent-platform-engines-omniroute-1"; C="agent-platform-engines-openclaw-1"
try:
 o=inspect(O)
 env=dict(x.split("=",1) for x in o["Config"]["Env"] if "=" in x)
 print("OmniRoute image:",o["Config"]["Image"])
 data=env.get("DATA_DIR")
 candidates=[]
 for m in o["Mounts"]:
    dest=pathlib.PurePosixPath(m["Destination"]); src=pathlib.Path(m["Source"])
    if data:
      dp=pathlib.PurePosixPath(data)
      if dp==dest or dest in dp.parents:
        candidates.append(src.joinpath(*dp.relative_to(dest).parts)/"storage.sqlite")
    if src.is_dir() and (src/"storage.sqlite").is_file(): candidates.append(src/"storage.sqlite")
 candidates=list(set(p for p in candidates if p.is_file()))
 print("Persistent DB candidates:",[str(p) for p in candidates])
 if len(candidates)==1:
    p=candidates[0]; con=sqlite3.connect(p.as_uri()+"?mode=ro",uri=True,timeout=5)
    row=con.execute("SELECT value FROM key_value WHERE namespace=? AND key=?",("settings","password")).fetchone()
    pw=json.loads(row[0]) if row else None
    con.close()
    init=env.get("INITIAL_PASSWORD")
    print("Stored native password set:",isinstance(pw,str) and bool(pw))
    print("Bootstrap password configured:",bool(init))
    if pw and init:
      if re.match(r"^\$2[aby]\$",pw):
        try:
          import bcrypt
          matched=bcrypt.checkpw(init.encode(),pw.encode())
        except ImportError:
          with warnings.catch_warnings():
            warnings.simplefilter("ignore",DeprecationWarning)
            import crypt
            matched=hmac.compare_digest(crypt.crypt(init,pw) or "",pw)
        print("Bootstrap matches persisted hash:",matched)
      else: print("Unexpected password hash format - not compared")
    print("OmniRoute reset CLI present:",subprocess.run(["docker","exec",O,"sh","-c","command -v omniroute >/dev/null"],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL).returncode==0)
except Exception as e: print("Password check blocked:",type(e).__name__)
# Actual peer on a new held loopback TCP connection; never infer from guessed CIDR.
try:
 c=inspect(C); pid=c["State"]["Pid"]
 print("OpenClaw network gateways:",[{ "network":k,"gateway":v.get("Gateway"),"address":v.get("IPAddress") } for k,v in c["NetworkSettings"]["Networks"].items()])
 def rows():
    return set(run("nsenter","-t",str(pid),"-n","ss","-tnH","state","established","( sport = :18789 )").decode().splitlines())
 b=rows(); sock=socket.create_connection(("127.0.0.1",24189),timeout=3)
 try:
    time.sleep(.3)
    extra=rows()-b
    print("NEW GATEWAY TCP PEER:",[r.split()[-1] for r in sorted(extra)])
 finally: sock.close()
except Exception as e: print("Peer probe blocked:",type(e).__name__)
try:
 text=run("nginx","-T").decode()
 lines=[l.strip() for l in text.splitlines() if re.match(r"^\s*(?:set_real_ip_from|real_ip_header|real_ip_recursive)\b",l)]
 print("Nginx real IP directives count:",len(lines),"unique:",sorted(set(lines)))
except Exception as e: print("Nginx read blocked:",type(e).__name__)
