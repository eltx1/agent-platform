import { randomUUID } from 'node:crypto';

const reject = (status, code) => { throw Object.assign(new Error(code), {status,code}); };
const count = value => {
  if (!Number.isSafeInteger(value) || value < 0 || value > 1000000) reject(400,'invalid');
  return value;
};
const text = (value,max) => {
  if(typeof value!=='string'||!value.trim()||value.length>max) reject(400,'invalid');
  return value.trim();
};
const surfaces = ['web','pwa','android','ios'];
export function platform(db,defaultChat,adOrigin=null){
  db.exec(`
    CREATE TABLE IF NOT EXISTS plans(code TEXT PRIMARY KEY, chat INTEGER NOT NULL, agent INTEGER NOT NULL, adfree INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS pricing(plan TEXT PRIMARY KEY REFERENCES plans(code), monthly_cents INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS memberships(user TEXT PRIMARY KEY REFERENCES users(id), plan TEXT NOT NULL REFERENCES plans(code), until INTEGER, chat INTEGER, agent INTEGER);
    CREATE TABLE IF NOT EXISTS quota_overrides(user TEXT PRIMARY KEY REFERENCES users(id),chat INTEGER,agent INTEGER);
    CREATE TABLE IF NOT EXISTS requests(user TEXT PRIMARY KEY REFERENCES users(id), plan TEXT NOT NULL REFERENCES plans(code), created INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS usage_agent(user TEXT NOT NULL REFERENCES users(id), request TEXT NOT NULL, work TEXT NOT NULL, month TEXT NOT NULL, PRIMARY KEY(user,request));
    CREATE INDEX IF NOT EXISTS usage_month ON usage_agent(user,month);
    CREATE TABLE IF NOT EXISTS follows(user TEXT NOT NULL REFERENCES users(id), target TEXT NOT NULL REFERENCES users(id), PRIMARY KEY(user,target));
    CREATE TABLE IF NOT EXISTS likes(user TEXT NOT NULL REFERENCES users(id), post TEXT NOT NULL REFERENCES posts(id), PRIMARY KEY(user,post));
    CREATE TABLE IF NOT EXISTS replies(id TEXT PRIMARY KEY,user TEXT NOT NULL REFERENCES users(id),post TEXT NOT NULL REFERENCES posts(id),body TEXT NOT NULL,created INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS reports(user TEXT NOT NULL REFERENCES users(id), post TEXT NOT NULL REFERENCES posts(id), PRIMARY KEY(user,post));
    CREATE TABLE IF NOT EXISTS hidden_posts(post TEXT PRIMARY KEY REFERENCES posts(id));
    CREATE TABLE IF NOT EXISTS placements(surface TEXT PRIMARY KEY, title TEXT NOT NULL, url TEXT NOT NULL, enabled INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS network_slots(surface TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS ad_events(day TEXT NOT NULL,surface TEXT NOT NULL,kind TEXT NOT NULL,total INTEGER NOT NULL,PRIMARY KEY(day,surface,kind));
    CREATE TABLE IF NOT EXISTS bookmarks(user TEXT NOT NULL REFERENCES users(id),post TEXT NOT NULL REFERENCES posts(id),PRIMARY KEY(user,post));
    CREATE TABLE IF NOT EXISTS profiles(user TEXT PRIMARY KEY REFERENCES users(id),name TEXT NOT NULL,bio TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS social_activity(id INTEGER PRIMARY KEY,actor TEXT NOT NULL REFERENCES users(id),recipient TEXT NOT NULL REFERENCES users(id),kind TEXT NOT NULL,post TEXT REFERENCES posts(id),created INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS social_recipient ON social_activity(recipient,id DESC);
    CREATE TABLE IF NOT EXISTS blocks(user TEXT NOT NULL REFERENCES users(id),target TEXT NOT NULL REFERENCES users(id),PRIMARY KEY(user,target));
    CREATE TABLE IF NOT EXISTS reposts(user TEXT NOT NULL REFERENCES users(id),post TEXT NOT NULL REFERENCES posts(id),created INTEGER NOT NULL,PRIMARY KEY(user,post));
    CREATE TABLE IF NOT EXISTS thread_parts(
      post TEXT PRIMARY KEY REFERENCES posts(id),root TEXT NOT NULL REFERENCES posts(id),
      position INTEGER NOT NULL CHECK(position BETWEEN 1 AND 12),UNIQUE(root,position));
    CREATE TABLE IF NOT EXISTS quoted_posts(post TEXT PRIMARY KEY REFERENCES posts(id),source TEXT NOT NULL REFERENCES posts(id));
    CREATE VIEW IF NOT EXISTS public_social_posts AS
      SELECT p.* FROM posts p WHERE NOT EXISTS (SELECT 1 FROM hidden_posts WHERE post=p.id)
      AND NOT EXISTS (SELECT 1 FROM thread_parts part JOIN hidden_posts h ON h.post=part.root WHERE part.post=p.id);
    CREATE VIEW IF NOT EXISTS social_exclusions AS
      SELECT user viewer,target excluded FROM blocks UNION ALL SELECT target viewer,user excluded FROM blocks;
    CREATE INDEX IF NOT EXISTS likes_by_post ON likes(post);
    CREATE INDEX IF NOT EXISTS replies_by_post ON replies(post,created);
    CREATE INDEX IF NOT EXISTS reposts_by_post ON reposts(post);
    CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY, actor TEXT NOT NULL, action TEXT NOT NULL,target TEXT NOT NULL,created INTEGER NOT NULL);
  `);
  const seed=db.prepare('INSERT OR IGNORE INTO plans VALUES(?,?,?,?)');
  seed.run('Starter',Number.isSafeInteger(defaultChat)&&defaultChat>0?defaultChat:5,10,0);
  seed.run('Plus',50,100,1);
  seed.run('Studio',200,500,1);
  const all=(q,...p)=>db.prepare(q).all(...p);
  const one=(q,...p)=>db.prepare(q).get(...p);
  const run=(q,...p)=>db.prepare(q).run(...p);
  const transaction=fn=>{db.exec('BEGIN IMMEDIATE');try{const r=fn();db.exec('COMMIT');return r;}catch(e){db.exec('ROLLBACK');throw e;}};
  // Immutable account ID, assigned by the operator after verifying the account.
  const admin=u=>Boolean(u && process.env.PLATFORM_ADMIN_ID && u.id===process.env.PLATFORM_ADMIN_ID);
  const plan=code=>one('SELECT * FROM plans WHERE code=?',text(code,32))||reject(400,'invalid');
  const account=handle=>one('SELECT id,handle FROM users WHERE handle=?',text(handle,32).toLowerCase())||reject(404,'not_found');
  function entitlement(user){
    const m=one('SELECT * FROM memberships WHERE user=?',user);
    const active=m && (m.until===null||m.until>Date.now());
    const paid=one("SELECT plan,until FROM billing_sources WHERE user=? AND until>? ORDER BY CASE plan WHEN 'Studio' THEN 1 ELSE 0 END DESC,until DESC LIMIT 1",user,Date.now());
    const p=plan(active?m.plan:paid?.plan||'Starter');
    const overrides=one('SELECT chat,agent FROM quota_overrides WHERE user=?',user);
    const custom=overrides||(active?m:{});
    const day=new Date().toISOString().slice(0,10);
    return {...p,chatOverride:custom.chat??null,agentOverride:custom.agent??null,chat:custom.chat??p.chat,agent:custom.agent??p.agent,assigned:Boolean(active),until:active?m.until:(paid?.until??null),
      chatUsed:one("SELECT count(*) n FROM inference_uses WHERE user=? AND period=? AND state<>'rejected'",user,day).n,
      agentUsed:one('SELECT count(*) n FROM usage_agent WHERE user=? AND month=?',user,day.slice(0,7)).n,
      blocked:all('SELECT handle FROM blocks JOIN users ON users.id=blocks.target WHERE blocks.user=? ORDER BY handle',user).map(row=>row.handle),requested:one('SELECT plan FROM requests WHERE user=?',user)?.plan||null};
  }
  function compareWork(user,key,title,result){
    text(key,64);
    return transaction(()=>{
      const old=one('SELECT work.id,title,result FROM usage_agent JOIN work ON work.id=usage_agent.work WHERE usage_agent.user=? AND request=?',user,key);
      if(old){if(old.title!==title||old.result!==result)reject(409,'invalid');return old.id;}
      const e=entitlement(user);
      if(e.agentUsed>=e.agent)reject(429,'monthly_cap');
      const id=randomUUID();
      run('INSERT INTO work VALUES(?,?,?,?,?,?)',id,user,'compare',title,result,Date.now());
      run('INSERT INTO usage_agent VALUES(?,?,?,?)',user,key,id,new Date().toISOString().slice(0,7));
      return id;
    });
  }
  const visiblePost=(id,viewer)=>one(`SELECT p.id,p.user FROM public_social_posts p WHERE p.id=?
    AND NOT EXISTS(SELECT 1 FROM social_exclusions WHERE viewer=? AND excluded=p.user)`,id,viewer||'');
  const visibleMember=(viewer,target)=>!one('SELECT 1 FROM social_exclusions WHERE viewer=? AND excluded=?',viewer||'',target);
  const cards=`SELECT p.id,u.handle,p.body,p.created,actor.handle AS publisher,t.shared,
      (SELECT count(*) FROM likes l WHERE post=p.id AND user NOT IN (SELECT excluded FROM excluded)) likes,
      EXISTS(SELECT 1 FROM likes WHERE user=$me AND post=p.id) liked,
      EXISTS(SELECT 1 FROM bookmarks WHERE user=$me AND post=p.id) bookmarked,
      EXISTS(SELECT 1 FROM reposts WHERE user=$me AND post=p.id) reposted,
      EXISTS(SELECT 1 FROM follows WHERE user=$me AND target=p.user) following,
      (SELECT count(*) FROM replies WHERE post=p.id AND user NOT IN (SELECT excluded FROM excluded)) replies
      FROM timeline t JOIN public_social_posts p ON p.id=t.post JOIN users u ON u.id=p.user JOIN users actor ON actor.id=t.actor`;
  const exclusions='excluded AS (SELECT excluded FROM social_exclusions WHERE viewer=$me)';
  function feed(user,query){
    const me=user?.id||'';
    const community=query.get('community');
    const scope=community?"AND EXISTS(SELECT 1 FROM community_posts cp WHERE cp.post=p.id AND cp.community=$community)":'';
    const scopeParams=community?{community:text(community,64)}:{};
    if(query.get('feed')==='discover'){
      // Rank at most the most recent 300 public originals. Exclude the viewer's own
      // posts and participation by blocked accounts before computing any signal.
      return all(`WITH ${exclusions}, timeline AS (
        SELECT p.id post,p.user actor,0 shared FROM public_social_posts p
        WHERE p.user<>$me AND p.user NOT IN (SELECT excluded FROM excluded) ${scope}
        AND NOT EXISTS(SELECT 1 FROM thread_parts WHERE post=p.id AND position>1)
        ORDER BY p.created DESC,p.id LIMIT 300),
        candidates AS (${cards})
        SELECT * FROM candidates ORDER BY
          (max(0,7-max(0,($now-created)/86400000))+3*following+min(likes,6)+2*min(replies,4)) DESC,
          created DESC,id LIMIT 50`,{me,now:Date.now(),...scopeParams});
    }
    return all(`WITH ${exclusions}, timeline AS (
      SELECT id post,user actor,created,0 shared FROM posts UNION ALL
      SELECT post,user actor,created,1 shared FROM reposts)
      ${cards}
      WHERE p.user NOT IN(SELECT excluded FROM excluded) AND t.actor NOT IN(SELECT excluded FROM excluded)
      ${scope} ${community ? 'AND t.shared=0' : ''}
      AND ($author='' OR actor.handle=$author) AND ($following=0 OR t.actor IN(SELECT target FROM follows WHERE user=$me))
      AND ($saved=0 OR (t.shared=0 AND p.id IN(SELECT post FROM bookmarks WHERE user=$me)))
      AND ($search='' OR instr(lower(p.body),lower($search))>0 OR instr(u.handle,lower($search))>0)
      AND (t.shared=1 OR $saved=1 OR $search<>'' OR NOT EXISTS(SELECT 1 FROM thread_parts WHERE post=p.id AND position>1))
      ORDER BY t.created DESC,p.id LIMIT 50`,{me,...scopeParams,author:query.get('author')||'',following:Number(query.get('feed')==='following'),saved:Number(query.get('feed')==='saved'),search:(query.get('search')||'').slice(0,120)});
  }
  function thread(user,id){
    const me=user?.id||'';
    if(!visiblePost(id,me))reject(404,'not_found');
    return all(`WITH ${exclusions}, timeline AS (
      SELECT p.id post,p.user actor,0 shared,part.position FROM thread_parts part JOIN public_social_posts p ON p.id=part.post
      WHERE part.root=(SELECT root FROM thread_parts WHERE post=$id) AND p.user NOT IN(SELECT excluded FROM excluded)
      UNION ALL SELECT id,user,0,1 FROM public_social_posts WHERE id=$id AND NOT EXISTS(SELECT 1 FROM thread_parts WHERE post=$id))
      ${cards} ORDER BY t.position`,{me,id});
  }
  function get(path,user,q){
    if(path==='/api/posts')return feed(user,q);
    if(path==='/api/thread')return thread(user,text(q.get('post'),64));
    if(path==='/api/profile'){
      const member=account(q.get('handle'));
      if(!visibleMember(user?.id,member.id))reject(404,'not_found');
      return {handle:member.handle,...one('SELECT name,bio FROM profiles WHERE user=?',member.id),
        followers:one('SELECT count(*) n FROM follows WHERE target=?',member.id).n,
        following:one('SELECT count(*) n FROM follows WHERE user=?',member.id).n,
        followed:Boolean(user&&one('SELECT 1 FROM follows WHERE user=? AND target=?',user.id,member.id))};
    }
    if(path==='/api/notifications'){
      if(!user)reject(401,'login');
      return all(`SELECT a.kind,a.created,u.handle,p.body FROM social_activity a JOIN users u ON u.id=a.actor LEFT JOIN posts p ON p.id=a.post
        WHERE a.recipient=? AND a.actor NOT IN(SELECT excluded FROM social_exclusions WHERE viewer=?)
        AND (a.post IS NULL OR a.post IN(SELECT id FROM public_social_posts WHERE user NOT IN(SELECT excluded FROM social_exclusions WHERE viewer=?))) ORDER BY a.id DESC LIMIT 50`,user.id,user.id,user.id);
    }
    if(path==='/api/plans')return all('SELECT p.*,r.monthly_cents FROM plans p LEFT JOIN pricing r ON r.plan=p.code ORDER BY p.rowid');
    if(path==='/api/replies'){
      const me=user?.id||'',post=text(q.get('post'),64);
      if(!visiblePost(post,me))reject(404,'not_found');
      return all('SELECT u.handle,r.body FROM replies r JOIN users u ON u.id=r.user WHERE post=? AND r.user NOT IN(SELECT excluded FROM social_exclusions WHERE viewer=?) ORDER BY r.created DESC LIMIT 50',post,me);
    }
    if(path==='/api/placement'){
      if(user&&entitlement(user.id).adfree)return {ad:null};
      return {ad:one('SELECT title,url,EXISTS(SELECT 1 FROM network_slots n WHERE n.surface=placements.surface) network FROM placements WHERE enabled=1 AND surface=?',q.get('surface'))||null};
    }
    if(path==='/api/admin'){
      if(!admin(user))reject(403,'forbidden');
      const handle=q.get('handle');
      return {plans:get('/api/plans'),accounts:all('SELECT handle FROM users WHERE handle LIKE ? ORDER BY handle LIMIT 40',(handle||'')+'%').map(u=>({...u,...entitlement(account(u.handle).id)})),
        requests:all('SELECT handle,plan FROM requests JOIN users ON users.id=requests.user ORDER BY created LIMIT 100'),
        networkReady:Boolean(adOrigin),placements:all('SELECT *,EXISTS(SELECT 1 FROM network_slots n WHERE n.surface=placements.surface) network FROM placements'),adStats:all("SELECT surface,kind,sum(total) total FROM ad_events WHERE day>=date('now','-29 days') GROUP BY surface,kind"),reports:all('SELECT p.id,p.body,count(*) n FROM reports r JOIN posts p ON p.id=r.post GROUP BY p.id LIMIT 50'),
        audit:all('SELECT action,target,created FROM audit ORDER BY id DESC LIMIT 10')};
    }
  }
  function write(path,u,d){
    if(path.startsWith('/api/admin/')){
      if(!admin(u))reject(403,'forbidden');
      return transaction(()=>{
        let target;
        if(path==='/api/admin/plan'){
          target=plan(d.plan).code;
          if(d.monthly_cents===null)run('DELETE FROM pricing WHERE plan=?',target);
          else if(d.monthly_cents!==undefined)run('INSERT OR REPLACE INTO pricing VALUES(?,?)',target,count(d.monthly_cents));
          run('UPDATE plans SET chat=?,agent=?,adfree=? WHERE code=?',count(d.chat),count(d.agent),Number(d.adfree===true),target);
        }else if(path==='/api/admin/quota'){
          const member=account(d.handle);target=member.handle;
          run('INSERT OR REPLACE INTO quota_overrides VALUES(?,?,?)',member.id,d.chat==null?null:count(d.chat),d.agent==null?null:count(d.agent));
        }else if(path==='/api/admin/release'){
          const member=account(d.handle);target=member.handle;
          run('DELETE FROM memberships WHERE user=?',member.id);
        }else if(path==='/api/admin/member'){
          const member=account(d.handle); target=member.handle;
          const days=count(d.days);
          if(!days||days>3660)reject(400,'invalid');
          run('INSERT OR REPLACE INTO memberships VALUES(?,?,?,?,?)',member.id,plan(d.plan).code,Date.now()+days*86400000,d.chat==null?null:count(d.chat),d.agent==null?null:count(d.agent));
          run('INSERT OR REPLACE INTO quota_overrides VALUES(?,?,?)',member.id,d.chat==null?null:count(d.chat),d.agent==null?null:count(d.agent));
          run('DELETE FROM requests WHERE user=?',member.id);
        }else if(path==='/api/admin/placement'){
          target=d.surface;if(!surfaces.includes(target))reject(400,'invalid');
          run('DELETE FROM network_slots WHERE surface=?',target);
          if(d.network===true){
            let frame;try{frame=new URL(d.url);}catch{reject(400,'invalid');}
            if(!adOrigin||frame.origin!==adOrigin)reject(400,'invalid');
            run('INSERT INTO network_slots VALUES(?)',target);
          }
          if(!d.enabled && !d.title && !d.url)run('DELETE FROM placements WHERE surface=?',target);
          else {
            let url;try{url=new URL(text(d.url,1500));}catch{reject(400,'invalid');}
            if(url.protocol!=='https:'||url.username||url.password)reject(400,'invalid');
            run('INSERT OR REPLACE INTO placements VALUES(?,?,?,?)',target,text(d.title,120),url.href,Number(d.enabled===true));
          }
        }else if(path==='/api/admin/moderate'){
          target=text(d.post,64);
          if(!one('SELECT 1 FROM reports WHERE post=?',target))reject(404,'not_found');
          if(d.hide===true)run('INSERT OR IGNORE INTO hidden_posts VALUES(?)',target);
          run('DELETE FROM reports WHERE post=?',target);
        }else reject(404,'not_found');
        run('INSERT INTO audit(actor,action,target,created) VALUES(?,?,?,?)',u.id,path.split('/').pop(),target,Date.now());
        return {ok:true};
      });
    }
    function activity(kind,to,post=null){
      if(to!==u.id)run('INSERT INTO social_activity(actor,recipient,kind,post,created) VALUES(?,?,?,?,?)',u.id,to,kind,post,Date.now());
    }
    if(path==='/api/profile'){
      if(typeof d.bio!=='string'||d.bio.length>240)reject(400,'invalid');
      run('INSERT OR REPLACE INTO profiles VALUES(?,?,?)',u.id,text(d.name,64),d.bio.trim());
    }else if(path==='/api/subscription/cancel'){run('DELETE FROM requests WHERE user=?',u.id);
    }else if(path==='/api/subscription'){
      const p=plan(d.plan);
      if(p.code===entitlement(u.id).code)reject(409,'invalid');
      run('INSERT OR REPLACE INTO requests VALUES(?,?,?)',u.id,p.code,Date.now());
    }else if(path==='/api/block'){
      const target=account(d.handle).id;if(target===u.id)reject(400,'invalid');
      if(d.on===true)run('INSERT OR IGNORE INTO blocks VALUES(?,?)',u.id,target);
      else run('DELETE FROM blocks WHERE user=? AND target=?',u.id,target);
    }else if(path==='/api/follow'){
      const target=account(d.handle).id;if(target===u.id)reject(400,'invalid');
      if(!visibleMember(u.id,target))reject(404,'not_found');
      if(d.on===true){if(run('INSERT OR IGNORE INTO follows VALUES(?,?)',u.id,target).changes)activity('follow',target);}
      else run('DELETE FROM follows WHERE user=? AND target=?',u.id,target);
    }else if(['/api/like','/api/reply','/api/report','/api/repost','/api/bookmark'].includes(path)){
      const id=text(d.post,64);
      const original=visiblePost(id,u.id);
      if(!original)reject(404,'not_found');
      if(path==='/api/bookmark'){
        if(d.on===true)run('INSERT OR IGNORE INTO bookmarks VALUES(?,?)',u.id,id);
        else run('DELETE FROM bookmarks WHERE user=? AND post=?',u.id,id);
      }
      if(path==='/api/repost'&&d.on===true)run('INSERT OR IGNORE INTO reposts VALUES(?,?,?)',u.id,id,Date.now());
      if(path==='/api/repost'&&d.on!==true)run('DELETE FROM reposts WHERE user=? AND post=?',u.id,id);
      if(path==='/api/reply'){run('INSERT INTO replies VALUES(?,?,?,?,?)',randomUUID(),u.id,id,text(d.body,500),Date.now());activity('reply',original.user,id);}
      if(path==='/api/report')run('INSERT OR IGNORE INTO reports VALUES(?,?)',u.id,id);
      if(path==='/api/like' && d.on===true && run('INSERT OR IGNORE INTO likes VALUES(?,?)',u.id,id).changes)activity('like',original.user,id);
      if(path==='/api/like' && d.on!==true)run('DELETE FROM likes WHERE user=? AND post=?',u.id,id);
    }else return;
    return {ok:true};
  }
  function adEvent(user,d){
    if(!surfaces.includes(d.surface)||!['view','click'].includes(d.kind))reject(400,'invalid');
    if((!user||!entitlement(user.id).adfree)&&one('SELECT 1 FROM placements WHERE enabled=1 AND surface=?',d.surface)){
      run("INSERT INTO ad_events VALUES(date('now'),?,?,1) ON CONFLICT(day,surface,kind) DO UPDATE SET total=total+1",d.surface,d.kind);
    }
    return {ok:true};
  }
  return {adEvent,admin,entitlement,compareWork,get,write};
}
