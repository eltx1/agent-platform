import {randomUUID} from 'node:crypto';

function fail(status,code){throw Object.assign(new Error(code),{status,code});}
function field(value,limit,required=true){
  if(typeof value!=='string'||value.length>limit||(required&&!value.trim()))fail(400,'invalid');
  return value.trim();
}

export function communities(db){
  db.exec(`
    CREATE TABLE IF NOT EXISTS communities(
      id TEXT PRIMARY KEY,name TEXT NOT NULL COLLATE NOCASE UNIQUE,description TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS community_members(
      community TEXT NOT NULL REFERENCES communities(id),user TEXT NOT NULL REFERENCES users(id),
      role TEXT NOT NULL CHECK(role IN ('owner','moderator','member')),PRIMARY KEY(community,user));
    CREATE UNIQUE INDEX IF NOT EXISTS community_owner ON community_members(community) WHERE role='owner';
    CREATE INDEX IF NOT EXISTS community_members_by_user ON community_members(user,community);
    CREATE TABLE IF NOT EXISTS community_posts(
      post TEXT PRIMARY KEY REFERENCES posts(id),community TEXT NOT NULL REFERENCES communities(id));
    CREATE INDEX IF NOT EXISTS community_feed ON community_posts(community,post);
  `);
  const summary=`SELECT c.id,c.name,c.description,
    (SELECT count(*) FROM community_members WHERE community=c.id) members,
    (SELECT role FROM community_members WHERE community=c.id AND user=$viewer) role FROM communities c`;
  function detail(id,viewer){
    return db.prepare(summary+' WHERE c.id=$id').get({id:field(id,64),viewer})||fail(404,'not_found');
  }
  function get(path,user,q){
    const viewer=user?.id||'';
    if(path==='/api/community')return detail(q.get('id'),viewer);
    if(path!=='/api/communities')return;
    const search=field(q.get('search')||'',80,false),after=field(q.get('after')||'',80,false);
    const rows=db.prepare(summary+` WHERE c.name>$after AND instr(lower(c.name),lower($search))>0
      ORDER BY c.name LIMIT 31`).all({viewer,search,after});
    const items=rows.slice(0,30);
    return {items,next:rows.length>30?items.at(-1).name:null};
  }
  function attach(user,post,id){
    const group=detail(id,user.id);
    if(!group.role)fail(403,'forbidden');
    db.prepare('INSERT INTO community_posts(post,community) VALUES(?,?)').run(post,id);
  }
  function write(path,user,d){
    if(!['create','join','leave','role','transfer','remove-post'].some(action=>path==='/api/community/'+action))return;
    if(!user)fail(401,'login');
    db.exec('BEGIN IMMEDIATE');
    try{
      const result=change(path,user,d);
      db.exec('COMMIT');
      return result;
    }catch(error){db.exec('ROLLBACK');throw error;}
  }
  function change(path,user,d){
    if(path==='/api/community/create'){
      const name=field(d.name,80),description=field(d.description??'',300,false);
      if(db.prepare('SELECT 1 FROM communities WHERE name=?').get(name))fail(409,'community_name_used');
      const id=randomUUID();
      db.prepare('INSERT INTO communities VALUES(?,?,?)').run(id,name,description);
      db.prepare("INSERT INTO community_members VALUES(?,?,'owner')").run(id,user.id);
      return {id};
    }
    const {id,role}=detail(d.community,user.id);
    if(path==='/api/community/join'){
      db.prepare("INSERT OR IGNORE INTO community_members VALUES(?,?,'member')").run(id,user.id);
    }else if(path==='/api/community/leave'){
      if(role==='owner')fail(409,'transfer_owner');
      db.prepare('DELETE FROM community_members WHERE community=? AND user=?').run(id,user.id);
    }else if(path==='/api/community/remove-post'){
      if(!['owner','moderator'].includes(role))fail(403,'forbidden');
      const post=field(d.post,64);
      if(!db.prepare('SELECT 1 FROM community_posts WHERE community=? AND post=?').get(id,post))fail(404,'not_found');
      db.prepare(`DELETE FROM community_posts WHERE community=?
        AND (post=? OR post IN(SELECT post FROM thread_parts WHERE root=?))`).run(id,post,post);
    }else{
      if(role!=='owner')fail(403,'forbidden');
      const handle=field(d.handle,33).replace(/^@/,'').toLowerCase();
      const target=db.prepare(`SELECT m.user,m.role FROM community_members m JOIN users u ON u.id=m.user
        WHERE m.community=? AND u.handle=?`).get(id,handle);
      if(!target)fail(404,'community_member_missing');
      if(target.role==='owner')fail(409,'transfer_owner');
      const setRole=db.prepare('UPDATE community_members SET role=? WHERE community=? AND user=?');
      if(path==='/api/community/transfer'){
        setRole.run('moderator',id,user.id);
        setRole.run('owner',id,target.user);
      }else{
        if(!['member','moderator'].includes(d.role))fail(400,'invalid');
        setRole.run(d.role,id,target.user);
      }
    }
    return {ok:true};
  }
  return {get,write,attach};
}
