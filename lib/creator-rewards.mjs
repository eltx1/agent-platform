import {createHash,createHmac,randomBytes,timingSafeEqual} from 'node:crypto';

const maxPool=100_000_000;
const maxPerAudience=20;
const calendar=now=>new Date(now).toISOString().slice(0,7);
function fail(status,code='invalid'){throw Object.assign(new Error(code),{status,code});}
function integer(value,min,max){
  if(!Number.isSafeInteger(value)||value<min||value>max)fail(400);
  return value;
}
function month(value){
  if(typeof value!=='string'||!/^\d{4}-(0[1-9]|1[0-2])$/.test(value))fail(400);
  return value;
}
function allocate(rows,fund){
  const total=rows.reduce((sum,row)=>sum+row.views,0);
  if(!total)return [];
  const result=rows.map(row=>{
    const numerator=BigInt(fund)*BigInt(row.views);
    return {...row,amountMinor:Number(numerator/BigInt(total)),remainder:numerator%BigInt(total)};
  }).sort((a,b)=>a.remainder===b.remainder?(a.creator<b.creator?-1:1):(a.remainder>b.remainder?-1:1));
  const leftover=fund-result.reduce((sum,r)=>sum+r.amountMinor,0);
  return result.map(({remainder,...row},i)=>({...row,amountMinor:row.amountMinor+Number(i<leftover)}));
}

export function creatorRewards(db,{wallet,isAdmin,now=Date.now}){
  const secret=randomBytes(32);
  db.exec(`CREATE TABLE IF NOT EXISTS creator_rules(id INTEGER PRIMARY KEY CHECK(id=1),enabled INTEGER NOT NULL,min_posts INTEGER NOT NULL,min_followers INTEGER NOT NULL);
    INSERT OR IGNORE INTO creator_rules VALUES(1,0,1,0);
    CREATE TABLE IF NOT EXISTS creator_enrollment(user TEXT PRIMARY KEY REFERENCES users(id),status TEXT NOT NULL CHECK(status IN ('pending','approved','suspended')),updated INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS creator_period(period TEXT PRIMARY KEY,budget INTEGER NOT NULL CHECK(budget>0),funded_by TEXT NOT NULL REFERENCES users(id),closed INTEGER,closed_by TEXT REFERENCES users(id));
    CREATE TABLE IF NOT EXISTS creator_views(period TEXT NOT NULL REFERENCES creator_period(period),viewer TEXT NOT NULL REFERENCES users(id),post TEXT NOT NULL REFERENCES posts(id),creator TEXT NOT NULL REFERENCES users(id),PRIMARY KEY(period,viewer,post));
    CREATE INDEX IF NOT EXISTS creator_audience ON creator_views(period,creator,viewer);
    CREATE TABLE IF NOT EXISTS creator_awards(period TEXT NOT NULL REFERENCES creator_period(period),creator TEXT NOT NULL REFERENCES users(id),views INTEGER NOT NULL,amount INTEGER NOT NULL,PRIMARY KEY(period,creator));
    CREATE TABLE IF NOT EXISTS creator_award_posts(period TEXT NOT NULL,creator TEXT NOT NULL,post TEXT NOT NULL REFERENCES posts(id),views INTEGER NOT NULL,PRIMARY KEY(period,creator,post),FOREIGN KEY(period,creator) REFERENCES creator_awards(period,creator));`);
  const one=(sql,...args)=>db.prepare(sql).get(...args);
  const all=(sql,...args)=>db.prepare(sql).all(...args);
  const run=(sql,...args)=>db.prepare(sql).run(...args);
  const rules=()=>one('SELECT enabled,min_posts minPosts,min_followers minFollowers FROM creator_rules');
  const eligibleFrom=`FROM creator_views v JOIN public_social_posts p ON p.id=v.post AND p.user=v.creator
    JOIN creator_enrollment e ON e.user=v.creator AND e.status='approved'
    WHERE v.period=? AND NOT EXISTS(SELECT 1 FROM social_exclusions WHERE viewer=v.viewer AND excluded=v.creator)`;
  function progress(user){
    return one(`SELECT (SELECT count(*) FROM public_social_posts WHERE user=?) posts,
      (SELECT count(*) FROM follows f WHERE f.target=? AND NOT EXISTS(SELECT 1 FROM social_exclusions WHERE viewer=f.target AND excluded=f.user)) followers`,user,user);
  }
  function qualified(user,r){
    const counts=progress(user);
    return counts.posts>=r.minPosts&&counts.followers>=r.minFollowers;
  }
  const paid=(viewer,ts)=>one("SELECT 1 FROM billing_sources WHERE user=? AND provider IN ('web','apple','google') AND plan IN ('Plus','Studio','Business') AND until>? LIMIT 1",viewer,ts);
  function sign(user,post,ts){
    return createHmac('sha256',secret).update(JSON.stringify([user,post,ts])).digest('hex');
  }
  function decorateFeed(rows,user){
    if(!user||!rows.length||!rules().enabled)return rows;
    const ts=now(),period=calendar(ts);
    if(!one('SELECT 1 FROM creator_period WHERE period=? AND closed IS NULL',period)||!paid(user.id,ts))return rows;
    const eligible=new Set(all(`SELECT p.id FROM json_each(?) ids JOIN public_social_posts p ON p.id=ids.value
      JOIN creator_enrollment e ON e.user=p.user AND e.status='approved'
      WHERE p.user<>? AND NOT EXISTS(SELECT 1 FROM social_exclusions WHERE viewer=? AND excluded=p.user)`,
      JSON.stringify(rows.map(row=>row.id)),user.id,user.id).map(row=>row.id));
    for(const row of rows)if(eligible.has(row.id))row.rewardToken=ts+'.'+sign(user.id,row.id,ts);
    return rows;
  }
  function record(user,d){
    if(typeof d.token!=='string'||typeof d.post!=='string'||d.post.length>64||!/^\d{10,14}\.[a-f0-9]{64}$/.test(d.token))fail(400);
    const [issued,mac]=d.token.split('.'),issuedAt=Number(issued),ts=now(),period=calendar(ts);
    if(!timingSafeEqual(Buffer.from(mac,'hex'),Buffer.from(sign(user.id,d.post,issuedAt),'hex'))||
      ts-issuedAt<1000||ts-issuedAt>900000||period!==calendar(issuedAt)||!rules().enabled||!paid(user.id,ts))return;
    run(`INSERT OR IGNORE INTO creator_views(period,viewer,post,creator)
      SELECT $period,$viewer,p.id,p.user FROM public_social_posts p JOIN creator_enrollment e ON e.user=p.user AND e.status='approved'
      WHERE p.id=$post AND p.user<>$viewer
      AND EXISTS(SELECT 1 FROM creator_period WHERE period=$period AND closed IS NULL)
      AND NOT EXISTS(SELECT 1 FROM social_exclusions WHERE viewer=$viewer AND excluded=p.user)
      AND (SELECT count(*) FROM creator_views WHERE period=$period AND viewer=$viewer AND creator=p.user)<$cap`,
      {period,viewer:user.id,post:d.post,cap:maxPerAudience});
  }
  function preview(period){
    const pool=one('SELECT period,budget,closed FROM creator_period WHERE period=?',period);
    if(!pool)return null;
    const awards=pool.closed!==null
      ? all('SELECT a.creator,u.handle,a.views,a.amount amountMinor FROM creator_awards a JOIN users u ON u.id=a.creator WHERE period=? ORDER BY a.creator',period)
      : allocate(all(`SELECT v.creator,(SELECT handle FROM users WHERE id=v.creator) handle,count(*) views ${eligibleFrom} GROUP BY v.creator`,period),pool.budget);
    const views=awards.reduce((s,a)=>s+a.views,0);
    const digest=createHash('sha256').update(JSON.stringify([period,pool.budget,awards.map(a=>[a.creator,a.views,a.amountMinor])])).digest('hex');
    return {period,budget:pool.budget,closed:pool.closed,views,awards,digest};
  }
  function settle(user,d){
    const period=month(d.period);
    if(d.confirm!==true||period>=calendar(now()))fail(400);
    const current=preview(period);
    if(!current)fail(404,'not_found');
    if(current.closed!==null)return;
    if(d.digest!==current.digest)fail(409,'reward_preview_changed');
    if(wallet.poolBalance(period)!==current.budget)fail(409,'insufficient_pool');
    for(const row of current.awards){
      if(row.amountMinor>0)wallet.creditCreator({period,userId:row.creator,amountMinor:row.amountMinor,eventId:'reward:'+period+':'+row.creator});
      run('INSERT INTO creator_awards VALUES(?,?,?,?)',period,row.creator,row.views,row.amountMinor);
    }
    run(`INSERT INTO creator_award_posts SELECT v.period,v.creator,v.post,count(*) ${eligibleFrom} GROUP BY v.period,v.creator,v.post`,period);
    if(!current.views)wallet.releaseCreatorPool({period,amountMinor:current.budget,eventId:'reward-release:'+period});
    run('UPDATE creator_period SET closed=?,closed_by=? WHERE period=?',now(),user.id,period);
  }
  function get(path,user,q){
    if(!['/api/creator-rewards','/api/admin/creator-rewards'].includes(path))return;
    if(!user)fail(401,'login');
    const period=month(q?.get('period')||calendar(now()));
    if(path==='/api/admin/creator-rewards'){
      if(!isAdmin(user))fail(403,'forbidden');
      const prefix=(q?.get('handle')||'').trim().replace(/^@/,'').toLowerCase().slice(0,32);
      return {period,current:calendar(now()),rules:rules(),pool:preview(period),
        applications:all('SELECT u.handle,e.status FROM creator_enrollment e JOIN users u ON u.id=e.user WHERE substr(u.handle,1,length(?))=? ORDER BY (e.status=\'pending\') DESC,e.updated,e.user LIMIT 100',prefix,prefix)};
    }
    const status=one('SELECT status FROM creator_enrollment WHERE user=?',user.id)?.status||'none';
    const pool=one('SELECT budget,closed FROM creator_period WHERE period=?',period);
    const closed=pool?.closed!=null;
    const award=one('SELECT views,amount amountMinor FROM creator_awards WHERE period=? AND creator=?',period,user.id);
    const views=closed?(award?.views||0):one('SELECT count(*) n '+eligibleFrom+' AND v.creator=?',period,user.id).n;
    const totalViews=closed?one('SELECT coalesce(sum(views),0) n FROM creator_awards WHERE period=?',period).n
      : one('SELECT count(*) n '+eligibleFrom,period).n;
    const breakdown=closed
      ? all('SELECT a.post,substr(p.body,1,100) title,a.views FROM creator_award_posts a LEFT JOIN public_social_posts p ON p.id=a.post WHERE a.period=? AND a.creator=? ORDER BY a.views DESC,a.post LIMIT 50',period,user.id)
      : all(`SELECT v.post,substr(p.body,1,100) title,count(*) views ${eligibleFrom} AND v.creator=? GROUP BY v.post ORDER BY views DESC,v.post LIMIT 50`,period,user.id);
    return {period,status,rules:rules(),progress:progress(user.id),budget:pool?.budget||0,closed,
      views,totalViews,amountMinor:closed?(award?.amountMinor||0):null,perAudienceLimit:maxPerAudience,breakdown,
      history:all('SELECT period,views,amount amountMinor FROM creator_awards WHERE creator=? ORDER BY period DESC LIMIT 24',user.id)};
  }
  function change(path,user,d){
    if(path==='/api/creator-rewards/apply'){
      const r=rules();
      const existing=one('SELECT status FROM creator_enrollment WHERE user=?',user.id);
      if(existing?.status==='suspended')fail(403,'forbidden');
      if(existing)return;
      if(!r.enabled||!qualified(user.id,r))fail(409,'reward_ineligible');
      run("INSERT INTO creator_enrollment VALUES(?,'pending',?)",user.id,now());return;
    }
    if(!isAdmin(user))fail(403,'forbidden');
    if(path.endsWith('/rules')){
      if(typeof d.enabled!=='boolean')fail(400);
      run('UPDATE creator_rules SET enabled=?,min_posts=?,min_followers=?',Number(d.enabled),integer(d.minPosts,0,1_000_000),integer(d.minFollowers,0,1_000_000));
      run('INSERT INTO audit(actor,action,target,created) VALUES(?,?,?,?)',user.id,'creator-rules',JSON.stringify(rules()),now());
    }else if(path.endsWith('/review')){
      if(typeof d.handle!=='string'||!['approved','suspended'].includes(d.status))fail(400);
      const target=one('SELECT e.user FROM creator_enrollment e JOIN users u ON u.id=e.user WHERE u.handle=?',d.handle.trim().replace(/^@/,'').toLowerCase());
      if(!target)fail(404,'not_found');
      if(d.status==='approved'&&!qualified(target.user,rules()))fail(409,'reward_ineligible');
      run('UPDATE creator_enrollment SET status=?,updated=? WHERE user=?',d.status,now(),target.user);
      run('INSERT INTO audit(actor,action,target,created) VALUES(?,?,?,?)',user.id,'creator-review',target.user+' '+d.status,now());
    }else if(path.endsWith('/fund')){
      const period=month(d.period),amount=integer(d.amountMinor,1,maxPool);
      if(d.confirm!==true||period!==calendar(now()))fail(400);
      const existing=one('SELECT budget FROM creator_period WHERE period=?',period);
      if(existing){if(existing.budget!==amount)fail(409,'reward_funded');return;}
      wallet.fundCreatorPool({period,amountMinor:amount,eventId:'reward-fund:'+period});
      run('INSERT INTO creator_period(period,budget,funded_by) VALUES(?,?,?)',period,amount,user.id);
    }else settle(user,d);
  }
  function write(path,user,d){
    if(!['/api/creator-rewards/apply','/api/creator-rewards/impression',...['rules','review','fund','settle'].map(x=>'/api/admin/creator-rewards/'+x)].includes(path))return;
    if(!user)fail(401,'login');
    if(path.endsWith('/impression')){record(user,d);return {ok:true};}
    db.exec('BEGIN IMMEDIATE');
    try{change(path,user,d);db.exec('COMMIT');return {ok:true};}
    catch(error){db.exec('ROLLBACK');throw error;}
  }
  return {get,write,decorateFeed};
}
