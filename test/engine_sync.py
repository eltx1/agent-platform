"""Exercise release and volume recovery without Docker permissions or real credentials."""
import io
import json
import os
from pathlib import Path
import shutil
import sys
import tarfile
import tempfile
import unittest
from unittest.mock import patch,call

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'infra/engine-sync'))
import images
import sync

REV = 'b'*40


class Deployment(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.tmp = Path(temp.name)
        for key,value in [('STATE',self.tmp),('OPT',self.tmp),('CURRENT',self.tmp/'current')]:
            mock = patch.object(sync,key,value)
            mock.start()
            self.addCleanup(mock.stop)
        sync.CURRENT.symlink_to(REV)
        self.addCleanup(os.chdir,os.getcwd())
        os.chdir(ROOT)

    def test_release_limits(self):
        for name in ['../outside','public/../../outside','infra/broker.sh','/tmp/bad','lib/a//b']:
            with self.assertRaises(RuntimeError):
                sync.extract(io.BytesIO(images.context({name:b'no'})),self.tmp)
        target = io.BytesIO()
        with tarfile.open(fileobj=target,mode='w') as out:
            item = tarfile.TarInfo('public/link')
            item.type = tarfile.SYMTYPE
            item.linkname = '/etc'
            out.addfile(item)
        target.seek(0)
        with self.assertRaises(RuntimeError):
            sync.extract(target,self.tmp)
        sync.extract(io.BytesIO(images.context({'server.mjs':b'app','infra/tenant/live/upgrade-shared.sh':b'untrusted'})),self.tmp)
        self.assertFalse((self.tmp/'infra/tenant/live/upgrade-shared.sh').exists())
        self.assertEqual((self.tmp/'server.mjs').read_bytes(),b'app')

    def test_release_race(self):
        with patch.object(sync.sp,'check_output',return_value='f'*40+' refs/heads/release/staging'):
            self.assertFalse(sync.stage_release(REV,self.tmp))

    def test_quarantine_and_defer(self):
        with patch.object(sync,'stage_release',return_value=True), patch.object(sync.sp,'run') as run:
            run.return_value.returncode=75
            self.assertEqual(sync.main(),75)
            self.assertFalse((self.tmp/'failed').exists())
            def fail(*args,cwd):
                (cwd/'.rolled-back').touch()
                return sync.sp.CompletedProcess([],1)
            run.side_effect=fail
            self.assertEqual(sync.main(),1)
            self.assertEqual(sync.main(),0)
            self.assertEqual(run.call_count,2)
            (self.tmp/'in-progress').touch()
            with self.assertRaises(RuntimeError):
                sync.main()

    def test_idempotent(self):
        with patch.object(sync,'stage_release',return_value=True), patch.object(sync.sp,'run') as run:
            run.return_value.returncode=0
            self.assertEqual(sync.main(),0)
            self.assertEqual(sync.main(),0)
            run.assert_called_once()

    def test_pins_and_payload(self):
        text = Path('infra/compose.yml').read_text()
        versions = images.versions(text)
        with patch.object(images,'HERE',ROOT/'infra/tenant'):
            files = images.build_files(versions['openclaw'])
            self.assertEqual(set(files),set(images.FILES+['Dockerfile']))
        for changed in [text+text,text.replace(versions['omniroute'],'latest'),text.replace('ghcr.io','bad.org')]:
            with self.assertRaises(RuntimeError):
                images.versions(changed)
        pin = 'lord-tenant:'+versions['openclaw']
        for path in ('.github/workflows/tenant-check.yml','infra/tenant/host/stage.sh'):
            self.assertIn(pin,Path(path).read_text())

    def test_tenant_docker_socket_is_narrow_and_unprivileged(self):
        from types import SimpleNamespace
        user = SimpleNamespace(pw_uid=1008, pw_dir='/srv/agent-platform/agent-tenant')
        with patch.object(images.pwd, 'getpwnam', return_value=user), patch.object(images, 'cmd') as cmd:
            with patch.dict(os.environ, {'LORD_TENANT_DOCKER_SOCKET': images.TENANT_DOCKER_BIND}):
                images.tenant('version')
                self.assertEqual(cmd.call_args.args[:4], ('runuser', '-u', 'agent-tenant', '--'))
                self.assertIn('DOCKER_HOST=unix://' + images.TENANT_DOCKER_BIND, cmd.call_args.args)
            with patch.dict(os.environ, {'LORD_TENANT_DOCKER_SOCKET': '/var/run/docker.sock'}):
                with self.assertRaisesRegex(RuntimeError, 'Unexpected tenant Docker socket'):
                    images.tenant('version')
            with patch.dict(os.environ, {}, clear=True):
                images.tenant('version')
                self.assertIn('DOCKER_HOST=unix:///run/user/1008/docker.sock', cmd.call_args.args)

    def test_fixed_admin_bind_requires_exact_compose_and_secure_parent_chain(self):
        from types import SimpleNamespace
        source = '/opt/agent-platform/engines/claw-admin'
        target = '/home/node/.openclaw'
        mount = dict(Type='bind',Source=source,Destination=target,RW=True,Propagation='rprivate')
        spec = dict(type='bind',source=source,target=target)
        def config(**kw):
            return json.dumps({'services':{'openclaw':{'volumes':[dict(spec,**kw)]}}})
        with patch.object(images,'compose',return_value=config()) as compose, \
             patch.object(Path,'stat',return_value=SimpleNamespace(st_uid=0,st_mode=0o40700)) as stat, \
             patch.object(Path,'is_dir',return_value=True) as directory, \
             patch.object(Path,'resolve',return_value=Path(source)) as resolve:
            self.assertEqual(images.approved_storage('openclaw',[mount]),source)
            for item in [dict(mount,Source='/tmp/state'),dict(mount,RW=False),dict(mount,Propagation='shared'),
                         dict(mount,Destination='/app/data'),dict(mount,Type='volume')]:
                self.assertRaises(RuntimeError,images.approved_storage,'openclaw',[item])
            self.assertRaises(RuntimeError,images.approved_storage,'openclaw',[mount,{}])
            self.assertRaises(RuntimeError,images.approved_storage,'omniroute',[dict(mount,Destination='/app/data')])
            for unsafe in [config(source='/opt/other'),config(read_only=True),config(type='volume')]:
                compose.return_value=unsafe
                self.assertRaises(RuntimeError,images.approved_storage,'openclaw',[mount])
            compose.return_value=config()
            stat.return_value=SimpleNamespace(st_uid=1000,st_mode=0o40700)
            self.assertRaises(RuntimeError,images.approved_storage,'openclaw',[mount])
            stat.return_value=SimpleNamespace(st_uid=0,st_mode=0o40777)
            self.assertRaises(RuntimeError,images.approved_storage,'openclaw',[mount])
            stat.return_value=SimpleNamespace(st_uid=0,st_mode=0o40700)
            directory.return_value=False
            self.assertRaises(RuntimeError,images.approved_storage,'openclaw',[mount])
            directory.return_value=True
            resolve.return_value=Path('/elsewhere')
            self.assertRaises(RuntimeError,images.approved_storage,'openclaw',[mount])

    def test_admin_rollback_when_recreated_mount_changes(self):
        data=self.tmp/'claw-admin'
        data.mkdir()
        (data/'settings').write_text('saved')
        backup=self.tmp/'recovery'
        backup.mkdir()
        original=Path('infra/compose.yml').read_text()
        (self.tmp/'compose.yml').write_text(original)
        plan={'services':{'openclaw':str(data)},'compose':original}
        with patch.object(images,'ENGINES',self.tmp),patch.object(images,'compose'), \
             patch.object(images,'inspect_service',return_value='/other'):
            with self.assertRaisesRegex(RuntimeError,'retain'):
                images.activate(plan,backup)
            (data/'settings').write_text('changed')
            images.restore(plan,backup)
        self.assertEqual((data/'settings').read_text(),'saved')
        self.assertEqual((backup/'openclaw.failed/settings').read_text(),'changed')

    def test_recover_router_data_and_tag(self):
        volume = self.tmp/'data'
        backup = self.tmp/'backup'
        volume.mkdir()
        backup.mkdir()
        (volume/'db').write_text('v1')
        (self.tmp/'compose.yml').write_text('original')
        (self.tmp/'.env').write_text('unchanged')
        plan={'services':{'omniroute':str(volume)},'compose':Path('infra/compose.yml').read_text(),'tenant':['candidate','new','backup','prior']}
        with patch.object(images,'ENGINES',self.tmp),patch.object(images,'compose') as compose,patch.object(images,'tenant') as tenant,patch.object(images,'inspect_service',return_value=str(volume)):
            images.activate(plan,backup)
            self.assertEqual((self.tmp/'compose.yml').read_text(),plan['compose'])
            (volume/'db').write_text('v2')
            (volume/'migrated').touch()
            images.restore(plan,backup)
            self.assertEqual((self.tmp/'compose.yml').read_text(),'original')
            self.assertEqual((volume/'db').read_text(),'v1')
            self.assertTrue((backup/'omniroute.failed/migrated').exists())
            self.assertFalse((volume/'migrated').exists())
            self.assertEqual((self.tmp/'.env').read_text(),'unchanged')
            self.assertEqual(tenant.call_args_list,[call('tag','candidate','new'),call('tag','backup','prior')])
            self.assertEqual(compose.call_args.args[-1],'omniroute')


if __name__=='__main__':
    unittest.main()
