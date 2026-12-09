import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { randomBytes, randomUUID, scrypt, timingSafeEqual, createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const derive = promisify(scrypt);
const root = dirname(fileURLToPath(import.meta.url));
const dbPath = process.env.DB_PATH || resolve(root, 'data/workspace.sqlite');
mkdirSync(dirname(dbPath), { recursive: true, mode: 0o700 });
const db = new DatabaseSync(dbPath);
db.exec(`
 PRAGMA journal_mode=WAL;
 PRAGMA foreign_keys=ON;
 CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY, handle TEXT NOT NULL UNIQUE, salt TEXT NOT NULL, hash TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, user TEXT NOT NULL REFERENCES users(id), expires INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS work(id TEXT PRIMARY KEY, user TEXT NOT NULL REFERENCES users(id), mode TEXT NOT NULL, title TEXT NOT NULL, result TEXT NOT NULL, created INTEGER NOT NULL);
 CREATE INDEX IF NOT EXISTS work_owner ON work(user,created DESC);
 CREATE TABLE IF NOT EXISTS posts(id TEXT PRIMARY KEY, user TEXT NOT NULL REFERENCES users(id), body TEXT NOT NULL, created INTEGER NOT NULL);
 CREATE INDEX IF NOT EXISTS posts_recent ON posts(created DESC);
`);
const origin = new URL(process.env.APP_ORIGIN || 'http://127.0.0.1:4173').origin;
const secure = origin.startsWith('https:');
const staticFiles = new Map([['/', ['index.html','text/html']],['/ui.css',['ui.css','text/css']],['/app.js',['app.js','text/javascript']]]);
const fail = (status, code) => Object.assign(new Error(code), {status, code});
const hash = value => createHash('sha256').update(value).digest('hex');
const token = req => (req.headers.cookie || '').match(/(?:^|; *)workspace=([0-9a-f]{64})(?:;|$)/)?.[1];
function principal(req) {
  const id = token(req);
  return id && db.prepare('SELECT users.id,handle FROM sessions JOIN users ON users.id=sessions.user WHERE token=? AND expires>?').get(hash(id), Date.now());
}
function session(res, user) {
  const value = randomBytes(32).toString('hex');
  db.prepare('DELETE FROM sessions WHERE expires<=?').run(Date.now());
  db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(hash(value),user,Date.now()+7*86400000);
  cookie(res,value,604800);
}
function cookie(res, value, age) {
  res.setHeader('Set-Cookie', 'workspace='+value+'; Path=/; HttpOnly; SameSite=Lax; Max-Age='+age+(secure?'; Secure':''));
}
const attempts = new Map();
function limit(key, max, windowMs) {
  const now = Date.now();
  const prev = attempts.get(key);
  if (prev && prev.until > now && prev.count >= max) throw fail(429,'too_many');
  attempts.set(key, !prev || prev.until <= now ? {count:1,until:now+windowMs} : {...prev,count:prev.count+1});
}
setInterval(()=>{for(const [key,v] of attempts) if(v.until<=Date.now()) attempts.delete(key)},60000).unref();
function json(res,status,data) {res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(data))}
async function readBody(req) {
  if (req.headers.origin !== origin || req.headers['content-type']?.split(';')[0] !== 'application/json') throw fail(403,'origin');
  const chunks=[]; let size=0;
  for await(const chunk of req) {
    size+=chunk.length;
    if(size>65536) throw fail(413,'too_large');
    chunks.push(chunk);
  }
  try {const obj=JSON.parse(Buffer.concat(chunks).toString());if (!obj || Array.isArray(obj) || typeof obj!=='object') throw Error();return obj} catch {throw fail(400,'invalid')}
}
function field(value,max){if(typeof value!=='string'||!value.trim()||value.length>max)throw fail(400,'invalid');return value.trim()}
export function compare(left,right) {
  const unique = input=>new Set(input.split(/\r?\n/).map(x=>x.trim()).filter(Boolean));
  const a=unique(left), b=unique(right);
  return {added:[...b].filter(x=>!a.has(x)),removed:[...a].filter(x=>!b.has(x)),common:[...a].filter(x=>b.has(x))};
}
async function api(req,res,path) {
  if (req.method==='GET' && path==='/health') return json(res,200,{status:'ok'});
  const user=principal(req);
  if(req.method==='GET' && path==='/api/state') {
    const work=user?db.prepare('SELECT id,mode,title,result,created FROM work WHERE user=? ORDER BY created DESC,rowid DESC LIMIT 35').all(user.id):[];
    return json(res,200,{user:user?{handle:user.handle}:null,work,brand:process.env.BRAND_NAME||'Superintelligent',inference:false});
  }
  if(req.method==='GET' && path==='/api/posts')return json(res,200,db.prepare('SELECT posts.id, handle,body,created FROM posts JOIN users ON posts.user=users.id ORDER BY created DESC,posts.rowid DESC LIMIT 50').all());
  if(req.method!=='POST')throw fail(404,'not_found');
  const data=await readBody(req);
  if(path==='/api/register'||path==='/api/login') {
    limit('auth:'+req.socket.remoteAddress,30,10*60000);
    const handle=field(data.handle,32).toLowerCase();
    if(!/^[a-z0-9_]{3,32}$/.test(handle)||typeof data.password!=='string'||data.password.length<10||data.password.length>160)throw fail(400,'credentials_format');
    const exists=db.prepare('SELECT * FROM users WHERE handle=?').get(handle);
    if(path==='/api/register'){
      if(process.env.SIGNUP_CODE && data.code!==process.env.SIGNUP_CODE)throw fail(403,'invite');
      const salt=randomBytes(16).toString('hex'), id=randomUUID();
      const passwordHash=(await derive(data.password,salt,64)).toString('hex');
      const row=db.prepare('INSERT OR IGNORE INTO users VALUES(?,?,?,?)').run(id,handle,salt,passwordHash);
      if(!row.changes)throw fail(409,'handle_used');
      session(res,id);
    } else {
      const candidate=await derive(data.password,exists?.salt||'unauthenticated',64);
      if(!exists || !timingSafeEqual(candidate,Buffer.from(exists.hash,'hex')))throw fail(401,'credentials');
      session(res,exists.id);
    }
    return json(res,200,{ok:true});
  }
  if(!user)throw fail(401,'login');
  if(path==='/api/logout') {
    db.prepare('DELETE FROM sessions WHERE token=?').run(hash(token(req)));cookie(res,'',0);return json(res,200,{ok:true});
  }
  limit('write:'+user.id,90,60000);
  if(path==='/api/work'){
    const mode=data.mode;
    if(!['agent','chat','compare'].includes(mode))throw fail(400,'invalid');
    const title=field(data.title,2000);
    const result=mode==='compare'?JSON.stringify(compare(field(data.left,12000),field(data.right,12000))):'';
    const id=randomUUID();
    db.prepare('INSERT INTO work VALUES(?,?,?,?,?,?)').run(id,user.id,mode,title,result,Date.now());
    return json(res,201,{id});
  }
  if(path==='/api/posts') {
    const body=field(data.body,1000);
    db.prepare('INSERT INTO posts VALUES(?,?,?,?)').run(randomUUID(),user.id,body,Date.now());
    return json(res,201,{ok:true});
  }
  throw fail(404,'not_found');
}
const server=http.createServer(async(req,res)=>{
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Referrer-Policy','no-referrer');
  res.setHeader('Content-Security-Policy',"default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
  try {
    const path=new URL(req.url,'http://localhost').pathname;
    const file=staticFiles.get(path);
    if(file && req.method==='GET'){
      res.writeHead(200,{'Content-Type':file[1]+'; charset=utf-8','Cache-Control':'no-cache'});res.end(readFileSync(resolve(root,'public',file[0])));return;
    }
    await api(req,res,path);
  } catch(e) {if(!res.headersSent)json(res,e.status||500,{error:e.code && e.status ? e.code:'server_error'});else res.end()}
});
server.listen(Number(process.env.PORT||4173),process.env.HOST||'127.0.0.1');
