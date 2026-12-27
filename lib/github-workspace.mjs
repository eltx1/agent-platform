// OpenClaw chooses its own reads and edits. This adapter only binds GitHub
// access to one account, repository and revision, and records a review.
import {createHash} from 'node:crypto';
const fail=(code='forbidden',status=403)=>{throw Object.assign(Error(code),{code,status})};
const check=ok=>{if(!ok)fail()};
const sha=s=>typeof s==='string'&&/^[a-f0-9]{40}$/.test(s);
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const safe=p=>typeof p==='string'&&p.length<=300&&p.split('/').every(k=>/^[\w-][\w .-]*$/u.test(k)&&
  !/[. ]$/.test(k)&&!(/^(?:credentials|id_rsa|secrets?|node_modules|vendor)(?:\.|$)|\.(?:pem|key|pfx|p12|env|keystore|jks)$/i.test(k)));
const text=s=>typeof s==='string'&&Buffer.byteLength(s)<=32000&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069\ufffd]/u.test(s);
export function githubWorkspace(db,access){
  db.exec(`CREATE TABLE IF NOT EXISTS github_jobs(
    job TEXT PRIMARY KEY REFERENCES work(id) ON DELETE CASCADE,owner TEXT NOT NULL,scope TEXT NOT NULL,
    changes TEXT NOT NULL DEFAULT '[]',state TEXT NOT NULL DEFAULT 'review',pr INTEGER,uses INTEGER NOT NULL DEFAULT 0)`);
  const row=(owner,id)=>db.prepare('SELECT * FROM github_jobs WHERE owner=? AND job=?').get(owner,id);
  async function bind(owner,repo,valid){
    check(typeof repo==='string'&&/^[a-z0-9-]{1,39}\/[\w-][\w.-]{0,99}$/i.test(repo)&&valid());
    const {request,account}=await access(owner,repo,valid);
    const r=await request('');
    check(r.full_name?.toLowerCase()===repo.toLowerCase()&&Number.isSafeInteger(r.id)&&!r.archived&&r.permissions?.push===true);
    const branch=r.default_branch;
    check(typeof branch==='string'&&branch.length<=180&&branch&&!branch.startsWith('lord-ai/'));
    const head=await request('/commits/'+encodeURIComponent(branch));
    check(sha(head.sha)&&sha(head.commit?.tree?.sha));
    return {repo:r.full_name,account,repository:r.id,branch,base:head.sha,tree:head.commit.tree.sha};
  }
  function attach(owner,id,scope){
    db.prepare('INSERT OR IGNORE INTO github_jobs(job,owner,scope) VALUES(?,?,?)').run(id,owner,JSON.stringify(scope));
    check(row(owner,id).scope===JSON.stringify(scope));
  }
  async function tool(owner,id,d,valid){
    const job=row(owner,id);
    check(job?.state==='review'&&valid()&&job.uses<45);
    const scope=JSON.parse(job.scope),{request,account}=await access(owner,scope.repo,valid);
    check(account===scope.account&&valid());
    const version=db.prepare("UPDATE github_jobs SET uses=uses+1 WHERE job=? AND state='review' AND uses<45 RETURNING uses").get(id)?.uses;
    check(version);
    const tree=await request('/git/trees/'+scope.tree+'?recursive=1');
    check(tree.sha===scope.tree&&!tree.truncated&&Array.isArray(tree.tree));
    const allowed=tree.tree.filter(x=>safe(x.path)&&x.type==='blob'&&['100644','100755'].includes(x.mode)&&sha(x.sha));
    if(d.action==='list'){
      const offset=d.offset??0;check(Number.isSafeInteger(offset)&&offset>=0);
      return {total:allowed.length,files:allowed.slice(offset,offset+100).map(x=>x.path)};
    }
    const {path}=d;
    check(safe(path));
    const original=allowed.find(x=>x.path===path);
    const changes=JSON.parse(job.changes);
    if(d.action==='restore'){
      check(changes.some(x=>x.path===path));
    }else{
      let before=null;
      if(original){
        check(original.size<=32000);
        const blob=await request('/git/blobs/'+original.sha);
        check(blob.sha===original.sha&&blob.encoding==='base64');
        before=Buffer.from(blob.content,'base64').toString('utf8');
        check(text(before));
      }else check(!tree.tree.some(x=>x.path===path||path.startsWith(x.path+'/')&&x.type!=='tree'));
      if(d.action==='read'){
        const pending=changes.find(x=>x.path===path);
        check(pending||original);return {path,content:pending?pending.after:before};
      }
      check(d.action==='stage'&&text(d.content)&&d.content!==before&&d.content.trim());
      const next={path,before,after:d.content,mode:original?.mode??'100644'};
      changes.push(next);
    }
    const result=changes.filter((x,i)=>x.path!==path||d.action==='stage'&&i===changes.length-1);
    check(result.length<=10&&Buffer.byteLength(JSON.stringify(result))<=128000&&valid());
    check(db.prepare("UPDATE github_jobs SET changes=? WHERE job=? AND uses=? AND state='review'").run(JSON.stringify(result),id,version).changes);
    return {pendingReview:result.map(x=>x.path),published:false};
  }
  // A live poll only projects file paths and size changes. The review
  // digest and file contents belong to the completed-task approval flow.
  function progress(owner,id){
    const current=row(owner,id);
    if(current?.state!=='review')return [];
    const count=s=>s?s.split(/\r\n?|\n/).length-Number(/[\r\n]$/.test(s)):0;
    return JSON.parse(current.changes).filter(x=>safe(x.path)).map(({path,before,after})=>({
      path,created:before===null,originalLines:count(before),stagedLines:count(after)
    }));
  }
  function review(owner,id){
    const current=row(owner,id);
    if(!current)return;
    const {repo,base,branch}=JSON.parse(current.scope);
    return {repo,base,branch,head:'lord-ai/'+id,changes:JSON.parse(current.changes),
      digest:digest([id,current.scope,current.changes]),state:current.state,pr:current.pr};
  }
  async function publish(owner,id,stamp,valid){
    check(typeof id==='string'&&/^[0-9a-f-]{36}$/.test(id)&&valid());
    const r=review(owner,id);
    check(r&&r.state==='review'&&r.changes.length&&stamp===r.digest);
    const scope=JSON.parse(row(owner,id).scope);
    const latest=await bind(owner,r.repo,valid);
    if(digest(scope)!==digest(latest))fail('stale',409);
    const {request,account}=await access(owner,r.repo,valid);
    check(scope.account===account&&valid());
    // Claim once before the first remote mutation. Never blindly replay an
    // uncertain write after a lost reply or a process restart.
    check(db.prepare("UPDATE github_jobs SET state='uncertain' WHERE owner=? AND job=? AND state='review' AND changes=?").run(owner,id,JSON.stringify(r.changes)).changes);
    const tree=await request('/git/trees',{base_tree:scope.tree,tree:r.changes.map(x=>({path:x.path,mode:x.mode,type:'blob',content:x.after}))});
    check(sha(tree.sha));
    const title='Lord AI · '+r.changes.length+' file update';
    const commit=await request('/git/commits',{message:title,parents:[scope.base],tree:tree.sha});
    check(sha(commit.sha));
    const ref='refs/heads/'+r.head;
    const created=await request('/git/refs',{ref,sha:commit.sha});
    check(created.ref===ref&&created.object?.sha===commit.sha);
    const pull=await request('/pulls',{title,head:r.head,base:scope.branch,body:'Review the proposed changes before merging.'});
    check(Number.isSafeInteger(pull.number)&&pull.number>0&&pull.head?.sha===commit.sha);
    db.prepare("UPDATE github_jobs SET state='published',pr=? WHERE job=?").run(pull.number,id);
    return {pr:pull.number};
  }
  return {bind,attach,tool,progress,review,publish};
}
