#!/usr/bin/env python3
# Owner-only interactive display on the already authorized server console.
# No key or password is persisted or placed in command arguments.
import os,sys,subprocess,json,sqlite3,hmac,warnings
if os.geteuid()!=0 or not sys.stdin.isatty() or not sys.stdout.isatty():
    raise SystemExit("Interactive OVH owner console only.")
name="agent-platform-engines-omniroute-1"
p="/var/lib/docker/volumes/agent-platform-engines_router-data/_data/storage.sqlite"
# Wait for the owner, then display only the current bootstrap admin dashboard password.
try:
    input("Press Enter only if you're the owner and ready to view your OmniRoute dashboard password. Ctrl+C cancels. ")
    conf=json.loads(subprocess.check_output(["docker","inspect",name],stderr=subprocess.DEVNULL))[0]
    env=dict(x.split("=",1) for x in conf["Config"]["Env"] if "=" in x)
    pwd=env.get("INITIAL_PASSWORD")
    con=sqlite3.connect("file:"+p+"?mode=ro",uri=True,timeout=4)
    row=con.execute("SELECT value FROM key_value WHERE namespace='settings' AND key=?",("password",)).fetchone()
    con.close()
    stored=json.loads(row[0]) if row else None
    if not pwd or not stored: raise RuntimeError()
    try:
        import bcrypt
        ok=bcrypt.checkpw(pwd.encode(),stored.encode())
    except ImportError:
        with warnings.catch_warnings():
            warnings.simplefilter("ignore",DeprecationWarning)
            import crypt
            ok=hmac.compare_digest(crypt.crypt(pwd,stored) or "",stored)
    if not ok:raise RuntimeError()
    print("\033[2J\033[3J\033[H",end="")
    print("OmniRoute dashboard password (private):\n\n"+pwd+"\n",flush=True)
    input("After entering it in the OmniRoute login page, press Enter here to clear the console. ")
except (KeyboardInterrupt,EOFError):
    pass
except Exception:
    print("Unable to confirm the stored password. No secret displayed.",flush=True)
finally:
    print("\033[2J\033[3J\033[H",end="",flush=True)
