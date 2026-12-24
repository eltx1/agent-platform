#!/usr/bin/env python3
import copy, datetime, json, os, pathlib, re, shutil, stat, subprocess, tempfile, time, http.client
C="agent-platform-engines-openclaw-1"
P=pathlib.Path("/opt/agent-platform/engines/claw-admin/openclaw.json")
INSIDE="/home/node/.openclaw"
NEW="https://openclaw-admin.lordai.net"
BACKUP=pathlib.Path("/etc/lord-admin-gate/openclaw-before-exact-origin.json")
def run(*args, timeout=25):
    return subprocess.run(args,check=True,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=timeout).stdout
def inspect(): return json.loads(run("docker","inspect",C))[0]
def status(port):
    c=http.client.HTTPConnection("127.0.0.1",port,timeout=5)
    try:
        c.request("GET","/")
        r=c.getresponse()
        return r.status
    finally: c.close()
def state():
    return {port:status(port) for port in (24128,24189,24201)}
assert os.geteuid()==0
before=inspect()
assert before["State"]["Running"] is True
assert any(m["Type"]=="bind" and m["Source"]==str(P.parent) and m["Destination"]==INSIDE for m in before["Mounts"])
assert not P.is_symlink() and P.is_file()
raw=P.read_bytes()
old=json.loads(raw)
gw=old["gateway"]
orig=gw["controlUi"]["allowedOrigins"]
assert gw["controlUi"]["enabled"] is True and gw["auth"]["mode"]=="token"
assert isinstance(orig,list) and all(isinstance(x,str) for x in orig)
assert set(orig)=={"http://127.0.0.1:24189","http://localhost:24189"}
assert gw.get("reload",{}).get("mode","hybrid") in ("hybrid","hot")
updated=copy.deepcopy(old)
updated["gateway"]["controlUi"]["allowedOrigins"]=orig+[NEW]
st=P.stat()
assert not BACKUP.exists(), "Existing backup prevents overwrite"
health0=state()
assert all(200<=health0[p]<400 for p in (24128,24189))
assert health0[24201]==421
print("native health before:",health0,"reload mode:",gw.get("reload",{}).get("mode","hybrid"),flush=True)
run("docker","exec",C,"openclaw","config","validate")
fd,temp=tempfile.mkstemp(prefix=".lord-gate-stage-",suffix=".json",dir=P.parent)
stage=pathlib.Path(temp)
replaced=False
def set_bytes(path, content):
    with open(path,"wb") as f:
        f.write(content);f.flush();os.fsync(f.fileno())
def atomic_restore():
    fd2,t2=tempfile.mkstemp(prefix=".lord-gate-rollback-",suffix=".json",dir=P.parent);os.close(fd2)
    set_bytes(t2,raw)
    os.chown(t2,st.st_uid,st.st_gid);os.chmod(t2,stat.S_IMODE(st.st_mode))
    os.replace(t2,P)
try:
    os.close(fd)
    set_bytes(stage,(json.dumps(updated,indent=2,ensure_ascii=False)+"\n").encode("utf-8"))
    os.chown(stage,st.st_uid,st.st_gid);os.chmod(stage,stat.S_IMODE(st.st_mode))
    stage_inside=INSIDE+"/"+stage.name
    chosen=run("docker","exec","-e","OPENCLAW_CONFIG_PATH="+stage_inside,C,"openclaw","config","file").decode().strip()
    if stage_inside not in chosen: raise RuntimeError("Config validation path not confirmed")
    run("docker","exec","-e","OPENCLAW_CONFIG_PATH="+stage_inside,C,"openclaw","config","validate")
    assert P.read_bytes()==raw, "Concurrent config change; abort"
    fd2=os.open(BACKUP,os.O_CREAT|os.O_EXCL|os.O_WRONLY,0o600)
    with os.fdopen(fd2,"wb") as f:
        f.write(raw);f.flush();os.fsync(f.fileno())
    since=datetime.datetime.now(datetime.timezone.utc).isoformat()
    os.replace(stage,P);replaced=True
    time.sleep(3)
    actual=json.loads(run("docker","exec",C,"cat",INSIDE+"/openclaw.json"))
    assert actual==updated, "Mounted config differs"
    assert actual["gateway"]["auth"]==gw["auth"], "Gateway auth differs"
    run("docker","exec",C,"openclaw","config","validate")
    health1=state()
    assert all(200<=health1[p]<400 for p in (24128,24189))
    assert health1[24201]==421
    after=inspect()
    assert after["State"]["StartedAt"]==before["State"]["StartedAt"] and after["RestartCount"]==before["RestartCount"], "Container restarted"
    # Read only reload events, do not print gateway logs or authentication values.
    reload_ok=False
    for _ in range(6):
        proc=subprocess.run(["docker","logs","--since",since,C],stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=10)
        logs=(proc.stdout+proc.stderr).decode(errors="replace")
        if re.search(r"(?:config[^\n]*reload|reload[^\n]*config)[^\n]*(?:applied|complete|success|allowedOrigins)|allowedOrigins[^\n]*(?:hot reload|updated|applied)",logs,re.I):
            reload_ok=True;break
        time.sleep(1)
    print("Native health after:",health1, "same container start:",True, "gateway auth unchanged:",True, "exact origins:",actual["gateway"]["controlUi"]["allowedOrigins"],flush=True)
    print("Reload event found:",reload_ok,flush=True)
    if not reload_ok:
        print("Config on disk validated; runtime reload log not positively identified. No restart attempted.",flush=True)
    print("OPENCLAW_EXACT_ORIGIN_UPDATE_OK",flush=True)
except BaseException as e:
    if replaced:
        atomic_restore()
        print("Only origin config restored from prior bytes after failed validation",flush=True)
    print("FAILED:",type(e).__name__,str(e).splitlines()[0][:180],flush=True)
    raise SystemExit(1)
finally:
    stage.unlink(missing_ok=True)
