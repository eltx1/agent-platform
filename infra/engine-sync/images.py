"""Host-owned image upgrade logic. Never feed fetched Compose or build recipes to Docker."""
import hashlib
import io
import json
import os
import pwd
import re
import shutil
import subprocess as sp
import sys
import tarfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ENGINES = Path('/opt/agent-platform/engines')
LIVE = Path('/opt/agent-platform/tenant-live/infra/tenant')
TENANT = Path('infra/tenant')
PLAN = Path('.images.json')
PREFIX = {'omniroute':'ghcr.io/cheaper-inference/omniroute', 'openclaw':'ghcr.io/openclaw/openclaw'}
MOUNTS = {'omniroute':('/app/data','router-data'), 'openclaw':('/home/node/.openclaw','claw-state')}
VERSION = r'[1-9][0-9]{0,4}\.[0-9]{1,4}\.[0-9]{1,4}'
FILES = ['policies.json','agent.sh','browser.sh','close-browser.sh','private.sh']
GIB = 1024**3
TENANT_DOCKER_BIND = '/run/lord-engine-sync-tenant-docker.sock'


def require(ok, why):
    if not ok:
        raise RuntimeError(why)


def cmd(*args, data=None):
    return sp.check_output(args, input=data).decode().strip()


def compose(*args):
    return cmd('docker','compose','--project-directory',ENGINES,'--env-file',ENGINES/'.env',
               '-f',ENGINES/'compose.yml',*args)


def tenant(*args, data=None):
    user = pwd.getpwnam('agent-tenant')
    runtime = '/run/user/%d' % user.pw_uid
    mounted = os.environ.get('LORD_TENANT_DOCKER_SOCKET')
    require(mounted is None or mounted == TENANT_DOCKER_BIND, 'Unexpected tenant Docker socket')
    socket = mounted or runtime + '/docker.sock'
    return cmd('runuser','-u','agent-tenant','--','env','-i','PATH=/usr/bin:/bin',
               'HOME='+user.pw_dir,'XDG_RUNTIME_DIR='+runtime,'DOCKER_BUILDKIT=0','DOCKER_HOST=unix://'+socket,
               'docker',*args,data=data)


def versions(text):
    versions = {}
    for key, prefix in PREFIX.items():
        matches = re.findall(r'^    image: '+re.escape(prefix)+':('+VERSION+r')$', text, re.M)
        require(len(matches)==1 and text.count(prefix+':')==1, 'Expected a single exact image pin for '+key)
        versions[key] = matches[0]
    return versions


def tag(folder):
    entries = re.findall(r"^const image='lord-tenant:("+VERSION+r")';$", (folder/'docker.mjs').read_text(), re.M)
    require(len(entries)==1, 'Missing tenant pin')
    return entries[0]


def build_files(version):
    recipe = (HERE/'Dockerfile').read_bytes()
    recipe = re.sub(rb'\AFrom ghcr.io/openclaw/openclaw:[0-9.]+\n',
                    ('FROM '+PREFIX['openclaw']+':'+version+'\n').encode(), recipe, flags=re.I)
    require(recipe==(TENANT/'Dockerfile').read_bytes() and version==tag(TENANT),
            'Tenant build template or version needs review')
    return {'Dockerfile':recipe, **{name:(TENANT/name).read_bytes() for name in FILES}}


def context(files):
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf,mode='w') as archive:
        for name, content in files.items():
            item = tarfile.TarInfo(name)
            item.size = len(content)
            item.mode = 0o644
            archive.addfile(item,io.BytesIO(content))
    return buf.getvalue()


def verify_files(image, files):
    paths = ['/etc/chromium/policies/managed/lord.json']+['/usr/local/bin/'+n for n in FILES[1:]]
    hashes = tenant('run','--rm','--pull','never','--read-only','--network','none','--cap-drop','ALL',
                    '--security-opt=no-new-privileges','--entrypoint','sha256sum',image,*paths)
    return [line.split()[0] for line in hashes.splitlines()]==[hashlib.sha256(files[x]).hexdigest() for x in FILES]


def approved_storage(key, mounts):
    """Only the original named volumes or the fixed standalone admin state."""
    dest,volume = MOUNTS[key]
    direct = [m for m in mounts if m.get('Destination')==dest]
    require(len(direct)==1 and direct[0].get('RW') is True, 'Unknown storage mount')
    mount = direct[0]
    if key=='openclaw' and mount.get('Type')=='bind':
        source = ENGINES/'claw-admin'
        require(mount.get('Source')==str(source) and mount.get('Propagation')=='rprivate'
                and len(mounts)==1, 'Unknown admin storage mount')
        # Docker's runtime state and the next Compose recreation must agree.
        # Never emit the resolved configuration, which can contain credentials.
        spec = json.loads(compose('config','--format','json'))['services'][key]['volumes']
        require(len(spec)==1 and spec[0].get('type')=='bind' and
                spec[0].get('source')==str(source) and spec[0].get('target')==dest
                and not spec[0].get('read_only'), 'Admin storage differs from Compose')
        for parent in source.parents:
            meta = parent.stat()
            require(meta.st_uid==0 and not meta.st_mode & 0o022, 'Unsafe admin storage parent')
    else:
        name = 'agent-platform-engines_'+volume
        source = Path('/var/lib/docker/volumes')/name/'_data'
        require(mount.get('Type')=='volume' and mount.get('Name')==name
                and mount.get('Source')==str(source), 'Unknown storage mount')
    require(source.is_dir() and source.resolve()==source, 'Unknown storage path')
    return str(source)


def inspect_service(key, old):
    cid = compose('ps','-q',key)
    if not cid and key=='openclaw':
        return None  # Optional legacy pilot, never bring it online implicitly.
    require(re.fullmatch('[a-f0-9]{12,64}',cid), 'Expected running '+key)
    image = PREFIX[key]+':'+old
    actual = cmd('docker','inspect','--format','{{.Config.Image}} {{.Image}}',cid)
    require(actual==image+' '+cmd('docker','image','inspect','--format','{{.Id}}',image),
            'Running image differs from local release for '+key)
    mounts = json.loads(cmd('docker','inspect','--format','{{json .Mounts}}',cid))
    return approved_storage(key,mounts)


def prepare(rev):
    require(re.fullmatch('[0-9a-f]{40}',rev), 'Invalid release')
    current = (ENGINES/'compose.yml').read_text()
    old = versions(current)
    wanted = versions(Path('infra/compose.yml').read_text())
    claw = wanted['openclaw']
    files = build_files(claw)
    plan = {'services':{},'rev':rev}
    require(ENGINES.resolve()==ENGINES and (ENGINES/'compose.yml').resolve()==ENGINES/'compose.yml',
            'Unexpected engine path')
    require(not list(ENGINES.glob('*override*.y*ml')), 'Review local Compose overrides')
    for key, version in wanted.items():
        require(tuple(map(int,version.split('.'))) >= tuple(map(int,old[key].split('.'))),
                'Refusing automatic downgrade')
        if old[key]==version:
            continue
        source = inspect_service(key,old[key])
        if not source:
            continue
        before = PREFIX[key]+':'+old[key]
        after = PREFIX[key]+':'+version
        require(shutil.disk_usage(ENGINES).free>4*GIB, 'Insufficient image space')
        cmd('docker','pull',after)
        plan['services'][key] = source
        current = current.replace('    image: '+before+'\n','    image: '+after+'\n')
        require(versions(current)[key]==version,'Cannot patch local Compose pin')
    prior = tag(LIVE)
    require(tuple(map(int,claw.split('.'))) >= tuple(map(int,prior.split('.'))),'Refusing tenant downgrade')
    old_tag = 'lord-tenant:'+prior
    if claw!=prior or not verify_files(old_tag,files):
        require(shutil.disk_usage('/srv/agent-platform/agent-tenant').free>5*GIB,'Insufficient build space')
        new = 'lord-tenant:candidate-'+rev
        tenant('build','-t',new,'-',data=context(files))
        require(verify_files(new,files),'Candidate payload mismatch')
        backup = 'lord-tenant:previous-'+rev
        tenant('tag',old_tag,backup)
        plan['tenant'] = [new,'lord-tenant:'+claw,backup,old_tag]
    plan['compose'] = current
    PLAN.write_text(json.dumps(plan))
    if plan['services'] or 'tenant' in plan:
        Path('.image-change').touch()


def replace_config(content):
    tmp = ENGINES/'.lord-sync.tmp'
    with tmp.open('x') as out:
        out.write(content)
    tmp.replace(ENGINES/'compose.yml')


def restart(key):
    compose('up','-d','--no-deps','--no-build','--pull','never','--wait','--wait-timeout','240',key)


def activate(plan, snapshot):
    if plan['services']:
        shutil.copy2(ENGINES/'compose.yml',snapshot/'compose.yml')
        for key,source in plan['services'].items():
            size = int(cmd('du','-sx','--block-size=1',source).split()[0])
            require(shutil.disk_usage(snapshot).free > 2*size+GIB, 'Insufficient backup space')
            (snapshot/(key+'.stopping')).touch()
            compose('stop','-t','60',key)
            cmd('cp','-a','--one-file-system','--reflink=auto',source,snapshot/key)
        replace_config(plan['compose'])
        compose('config','--quiet')
        for key in plan['services']:
            (snapshot/(key+'.switching')).touch()
            restart(key)
            require(inspect_service(key, versions(plan['compose'])[key])==plan['services'][key],
                    'Updated service did not retain the approved storage')
    if 'tenant' in plan:
        tenant('tag',*plan['tenant'][:2])


def restore(plan, snapshot):
    if (snapshot/'compose.yml').exists():
        replace_config((snapshot/'compose.yml').read_text())
    failures = []
    if 'tenant' in plan:
        try:
            tenant('tag',*plan['tenant'][2:])
        except Exception:
            failures.append('tenant')
    for key,source in plan['services'].items():
        try:
            if (snapshot/(key+'.switching')).exists():
                compose('stop','-t','60',key)
                require(Path(source).resolve()==Path(source),'Volume path changed')
                failed = snapshot/(key+'.failed')
                failed.mkdir()
                for child in Path(source).iterdir():
                    shutil.move(child,failed/child.name)
                cmd('cp','-a','--one-file-system',str(snapshot/key)+'/.',source)
            if (snapshot/(key+'.stopping')).exists():
                restart(key)
        except Exception:
            failures.append(key)
    require(not failures,'Recovery needs inspection: '+','.join(failures))


if __name__=='__main__':
    os.umask(0o077)
    action,arg = sys.argv[1:]
    if action=='prepare':
        prepare(arg)
    elif action in ('activate','restore'):
        snapshot = Path(arg)
        require(snapshot.resolve()==snapshot and snapshot.parent==Path('/var/backups') and
                snapshot.name.startswith('lord-shared.'),'Invalid backup')
        if action=='activate':
            shutil.copyfile(PLAN,snapshot/'images.json')
            activate(json.loads(PLAN.read_text()),snapshot)
        else:
            restore(json.loads(PLAN.read_text()),snapshot)
    else:
        raise ValueError('Unknown operation')
