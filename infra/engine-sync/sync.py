"""Locally installed controller. Only the release account reads Git or uses SSH."""
import fcntl
import os
import re
import shutil
import subprocess as sp
import tarfile
import tempfile
from pathlib import Path

BASE = Path('/srv/agent-platform')
OPT = Path('/opt/agent-platform')
HERE = Path(__file__).resolve().parent
STATE = Path('/var/lib/lord-engine-sync')
RELEASE = BASE/'agent-release'
CURRENT = BASE/'releases/current'
SSH = ('ssh -F /dev/null -o BatchMode=yes -o ConnectTimeout=15 -o IdentitiesOnly=yes '
       '-o StrictHostKeyChecking=yes -o UserKnownHostsFile=/etc/agent-platform/github_known_hosts '
       '-i /srv/agent-platform/agent-release/.ssh/repository')
REPO = 'git@github.com:eltx1/agent-platform.git'
LIVE = 'infra/tenant/live/'
GIT = ['runuser','-u','agent-release','--','env','-i','PATH=/usr/bin:/bin',
       'HOME='+str(RELEASE),'GIT_SSH_COMMAND='+SSH,'git','--git-dir='+str(RELEASE/'repo.git')]


def check(ok, detail):
    if not ok:
        raise RuntimeError(detail)


def extract(stream, dest):
    """Write only regular data files into a new private staging directory."""
    budget = 256*1024*1024
    with tarfile.open(fileobj=stream, mode='r|') as archive:
        for entry in archive:
            name = entry.name
            if entry.isdir():
                continue
            budget -= entry.size
            check(entry.isfile() and 0 <= entry.size and budget >= 0 and
                  (name in ('server.mjs','infra/broker.mjs','infra/compose.yml') or
                   name.startswith(('lib/','public/','infra/tenant/'))) and
                  all(x not in ('','..','.') for x in name.split('/')), 'Unsafe archive member')
            if name.startswith('infra/') and not name.endswith(('.mjs','.json','.sh','.yml','/Dockerfile')):
                continue
            if name.startswith(LIVE+'upgrade-shared.'):
                continue
            dst = dest/name
            dst.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
            with archive.extractfile(entry) as source, dst.open('xb') as out:
                shutil.copyfileobj(source, out)


def stage_release(rev, dest):
    remote = sp.check_output(GIT+['ls-remote','--exit-code',REPO,'refs/heads/release/staging'],
                             timeout=50, text=True).split()
    if remote != [rev,'refs/heads/release/staging']:
        return False
    with sp.Popen(GIT+['archive',rev,'server.mjs','lib','public','infra/broker.mjs',
                       'infra/compose.yml','infra/tenant'], stdout=sp.PIPE) as proc:
        try:
            extract(proc.stdout, dest)
            proc.stdout.read(65536)
            proc.stdout.close()
            check(proc.wait(timeout=20) == 0, 'Incomplete release archive')
        except BaseException:
            proc.kill()
            raise
    for suffix in ('sh','mjs'):
        name = 'upgrade-shared.'+suffix
        shutil.copyfile(HERE/name, dest/LIVE/name)
    return True


def remember(key, value):
    tmp = STATE/(key+'.tmp')
    tmp.write_text(value+'\n')
    tmp.replace(STATE/key)


def main():
    os.umask(0o077)
    with (STATE/'lock').open('w') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX | fcntl.LOCK_NB)
        rev = os.readlink(CURRENT)
        check(re.fullmatch('[0-9a-f]{40}', rev), 'Invalid web release')
        if (STATE/'in-progress').exists():
            raise RuntimeError('Interrupted deployment. Inspect the recovery directory before retrying.')
        for key in ('healthy','failed'):
            if (STATE/key).exists() and (STATE/key).read_text().strip() == rev:
                if key == 'failed':
                    print('Quarantined engine release',rev)
                return 0
        with tempfile.TemporaryDirectory(prefix='engine-',dir=OPT) as path:
            stage = Path(path)
            if not stage_release(rev, stage) or os.readlink(CURRENT) != rev:
                return 75
            result = sp.run(['/bin/bash',str(stage/LIVE/'upgrade-shared.sh'),rev,'auto'], cwd=stage)
            if result.returncode == 75:
                return 75
            if result.returncode:
                if (stage/'.rolled-back').exists():
                    remember('failed',rev)
                return 1
            remember('healthy',rev)
            (STATE/'failed').unlink(missing_ok=True)
            print('Verified engine release',rev)
            return 0


if __name__ == '__main__':
    raise SystemExit(main())
