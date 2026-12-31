import {createHash,randomUUID} from 'node:crypto';
import {membershipFor} from './platform.mjs';
import {runtimeFor} from './runtime-policy.mjs';

const fail=(status=400,code='invalid')=>{throw Object.assign(Error(code),{status,code})};
function string(value,max,blank=false){
  if(typeof value!=='string'||(!blank&&!value.trim())||value.length>max||!value.isWellFormed()||
     /[\x00-\x08\x0b\x0c\x0e-\x1f]/u.test(value))fail();
  return value;
}
const pos=n=>Number.isSafeInteger(n)&&n>0?n:fail();
const grant=role=>['editor','reviewer','viewer'].includes(role)?role:fail();
const pageSize=25;
const page=rows=>({items:rows.slice(0,pageSize),more:rows.length>pageSize,pageSize});

// A workspace is a separate publication boundary. Neither private tasks nor
// unshared project files can be addressed by this API.
export function collaboration(db){
  db.exec(`
    CREATE TABLE IF NOT EXISTS team_spaces(
      id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL, created INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS team_by_owner ON team_spaces(owner);
    CREATE TABLE IF NOT EXISTS team_members(
      id TEXT PRIMARY KEY, space TEXT NOT NULL REFERENCES team_spaces(id) ON DELETE CASCADE,
      member TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role TEXT NOT NULL CHECK(role IN ('editor','reviewer','viewer')),
      accepted INTEGER, UNIQUE(space,member));
    CREATE INDEX IF NOT EXISTS team_by_member ON team_members(member);
    CREATE TABLE IF NOT EXISTS team_docs(
      id TEXT PRIMARY KEY, space TEXT NOT NULL REFERENCES team_spaces(id) ON DELETE CASCADE,
      head INTEGER NOT NULL, updated INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS team_by_space ON team_docs(space,updated);
    CREATE TABLE IF NOT EXISTS team_versions(
      doc TEXT NOT NULL REFERENCES team_docs(id) ON DELETE CASCADE, rev INTEGER NOT NULL,
      title TEXT NOT NULL, body TEXT NOT NULL,
      author TEXT REFERENCES users(id) ON DELETE SET NULL,
      original TEXT REFERENCES users(id) ON DELETE SET NULL,
      restored INTEGER, stamp INTEGER NOT NULL, bytes INTEGER NOT NULL, PRIMARY KEY(doc,rev));
    CREATE TABLE IF NOT EXISTS team_reviews(
      doc TEXT NOT NULL, rev INTEGER NOT NULL, reviewer TEXT REFERENCES users(id) ON DELETE SET NULL,
      decision TEXT NOT NULL CHECK(decision IN ('approved','changes')), comment TEXT NOT NULL,
      line INTEGER, reviewed INTEGER NOT NULL, bytes INTEGER NOT NULL, PRIMARY KEY(doc,rev),
      FOREIGN KEY(doc,rev) REFERENCES team_versions(doc,rev) ON DELETE CASCADE);
  `);
  const get=(q,...p)=>db.prepare(q).get(...p),all=(q,...p)=>db.prepare(q).all(...p),
    run=(q,...p)=>db.prepare(q).run(...p);
  function policy(owner){
    const installed=get("SELECT 1 FROM sqlite_schema WHERE name='runtime_policy'");
    const {workspaces,teamSeats,teamStorageKB}=runtimeFor(db,installed?membershipFor(db,owner).code:'');
    return {workspaces,teamSeats,teamStorageKB};
  }
  function usage(owner){
    return get(`SELECT coalesce(sum(v.bytes),0)+coalesce(sum(r.bytes),0) AS bytes FROM team_spaces s
      JOIN team_docs d ON d.space=s.id JOIN team_versions v ON v.doc=d.id
      LEFT JOIN team_reviews r ON r.doc=v.doc AND r.rev=v.rev WHERE s.owner=?`,owner).bytes;
  }
  function execute({id:actor},data){
    const {action}=data,now=Date.now();
    if(action==='list'){
      const spaces=all(`SELECT s.id,s.name,u.handle AS owner,coalesce(m.role,'owner') AS role
        FROM team_spaces s JOIN users u ON u.id=s.owner
        LEFT JOIN team_members m ON m.space=s.id AND m.member=?
        WHERE s.owner=? OR m.accepted IS NOT NULL ORDER BY s.created DESC`,actor,actor);
      const invitations=all(`SELECT m.id,s.name,u.handle AS owner,m.role FROM team_members m
        JOIN team_spaces s ON s.id=m.space JOIN users u ON s.owner=u.id
        WHERE m.member=? AND m.accepted IS NULL ORDER BY m.rowid DESC LIMIT 100`,actor);
      return {spaces,invitations,policy:policy(actor),bytes:usage(actor)};
    }
    if(action==='create'){
      const name=string(data.name,100).trim(),id=randomUUID();
      if(get('SELECT count(*) AS n FROM team_spaces WHERE owner=?',actor).n>=policy(actor).workspaces)fail(409,'workspace_limit');
      run('INSERT INTO team_spaces VALUES(?,?,?,?)',id,actor,name,now);
      return {space:id};
    }
    if(action==='accept'||action==='decline'){
      const invitation=get('SELECT * FROM team_members WHERE id=? AND member=? AND accepted IS NULL',string(data.invitation,64),actor);
      if(!invitation)fail(404,'not_found');
      if(action==='decline'){
        run('DELETE FROM team_members WHERE id=?',invitation.id);
        return {ok:true};
      }
      if(invitation.role!==grant(data.role))fail(409,'conflict');
      run('UPDATE team_members SET accepted=? WHERE id=?',now,invitation.id);
      return {space:invitation.space};
    }
    const space=string(data.space,64);
    const s=get(`SELECT s.name,s.owner,u.handle,m.role FROM team_spaces s JOIN users u ON u.id=s.owner
      LEFT JOIN team_members m ON s.id=m.space AND m.member=? AND m.accepted IS NOT NULL
      WHERE s.id=? AND (s.owner=? OR m.id IS NOT NULL)`,actor,space,actor);
    if(!s)fail(404,'not_found');
    const owner=s.owner===actor,role=owner?'owner':s.role,
      writer=owner||role==='editor',reviewer=owner||role==='reviewer';
    const offset=()=>data.offset===undefined||data.offset===0?0:pos(data.offset);
    if(action==='workspace'){
      const members=all(`SELECT m.id,u.handle,m.role,m.accepted FROM team_members m JOIN users u
        ON u.id=m.member WHERE m.space=? AND (? OR m.accepted IS NOT NULL) ORDER BY u.handle`,space,+owner);
      // Filter the entire workspace before pagination. "mine" uses the same
      // attribution checks as the review action, including restored drafts.
      const filter=data.filter??'all';
      if(!['all','pending','changes','approved','mine'].includes(filter))fail();
      const where=filter==='mine'?' AND r.decision IS NULL AND ? AND v.author IS NOT ? AND v.original IS NOT ?':
        filter==='pending'?' AND r.decision IS NULL':filter==='all'?'':' AND r.decision=?';
      const params=filter==='mine'?[+reviewer,actor,actor]:['changes','approved'].includes(filter)?[filter]:[];
      const docs=page(all(`SELECT d.id,d.head,d.updated,v.title,u.handle AS author,r.decision
        FROM team_docs d JOIN team_versions v ON v.doc=d.id AND v.rev=d.head
        LEFT JOIN users u ON u.id=v.author LEFT JOIN team_reviews r ON r.doc=d.id AND r.rev=d.head
        WHERE d.space=?${where} ORDER BY d.updated DESC,d.id LIMIT ? OFFSET ?`,space,...params,pageSize+1,offset()));
      return {name:s.name,owner:s.handle,role,members,docs,...(owner?{policy:policy(actor),bytes:usage(actor)}:{})};
    }
    if(action==='leave'&&!owner){
      run('DELETE FROM team_members WHERE space=? AND member=?',space,actor);
      return {ok:true};
    }
    if(action==='delete'&&owner){
      if(data.name!==s.name)fail();
      run('DELETE FROM team_spaces WHERE id=?',space);
      return {ok:true};
    }
    if(action==='invite'&&owner){
      const handle=string(data.handle,100).trim().replace(/^@/,'').toLowerCase();
      const invitee=get('SELECT id FROM users WHERE handle=? COLLATE NOCASE',handle);
      if(!invitee||invitee.id===actor)fail(400,'invite');
      if(get('SELECT 1 FROM team_members WHERE space=? AND member=?',space,invitee.id))fail(409,'already_invited');
      if(get('SELECT count(*) AS n FROM team_members WHERE space=?',space).n+1>=policy(actor).teamSeats)fail(409,'seat_limit');
      run('INSERT INTO team_members VALUES(?,?,?,?,NULL)',randomUUID(),space,invitee.id,grant(data.role));
      return {ok:true};
    }
    if((action==='role'||action==='revoke')&&owner){
      const member=string(data.member,64);
      const change=action==='role'
        ?run('UPDATE team_members SET role=? WHERE id=? AND space=?',grant(data.role),member,space)
        :run('DELETE FROM team_members WHERE id=? AND space=?',member,space);
      if(change.changes!==1)fail(404,'not_found');
      return {ok:true};
    }
    if(!['save','read','restore','review','exportApproval'].includes(action))fail(403,'forbidden');
    if(action==='review'&&!reviewer)fail(403,'forbidden');
    if((action==='restore'||action==='save')&&!writer)fail(403,'forbidden');
    const fresh=action==='save'&&data.doc===undefined,doc=fresh?randomUUID():string(data.doc,64);
    const head=fresh?0:get('SELECT head FROM team_docs WHERE space=? AND id=?',space,doc)?.head;
    if(head===undefined)fail(404,'not_found');
    if(action!=='read'&&data.base!==head)fail(409,'conflict');
    // A restore carries its original attribution as well as the person
    // restoring it. Both are disqualified from reviewing that revision.
    const version=rev=>get(`SELECT v.rev,v.body,v.title,v.stamp,v.restored,v.author,v.original,u.handle,
      r.decision,r.comment,r.line,r.reviewed,a.handle AS reviewer FROM team_versions v
      LEFT JOIN users u ON u.id=v.author LEFT JOIN team_reviews r ON r.doc=v.doc AND r.rev=v.rev
      LEFT JOIN users a ON a.id=r.reviewer WHERE v.doc=? AND v.rev=?`,doc,rev);
    const eligible=v=>reviewer&&!v.decision&&v.rev===head&&actor!==v.author&&actor!==v.original;
    if(action==='read'){
      const v=version(data.rev===undefined?head:pos(data.rev));
      if(!v)fail(404,'not_found');
      const {author,original,...visible}=v;
      const history=page(all(`SELECT v.rev,v.title,v.stamp,v.restored,u.handle,r.decision FROM team_versions v
        LEFT JOIN users u ON u.id=v.author LEFT JOIN team_reviews r ON r.doc=v.doc AND r.rev=v.rev
        WHERE v.doc=? ORDER BY v.rev DESC LIMIT ? OFFSET ?`,doc,pageSize+1,offset()));
      return {head,role,version:visible,history,canReview:eligible(v),canEdit:writer};
    }
    if(action==='exportApproval'){
      // Never accept title, content, decision or attribution from a client.
      // The head check above and this read share a membership snapshot.
      const v=version(head);
      if(v.decision!=='approved'||!v.reviewer)fail(409,'approval_required');
      const original=v.restored&&v.original?get('SELECT handle FROM users WHERE id=?',v.original)?.handle:null;
      const contentSha256=createHash('sha256').update(JSON.stringify([v.title,v.body])).digest('hex');
      return {workspace:s.name,revision:head,title:v.title,body:v.body,contentSha256,
        author:v.handle,saved:v.stamp,restoredFrom:v.restored,originalAuthor:original,
        review:{decision:v.decision,reviewer:v.reviewer,reviewed:v.reviewed,comment:v.comment,line:v.line}};
    }
    const reserve=(...strings)=>{
      const bytes=strings.reduce((n,str)=>n+Buffer.byteLength(str),128);
      if(usage(s.owner)+bytes>policy(s.owner).teamStorageKB*1024)fail(409,'storage_limit');
      return bytes;
    };
    const previous=head&&version(head);
    if(action==='review'){
      if(previous.decision)fail(409,'conflict');
      if(!eligible(previous))fail(403,'self_review');
      const decision=data.decision;
      if(!['approved','changes'].includes(decision))fail();
      const comment=string(data.comment??'',1500,decision==='approved').trim();
      const line=data.line==null?null:pos(data.line);
      if(line>previous.body.split('\n').length)fail();
      run('INSERT INTO team_reviews VALUES(?,?,?,?,?,?,?,?)',doc,head,actor,decision,comment,line,now,reserve(comment));
      return {doc,head};
    }
    let title,body,original=actor,restored=null;
    if(action==='restore'){
      restored=pos(data.rev);
      if(restored>=head)fail();
      ({title,body,original}=version(restored));
    }else{
      title=string(data.title,160).trim();
      body=string(data.body,64000).replace(/\r\n?/g,'\n');
    }
    if(previous.title===title&&previous.body===body)fail(409,'unchanged');
    const bytes=reserve(title,body);
    if(fresh)run('INSERT INTO team_docs VALUES(?,?,?,?)',doc,space,1,now);
    else if(run('UPDATE team_docs SET head=head+1,updated=? WHERE id=? AND head=?',now,doc,head).changes!==1)
      fail(409,'conflict');
    run('INSERT INTO team_versions VALUES(?,?,?,?,?,?,?,?,?)',doc,head+1,title,body,actor,original,restored,now,bytes);
    return {doc,head:head+1};
  }
  return {action(user,data){
    if(!user?.id)fail(401,'login');
    if(!data||typeof data.action!=='string')fail();
    // Membership, limits, head and decision must be checked in one snapshot.
    const readOnly=['read','workspace','list','exportApproval'].includes(data.action);
    db.exec(readOnly?'BEGIN':'BEGIN IMMEDIATE');
    try{
      const result=execute(user,data);
      db.exec('COMMIT');
      return result;
    }catch(e){db.exec('ROLLBACK');throw e}
  }};
}
