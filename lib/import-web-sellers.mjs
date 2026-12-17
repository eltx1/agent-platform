// One-time operator migration for hosts with the initial GAM rollout (v1)
// and an external ads.txt. No HTTP endpoint or automatic import on restart.
import {createHash} from 'node:crypto';
import {readFileSync,realpathSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {sellerFile} from './ad-settings.mjs';

export function importWebSellers(db,source,expected,mode){
  if(!['--check','--apply'].includes(mode))throw Error('Choose --check or --apply');
  if(!Buffer.isBuffer(source)||source.length>128*1024)throw Error('Invalid file size or input');
  const digest=createHash('sha256').update(source).digest('hex');
  if(expected!==digest)throw Error('Source differs from the verified original');
  const content=sellerFile(source.toString('utf8'));
  if(!source.equals(Buffer.from(content)))throw Error('Validation would change the file');
  const apply=mode==='--apply';
  db.exec(apply?'BEGIN IMMEDIATE':'BEGIN');
  try{
    const current=db.prepare('SELECT version,action,web_file,app_file FROM ad_revisions ORDER BY version DESC LIMIT 1').get();
    if(current?.version!==1||current.action!=='imported'||current.web_file!==null||!current.app_file)
      throw Error('Expected untouched inventory v1 with unmanaged ads.txt');
    if(apply){
      const now=Date.now();
      const result=db.prepare(`INSERT INTO ad_revisions(version,created,action,enabled,surfaces,web_file,app_file)
        SELECT 2,?,'ads.txt',enabled,surfaces,?,app_file FROM ad_revisions WHERE version=1`).run(now,content);
      if(result.changes!==1)throw Error('Import failed');
      db.prepare("INSERT INTO audit(actor,action,target,created) VALUES('system','ads','ads.txt import → v2',?)").run(now);
      if(db.prepare('SELECT web_file FROM ad_revisions WHERE version=2').get()?.web_file!==content)
        throw Error('Stored copy mismatch');
    }
    db.exec('COMMIT');
    return {version:apply?2:1,bytes:source.length,sha256:digest};
  }catch(error){
    db.exec('ROLLBACK');
    throw error;
  }
}

if(import.meta.main){
  const [mode,path,expected,...extra]=process.argv.slice(2);
  if(!['--check','--apply'].includes(mode)||!path||!expected||extra.length)
    throw Error('Usage: import-web-sellers.mjs --check|--apply database original-sha256 < live-ads.txt');
  const db=new DatabaseSync(realpathSync(path),{readOnly:mode==='--check'});
  try{console.log(importWebSellers(db,readFileSync(0),expected,mode))}
  finally{db.close()}
}
