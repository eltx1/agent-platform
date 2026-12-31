import {saveFile} from './app-lab.js';

// The downloaded module has only Node built-ins. Never evaluate a prompt,
// embed a customer's existing rows, or transfer the generated access keys.
export function businessSource({title,currency,language,id}){
  if(!/^[A-Za-z]{3}$/.test(currency)||!['ar','en'].includes(language)||
      typeof title!=='string'||!title.trim()||title.length>90||/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(title)||
      !/^[a-f0-9-]{36}$/i.test(id))throw Error('business');
  const config=JSON.stringify({title:title.trim(),currency:currency.toUpperCase(),language,id});
  return '// Lord Apps · local inventory. Run with Node.js 24+. Keep the SQLite file and terminal private.\n'+
    "import {DatabaseSync} from 'node:sqlite';\nimport {createServer} from 'node:http';\n"+
    "import {randomBytes} from 'node:crypto';\nimport {fileURLToPath} from 'node:url';\n"+
    inventoryServer.toString()+'\ninventoryServer('+config+');\n';
}

// Serialized verbatim by businessSource. All authorization and writes
// happen in the local Node process, independent of the browser controls.
function inventoryServer({title,currency,language,id}){
  process.umask(0o077);
  const db=new DatabaseSync(fileURLToPath(new URL('inventory-'+id+'.sqlite',import.meta.url)),{timeout:4000});
  db.exec(`PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS products(sku TEXT PRIMARY KEY, label TEXT NOT NULL, price INTEGER NOT NULL CHECK(price>0),
      stock INTEGER NOT NULL DEFAULT 0 CHECK(stock BETWEEN 0 AND 999999999));
    CREATE TABLE IF NOT EXISTS moves(id INTEGER PRIMARY KEY, nonce TEXT NOT NULL UNIQUE, actor TEXT NOT NULL,
      action TEXT NOT NULL, sku TEXT NOT NULL REFERENCES products(sku), qty INTEGER NOT NULL CHECK(qty>0),
      sale INTEGER REFERENCES moves(id), time TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
    CREATE INDEX IF NOT EXISTS sale_returns ON moves(sale);`);
  const tr=(ar,en)=>language==='ar'?ar:en;
  const escape=v=>String(v).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
  const amount=n=>(n/100n)+'.'+String(n%100n).padStart(2,'0')+' '+currency;
  const token=()=>randomBytes(24).toString('hex');
  const access=new Map([['owner',token()],['cashier',token()],['viewer',token()]]);
  const roles=new Map([['owner',new Set(['add','receive','sell','return'])],['cashier',new Set(['sell'])],['viewer',new Set()]]);
  const names={owner:tr('مدير','Owner'),cashier:tr('مبيعات','Cashier'),viewer:tr('عرض فقط','Viewer')};
  const labels={add:tr('إضافة منتج','Add product'),receive:tr('توريد','Receive'),sell:tr('بيع','Sell'),return:tr('مرتجع','Return')};
  const cookies=new Map(),cookie='lord_'+token().slice(0,16);
  const run=(query,...args)=>db.prepare(query).run(...args);
  const get=(query,...args)=>db.prepare(query).get(...args);
  const stock=()=>db.prepare('SELECT * FROM products ORDER BY sku').all();
  const moves=()=>db.prepare('SELECT * FROM moves ORDER BY id DESC').all();
  const availableSale=`SELECT m.id,m.sku,m.qty-COALESCE((SELECT SUM(qty) FROM moves WHERE sale=m.id),0) available
    FROM moves m WHERE m.action='sell'`;
  function apply(role,action,body){
    if(!roles.get(role)?.has(action))return 403;
    const nonce=body.get('nonce'),qty=body.get('qty');
    let sku=body.get('sku'),sale=null;
    if(!/^[a-f0-9]{48}$/.test(nonce)||!/^\d{1,6}$/.test(qty)||!Number(qty))return 400;
    db.exec('BEGIN IMMEDIATE');
    try{
      if(action==='return'){
        sale=body.get('sale');
        if(!/^\d{1,15}$/.test(sale))throw Error('sale');
        const original=get(availableSale+' AND m.id=?',Number(sale));
        if(!original||original.available<Number(qty))throw Error('return');
        sku=original.sku;
      }
      if(!sku||!/^[\p{L}\p{N}_.-]{1,48}$/u.test(sku))throw Error('sku');
      if(action==='add'){
        const label=body.get('label')?.trim(),price=body.get('price');
        if(!label||label.length>90||!/^\d{1,10}(?:\.\d{1,2})?$/.test(price))throw Error('product');
        const [major,minor='']=price.split('.');
        run('INSERT INTO products(sku,label,price) VALUES(?,?,?)',sku,label,Number(major)*100+Number(minor.padEnd(2,'0')));
      }
      const delta=Number(qty)*(action==='sell'?-1:1);
      if(!run('UPDATE products SET stock=stock+? WHERE sku=?',delta,sku).changes)throw Error('stock');
      run('INSERT INTO moves(nonce,actor,action,sku,qty,sale) VALUES(?,?,?,?,?,?)',nonce,role,action,sku,Number(qty),sale);
      db.exec('COMMIT');
      return 303;
    }catch{
      db.exec('ROLLBACK');
      return 409;
    }
  }
  function page(role,authNonce,notice){
    const field=(name,label,type='text',attrs='')=>`<label>${label}<input name="${name}" type="${type}" required ${attrs}></label>`;
    const form=(action,label,inputs='')=>`<form method="post" action="/${action}"><input type="hidden" name="csrf" value="${authNonce}"><input type="hidden" name="nonce" value="${token()}">${inputs}<button>${label}</button></form>`;
    let content='';
    if(!role)content=form('login',tr('دخول','Sign in'),field('code',tr('رمز الدور من نافذة التشغيل','Role key from the terminal'),'password','autocomplete="off"'));
    else{
      const can=roles.get(role),products=stock();
      const qty=field('qty',tr('عدد الوحدات','Units'),'number','min="1" max="999999"');
      const list=(name,label,options)=>`<label>${label}<select required name="${name}"><option value="">—</option>${options}</select></label>`;
      const sku=list('sku',tr('المنتج','Item'),products.map(p=>`<option value="${escape(p.sku)}">${escape(p.sku)} · ${escape(p.label)}</option>`).join(''));
      content+='<p>'+names[role]+'</p>'+form('logout',tr('خروج','Sign out'));
      if(role==='owner')content+='<a href="/backup">'+tr('تنزيل البيانات JSON','Download records JSON')+'</a>';
      if(can.has('add'))content+=form('add',labels.add,field('sku','SKU')+field('label',tr('الاسم','Name'))+
        field('price',tr('السعر ','Price ')+currency,'number','min="0.01" step="0.01"')+qty);
      if(products.length)for(const action of ['receive','sell'])if(can.has(action))content+=form(action,labels[action],sku+qty);
      if(can.has('return')){
        const sales=db.prepare(availableSale+' ORDER BY m.id DESC').all().filter(s=>s.available>0);
        if(sales.length)content+=form('return',labels.return,list('sale',tr('عملية البيع والكمية المتاحة للإرجاع','Sale and returnable units'),
          sales.map(s=>`<option value="${s.id}">#${s.id} · ${escape(s.sku)} · ${s.available}</option>`).join(''))+qty);
      }
      const table=(headers,rows)=>'<div><table><tr>'+headers.map(h=>'<th>'+h+'</th>').join('')+'</tr>'+
        rows.map(row=>'<tr>'+row.map(x=>'<td>'+escape(x)+'</td>').join('')+'</tr>').join('')+'</table></div>';
      content+='<h2>'+tr('المخزون','Inventory')+'</h2>'+table(['SKU',tr('المنتج','Product'),tr('السعر','Price'),tr('المخزون','Stock')],
        products.map(p=>[p.sku,p.label,amount(BigInt(p.price)),p.stock]));
      const price=new Map(products.map(p=>[p.sku,BigInt(p.price)]));
      let net=0n;
      const history=moves().map(m=>{
        const value=price.get(m.sku)*BigInt(m.qty);
        if(m.action==='sell')net+=value;
        if(m.action==='return')net-=value;
        return [m.id,m.time,names[m.actor],labels[m.action]+(m.sale?' #'+m.sale:''),m.sku,m.qty,amount(value)];
      });
      content+='<h2>'+tr('صافي المبيعات ','Net sales ')+amount(net)+'</h2>'+
        table(['#','UTC',tr('الدور','Role'),tr('الحركة','Event'),'SKU',tr('الكمية','Qty'),tr('القيمة','Value')],history);
    }
    return `<!doctype html><html lang="${language}" dir="${tr('rtl','ltr')}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
      <title>${escape(title)}</title><style>body{max-width:960px;margin:22px auto;padding:0 16px;font:16px/1.7 system-ui;color:#163b39;background:#f4f7f5}
      label{display:grid;flex:auto;min-width:0}form{display:flex;gap:12px;flex-wrap:wrap;align-items:end;margin-block:18px}
      input,select,button{font:inherit;padding:9px;border:1px solid #95b2aa;border-radius:9px;min-width:0}button{background:#00675a;color:white;cursor:pointer}
      div{overflow:auto}table{width:100%;border-collapse:collapse;background:white}th,td{text-align:start;padding:10px;border-bottom:1px solid #d8e1dd}
      a{color:#00675a}[role=alert]{color:#85271a}h1,td{overflow-wrap:anywhere}</style>
      <h1>${escape(title)}</h1>${notice?'<p role="alert">'+notice+'</p>':''}${content}</html>`;
  }
  const server=createServer(async(req,res)=>{
    const host='127.0.0.1:'+server.address().port;
    res.setHeader('Content-Security-Policy',"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");
    res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','no-referrer');
    const end=(status,data='',type='text/plain')=>{res.writeHead(status,{'Content-Type':type+';charset=utf-8'});res.end(data)};
    try{
      if(req.headers.host!==host)return end(403);
      const key=req.headers.cookie?.split(/;\s*/).find(x=>x.startsWith(cookie+'='))?.slice(cookie.length+1);
      if(cookies.get(key)?.expires<=Date.now())cookies.delete(key);
      const user=cookies.get(key);
      if(req.method==='GET'){
        if(req.url==='/backup'){
          if(user?.role!=='owner')return end(403);
          res.setHeader('Content-Disposition','attachment; filename="inventory.json"');
          return end(200,JSON.stringify({currency,products:stock(),moves:moves().map(({nonce,...row})=>row)}),'application/json');
        }
        if(req.url!=='/')return end(404);
        return end(200,page(user?.role,user?.csrf||''),'text/html');
      }
      if(req.method!=='POST'||req.headers.origin!=='http://'+host||
          req.headers['content-type']?.split(';')[0]!=='application/x-www-form-urlencoded')return end(403);
      let data='';
      req.setEncoding('utf8');
      for await(const chunk of req){data+=chunk;if(data.length>4096)return end(413)}
      const body=new URLSearchParams(data);
      if(req.url==='/login'){
        const role=[...access].find(([,code])=>code===body.get('code'))?.[0];
        if(!role)return end(403,page(null,'',tr('رمز غير صالح','Invalid key')),'text/html');
        const session=token();
        cookies.delete(key);
        for(const [k,v] of cookies)if(v.expires<=Date.now())cookies.delete(k);
        cookies.set(session,{role,csrf:token(),expires:Date.now()+8*3600000});
        res.setHeader('Set-Cookie',cookie+'='+session+'; Path=/; HttpOnly; SameSite=Strict');
      }else{
        if(!user||body.get('csrf')!==user.csrf)return end(403);
        if(req.url==='/logout'){
          cookies.delete(key);
          res.setHeader('Set-Cookie',cookie+'=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict');
        }else{
          const status=apply(user.role,req.url.slice(1),body);
          if(status!==303)return end(status,page(user.role,user.csrf,tr('لم تُحفظ الحركة. راجع البيانات والصلاحية والتكرار والكمية المتاحة.',
            'Not saved. Check values, role, duplicate submissions and available units.')),'text/html');
        }
      }
      res.setHeader('Location','/');end(303);
    }catch{end(500)}
  });
  server.listen(0,'127.0.0.1',()=>{
    console.log('http://127.0.0.1:'+server.address().port);
    for(const [role,code] of access)console.log(role+' '+code);
  });
}

export function businessBuilder({field,help,t,action,val,el,button,preview}){
  help(t('مشروع ويب محلي للمبيعات والمخزون والمرتجعات. أدخل الاسم والعملة فقط. قاعدة SQLite تبدأ فارغة وتُخزّن على الكمبيوتر بجوار الكود.',
    'A local web project for stock, sales and returns. Choose its name and currency. The SQLite database starts empty and lives beside the downloaded code.'));
  const name=field(t('اسم التطبيق','Application name'),'text',90);
  const unit=field(t('رمز العملة من ثلاثة أحرف، مثل EGP','Three-letter currency code, e.g. EGP'),'text',3);
  const lang=field(t('لغة الواجهة','App language'),t([['ar','العربية'],['en','English']],[['en','English'],['ar','العربية']]));
  help(t('المدير يضيف ويورّد ويراجع المرتجعات ويصدّر البيانات. موظف المبيعات يبيع فقط. المشاهد يقرأ فقط. الوصول على نفس الكمبيوتر.',
    'Owners add items, receive stock, handle returns and export data. Cashiers can sell. Viewers can only read. Access stays on the same computer.'));
  action(t('تجهيز كود التطبيق','Prepare application source'),current=>{
    const source=businessSource({title:val(name),currency:val(unit),language:lang.value,id:crypto.randomUUID()});
    const save=button(t('تنزيل المشروع .mjs','Download project .mjs'),()=>{
      if(current()&&save.isConnected)saveFile(new Blob([source],{type:'text/javascript;charset=utf-8'}),'Lord-inventory.mjs');
    });
    preview.replaceChildren(el('p',t('احفظ الملف في مجلد خاص على الكمبيوتر وشغّله باستخدام Node.js 24 أو أحدث.',
      'Save in a private computer folder. Run using Node.js 24 or newer.')),el('pre','node Lord-inventory.mjs'),
      el('p',t('افتح الرابط المحلي الظاهر. خذ مفتاح الدور المطلوب فقط من نافذة التشغيل. المفاتيح تتغير عند إعادة التشغيل. احتفظ بالملف نفسه لفتح نفس قاعدة البيانات.',
        'Open the local URL. Take only the required role key from the terminal. Keys rotate on restart. Keep this same file to reuse the database.')),save);
  },true);
}
