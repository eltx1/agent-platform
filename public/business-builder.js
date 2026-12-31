import {saveFile} from './app-lab.js';

const kindLabels={
  text:['نص','Text'],email:['بريد إلكتروني','Email'],tel:['هاتف','Phone'],date:['تاريخ','Date'],
  'datetime-local':['موعد محلي','Date & time'],number:['رقم عشري','Decimal'],select:['قائمة','Choices']
};

export function dataTemplate(template,language){
  const tr=(ar,en)=>language==='ar'?ar:en;
  const f=(label,type='text',required=true,unique=false,choices=[])=>({label,type,required,unique,choices});
  const templates={
    leads:[f(tr('العميل','Customer')),f(tr('جهة الاتصال','Email'),'email',true,true),f(tr('الهاتف','Phone'),'tel',false),
      f(tr('المرحلة','Stage'),'select',true,false,tr(['جديد','تواصلنا','تعاقد','مغلق'],['New','Contacted','Won','Closed'])),
      f(tr('المتابعة','Follow up'),'date',false)],
    tasks:[f(tr('المهمة','Task')),f(tr('المسؤول','Assigned to')),f(tr('الموعد','Due'),'date'),
      f(tr('الحالة','State'),'select',true,false,tr(['جديدة','جارية','بانتظار المراجعة','مكتملة'],['New','Active','In review','Done']))],
    appointments:[f(tr('الاسم','Name')),f(tr('الهاتف','Phone'),'tel'),f(tr('الموعد','Appointment'),'datetime-local',true,true),
      f(tr('الخدمة','Service')),f(tr('ملاحظات','Notes'),'text',false)],
    custom:[f(tr('الاسم','Name'))]
  };
  if(!Object.hasOwn(templates,template))throw Error('schema');
  return templates[template];
}

function schema(fields){
  const fail=()=>{throw Error('schema')};
  const label=value=>{
    if(typeof value!=='string'||!value.trim()||value.length>60||/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(value))fail();
    return value.trim();
  };
  const key=s=>s.normalize('NFKC').toLowerCase();
  if(!Array.isArray(fields)||!fields.length||fields.length>12||!fields.some(f=>f?.required===true))fail();
  const names=new Set();
  return fields.map(f=>{
    if(!f||!Object.hasOwn(kindLabels,f.type)||typeof f.type!=='string'||
       typeof f.required!=='boolean'||typeof f.unique!=='boolean')fail();
    const name=label(f.label);
    if(names.has(key(name)))fail();
    names.add(key(name));
    let choices=[];
    if(f.type==='select'){
      if(!Array.isArray(f.choices)||f.choices.length<2||f.choices.length>30)fail();
      choices=f.choices.map(label);
      if(new Set(choices.map(key)).size!==choices.length)fail();
    }
    return {label:name,type:f.type,required:f.required,unique:f.unique,choices};
  });
}

// A model is pure data. Every SQL statement and HTML control is supplied
// by this program, including for user-defined labels, lists and types.
function recordsApp({db,model,escape,tr,run,get,names}){
  const {fields,permissions}=model;
  const read=(q,...args)=>db.prepare(q).all(...args);
  db.exec(`
    CREATE TABLE IF NOT EXISTS definition(value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS entries(
      id INTEGER PRIMARY KEY, rev INTEGER NOT NULL, archived INTEGER NOT NULL,
      payload TEXT NOT NULL, stamp TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE IF NOT EXISTS changes(
      entry INTEGER NOT NULL REFERENCES entries(id), rev INTEGER NOT NULL,
      actor TEXT NOT NULL, event TEXT NOT NULL, payload TEXT NOT NULL, nonce TEXT UNIQUE NOT NULL,
      stamp TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(entry,rev));
    CREATE TABLE IF NOT EXISTS record_restores(
      entry INTEGER NOT NULL, rev INTEGER NOT NULL, source INTEGER NOT NULL,
      PRIMARY KEY(entry,rev), FOREIGN KEY(entry,rev) REFERENCES changes(entry,rev),
      FOREIGN KEY(entry,source) REFERENCES changes(entry,rev));
    CREATE TABLE IF NOT EXISTS reservations(
      entry INTEGER NOT NULL REFERENCES entries(id), columnNo INTEGER NOT NULL,
      value TEXT NOT NULL, PRIMARY KEY(columnNo,value));
    CREATE INDEX IF NOT EXISTS reserved_entry ON reservations(entry);
  `);
  const encoded=JSON.stringify(model);
  run('INSERT INTO definition SELECT ? WHERE NOT EXISTS(SELECT 1 FROM definition)',encoded);
  if(get('SELECT value FROM definition').value!==encoded)throw Error('Incompatible project settings. Use the original source.');
  const validDate=s=>{
    if(!/^[1-9]\d{3}-\d\d-\d\d$/.test(s))return false;
    const d=new Date(s+'T00:00:00Z');
    return !Number.isNaN(+d)&&d.toISOString().slice(0,10)===s;
  };
  function values(body){
    const cells=fields.map((f,i)=>{
      const input=body.getAll('c'+i),v=input[0]?.trim();
      if(input.length!==1||v.length>200||/[\u0000-\u001f\u007f]/.test(v))throw Error('input');
      if(!v&&!f.required)return '';
      if(!v||
         (f.type==='email'&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v))||
         (f.type==='tel'&&!/^\+?[\d٠-٩ ()-]{5,32}$/.test(v))||
         (f.type==='select'&&!f.choices.includes(v))||
         (f.type==='number'&&!/^-?(?:0|[1-9]\d{0,13})(?:\.\d{1,4})?$/.test(v))||
         (f.type==='date'&&!validDate(v))||
         (f.type==='datetime-local'&&(!validDate(v.slice(0,10))||!/^T(?:[01]\d|2[0-3]):[0-5]\d$/.test(v.slice(10)))))
        throw Error('input');
      return v;
    });
    if(!cells.some(Boolean))throw Error('empty');
    return cells;
  }
  const can=(role,event)=>role==='owner'||(role==='editor'&&(event==='new'||(permissions==='edit'&&event==='edit')));
  function apply(role,event,body){
    if(!['new','edit','archive','restore','revert'].includes(event)||!can(role,event))return 403;
    const nonce=body.get('nonce');
    if(!/^[a-f0-9]{48}$/.test(nonce))return 400;
    db.exec('BEGIN IMMEDIATE');
    try{
      let id=Number(body.get('entry')),rev=1,payload,source;
      const archived=Number(event==='archive');
      if(event==='new'){
        payload=JSON.stringify(values(body));
        id=run('INSERT INTO entries(rev,archived,payload) VALUES(1,0,?)',payload).lastInsertRowid;
      }else{
        const prior=get('SELECT * FROM entries WHERE id=?',id);
        if(!prior||prior.rev!==Number(body.get('base'))||prior.archived!==Number(event==='restore'))throw Error('stale');
        rev=prior.rev+1;
        payload=event==='edit'?JSON.stringify(values(body)):prior.payload;
        if(event==='revert'){
          source=Number(body.get('source'));
          if(!Number.isSafeInteger(source)||source<1||source>=prior.rev)throw Error('source');
          // Only an owner can restore a local record. Read the requested
          // revision here. Form fields never supply the historical values.
          const row=get('SELECT payload FROM changes WHERE entry=? AND rev=?',id,source);
          const cells=JSON.parse(row.payload);
          if(!Array.isArray(cells)||cells.length!==fields.length||cells.some(v=>typeof v!=='string'))throw Error('source');
          payload=JSON.stringify(values(new URLSearchParams(cells.map((v,i)=>['c'+i,v]))));
        }
        if((event==='edit'||event==='revert')&&payload===prior.payload)throw Error('unchanged');
        if(!run('UPDATE entries SET rev=?,archived=?,payload=?,stamp=CURRENT_TIMESTAMP WHERE id=? AND rev=?',
          rev,archived,payload,id,prior.rev).changes)throw Error('stale');
        run('DELETE FROM reservations WHERE entry=?',id);
      }
      if(!archived)JSON.parse(payload).forEach((value,i)=>{
        if(!fields[i].unique||!value)return;
        let key=value.normalize('NFKC').toLowerCase();
        if(fields[i].type==='tel')key=key.replace(/[() -]/g,'').replace(/[٠-٩]/g,d=>String(d.charCodeAt(0)&15));
        if(fields[i].type==='number')key=key.replace(/(\.\d*?)0+$/,'$1').replace(/\.$/,'').replace(/^-0$/,'0');
        run('INSERT INTO reservations VALUES(?,?,?)',id,i,key);
      });
      run('INSERT INTO changes(entry,rev,actor,event,payload,nonce) VALUES(?,?,?,?,?,?)',id,rev,role,event,payload,nonce);
      if(source)run('INSERT INTO record_restores VALUES(?,?,?)',id,rev,source);
      db.exec('COMMIT');
      return 303;
    }catch{db.exec('ROLLBACK');return 409}
  }
  const backup=()=>{
    const json=row=>({...row,payload:JSON.parse(row.payload)});
    return {model,entries:read('SELECT * FROM entries ORDER BY id').map(json),
      changes:read(`SELECT c.entry,c.rev,c.actor,c.event,c.payload,c.stamp,r.source FROM changes c
        LEFT JOIN record_restores r USING(entry,rev) ORDER BY c.rowid`).map(({source,...row})=>({...json(row),...(source?{source}:{})}))};
  };
  function render(role,form,query){
    const controls=cells=>fields.map((f,i)=>{
      const value=cells?.[i]||'';
      const props=' name="c'+i+'"'+(f.required?' required':'');
      const input=f.type==='select'?'<select'+props+'><option value=""></option>'+f.choices.map(s=>
        '<option'+(s===value?' selected':'')+'>'+escape(s)+'</option>').join('')+'</select>':
        '<input type="'+f.type+'"'+props+' maxlength="200" value="'+escape(value)+'"'+(f.type==='number'?' step="any"':'')+'>';
      return '<label>'+escape(f.label)+(f.required?' *':'')+(f.unique?tr(' (فريد)',' (Unique)'):'')+input+'</label>';
    }).join('');
    const hidden=e=>'<input type="hidden" name="entry" value="'+e.id+'"><input type="hidden" name="base" value="'+e.rev+'">';
    const target=Number(query.get('history'));
    if(role==='owner'&&Number.isSafeInteger(target)&&target>0){
      const current=get('SELECT * FROM entries WHERE id=?',target);
      let html='<p><a href="/">'+tr('رجوع للسجلات','Back to records')+'</a></p>';
      if(!current)return html+tr('السجل غير متاح','Record unavailable');
      const before=Number(query.get('before')),head=JSON.parse(current.payload);
      const versions=read(`SELECT c.rev,c.event,c.actor,c.stamp,c.payload,r.source FROM changes c
        LEFT JOIN record_restores r USING(entry,rev)
        WHERE c.entry=? AND c.rev<? ORDER BY c.rev DESC LIMIT 11`,target,
        Number.isSafeInteger(before)&&before>0?Math.min(before,current.rev+1):current.rev+1);
      const events={new:tr('إضافة','Added'),edit:tr('تعديل','Edited'),archive:tr('أرشفة','Archived'),
        restore:tr('استعادة من الأرشيف','Unarchived'),revert:tr('استرجاع من','Restored from')};
      html+='<h2>'+tr('سجل التعديلات','Revision history')+' #'+current.id+'</h2><p>'+
        tr('المقارنة مع الإصدار الحالي','Compared with current version')+' v'+current.rev+'</p>';
      if(current.archived)html+='<p>'+tr('أعد السجل من الأرشيف قبل استرجاع القيم.','Unarchive this record before restoring values.')+'</p>';
      else html+='<p>'+tr('استرجاع القيم يحفظ إصدارًا جديدًا.','Restoring values creates a new revision.')+'</p>';
      for(const row of versions.slice(0,10)){
        const changes=JSON.parse(row.payload).flatMap((v,i)=>v===head[i]?[]:[i]);
        html+='<article><strong>v'+row.rev+' · '+escape(events[row.event]??row.event)+(row.source?' v'+row.source:'')+
          '</strong> · '+escape(names[row.actor]??row.actor)+' · '+escape(row.stamp)+' UTC';
        if(changes.length){
          const cells=JSON.parse(row.payload);
          html+='<dl>'+changes.map(i=>'<dt>'+escape(fields[i].label)+'</dt><dd>'+tr('حاليًا','Current')+
            ' <bdi>'+escape(head[i]||'—')+'</bdi><br>'+tr('سابقًا','Earlier')+' <bdi>'+escape(cells[i]||'—')+'</bdi></dd>').join('')+'</dl>';
          if(!current.archived)html+=form('revert',tr('استرجاع قيم','Restore values from')+' v'+row.rev,
            hidden(current)+'<input name="source" type="hidden" value="'+row.rev+'">');
        }else html+='<p>'+tr('القيم مطابقة للإصدار الحالي','Values match current revision')+'</p>';
        html+='</article>';
      }
      if(versions.length>10)html+='<a href="/?history='+current.id+'&amp;before='+versions[9].rev+'">'+tr('إصدارات أقدم','Older revisions')+'</a>';
      return html;
    }
    const archived=Number(query.get('archived')==='1'),term=(query.get('q')||'').slice(0,100);
    const index=Number(query.get('page')),page=Number.isSafeInteger(index)&&index>0&&index<1000000?index:0;
    const entries=read(`SELECT * FROM entries WHERE archived=? AND EXISTS(
      SELECT 1 FROM json_each(payload) WHERE instr(lower(value),lower(?))>0)
      ORDER BY stamp DESC,id DESC LIMIT 26 OFFSET ?`,archived,term,page*25);
    let html='<p>'+tr('الحقول المطلوبة بعلامة * · الأوقات بالتوقيت المحلي','Required fields have * · local times')+'</p>';
    if(can(role,'new'))html+=form('new',tr('إضافة سجل','Add record'),controls());
    html+='<form method="get" action="/"><label>'+tr('البحث في القيم','Search values')+
      '<input name="q" maxlength="100" value="'+escape(term)+'"></label><select name="archived"><option value="0">'+tr('نشط','Active')+
      '</option><option value="1"'+(archived?' selected':'')+'>'+tr('الأرشيف','Archive')+'</option></select><button>'+tr('عرض','Show')+'</button></form>';
    if(!entries.length)html+='<p>'+tr('لا توجد سجلات.','No records.')+'</p>';
    for(const entry of entries.slice(0,25)){
      const cells=JSON.parse(entry.payload);
      html+='<article><small>#'+entry.id+' · v'+entry.rev+' · '+entry.stamp+' UTC</small><dl>'+
        cells.map((v,i)=>'<dt>'+escape(fields[i].label)+'</dt><dd>'+escape(v)+'</dd>').join('')+'</dl>';
      if(!archived&&can(role,'edit'))html+='<details><summary>'+tr('تعديل','Edit')+'</summary>'+
        form('edit',tr('حفظ التعديل','Save changes'),hidden(entry)+controls(cells))+'</details>';
      if(role==='owner')html+='<a href="/?history='+entry.id+'">'+tr('سجل التعديلات','Revision history')+'</a>'+form(archived?'restore':'archive',archived?tr('استعادة','Restore'):tr('أرشفة','Archive'),hidden(entry));
      html+='</article>';
    }
    const link=(n,label)=>'<a href="/?'+escape(new URLSearchParams({page:n,archived,q:term}).toString())+'">'+label+'</a> ';
    return html+(page?link(page-1,tr('السابق','Previous')):'')+(entries.length>25?link(page+1,tr('التالي','Next')):'');
  }
  return {render,backup,apply};
}

// The downloaded module has only Node built-ins. Never evaluate a prompt,
// embed a customer's existing rows, or transfer the generated access keys.
export function businessSource({title,currency='',language,id,template='inventory',fields,permissions='edit'}){
  if((template==='inventory'&&!/^[A-Za-z]{3}$/.test(currency))||!['ar','en'].includes(language)||
      typeof title!=='string'||!title.trim()||title.length>90||/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(title)||
      !/^[a-f0-9-]{36}$/i.test(id))throw Error('business');
  let model=null;
  if(template!=='inventory'){
    const defaults=dataTemplate(template,language);
    if(!['edit','submit'].includes(permissions))throw Error('schema');
    model={template,fields:schema(fields??defaults),permissions};
  }
  const config=JSON.stringify({title:title.trim(),currency:model?'':currency.toUpperCase(),language,id,model});
  return '// Lord Apps · local data app. Run with Node.js 24+. Keep the SQLite file and terminal private.\n'+
    "import {DatabaseSync} from 'node:sqlite';\nimport {createServer} from 'node:http';\n"+
    "import {randomBytes} from 'node:crypto';\nimport {fileURLToPath} from 'node:url';\n"+
    projectServer.toString()+'\nprojectServer('+config+','+(model?recordsApp:inventoryApp).toString()+');\n';
}

// Serialized verbatim by businessSource. All authorization and writes
// happen in the local Node process, independent of the browser controls.
function inventoryApp({db,currency,escape,tr,run,get,names}){
  db.exec(`PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS products(sku TEXT PRIMARY KEY, label TEXT NOT NULL, price INTEGER NOT NULL CHECK(price>0),
      stock INTEGER NOT NULL DEFAULT 0 CHECK(stock BETWEEN 0 AND 999999999));
    CREATE TABLE IF NOT EXISTS moves(id INTEGER PRIMARY KEY, nonce TEXT NOT NULL UNIQUE, actor TEXT NOT NULL,
      action TEXT NOT NULL, sku TEXT NOT NULL REFERENCES products(sku), qty INTEGER NOT NULL CHECK(qty>0),
      sale INTEGER REFERENCES moves(id), time TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
    CREATE INDEX IF NOT EXISTS sale_returns ON moves(sale);`);
  const amount=n=>(n/100n)+'.'+String(n%100n).padStart(2,'0')+' '+currency;
  const roles=new Map([['owner',new Set(['add','receive','sell','return'])],['cashier',new Set(['sell'])],['viewer',new Set()]]);
  const labels={add:tr('إضافة منتج','Add product'),receive:tr('توريد','Receive'),sell:tr('بيع','Sell'),return:tr('مرتجع','Return')};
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
  function render(role,form,query,field){
    let content='';
      const can=roles.get(role),products=stock();
      const qty=field('qty',tr('عدد الوحدات','Units'),'number','min="1" max="999999"');
      const list=(name,label,options)=>`<label>${label}<select required name="${name}"><option value="">—</option>${options}</select></label>`;
      const sku=list('sku',tr('المنتج','Item'),products.map(p=>`<option value="${escape(p.sku)}">${escape(p.sku)} · ${escape(p.label)}</option>`).join(''));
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
    return content;
  }
  const backup=()=>({currency,products:stock(),moves:moves().map(({nonce,...row})=>row)});
  return {render,apply,backup};
}

function projectServer({title,currency,language,id,model},makeApp){
  process.umask(0o077);
  const db=new DatabaseSync(fileURLToPath(new URL((model?'records-':'inventory-')+id+'.sqlite',import.meta.url)),{timeout:4000});
  db.exec('PRAGMA foreign_keys=ON');
  const tr=(ar,en)=>language==='ar'?ar:en;
  const escape=v=>String(v).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
  const token=()=>randomBytes(24).toString('hex');
  const access=new Map([['owner',token()],[model?'editor':'cashier',token()],['viewer',token()]]);
  const names={editor:tr('محرر','Editor'),owner:tr('مدير','Owner'),cashier:tr('مبيعات','Cashier'),viewer:tr('عرض فقط','Viewer')};
  const cookies=new Map(),cookie='lord_'+token().slice(0,16);
  const run=(query,...args)=>db.prepare(query).run(...args);
  const get=(query,...args)=>db.prepare(query).get(...args);
  const app=makeApp({db,currency,model,escape,tr,run,get,names});
  function page(role,authNonce,notice,query=new URLSearchParams()){
    const field=(name,label,type='text',attrs='')=>`<label>${label}<input name="${name}" type="${type}" required ${attrs}></label>`;
    const form=(action,label,inputs='')=>`<form method="post" action="/${action}"><input type="hidden" name="csrf" value="${authNonce}"><input type="hidden" name="nonce" value="${token()}">${inputs}<button>${label}</button></form>`;
    let content='';
    if(!role)content=form('login',tr('دخول','Sign in'),field('code',tr('رمز الدور من نافذة التشغيل','Role key from the terminal'),'password','autocomplete="off"'));
    else{
      content+='<p>'+names[role]+'</p>'+form('logout',tr('خروج','Sign out'));
      if(role==='owner')content+='<a href="/backup">'+tr('تنزيل البيانات JSON','Download records JSON')+'</a>';
      content+=app.render(role,form,query,field);
    }
    return `<!doctype html><html lang="${language}" dir="${tr('rtl','ltr')}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
      <title>${escape(title)}</title><style>body{max-width:960px;margin:22px auto;padding:0 16px;font:16px/1.7 system-ui;color:#163b39;background:#f4f7f5}
      label{display:grid;flex:auto;min-width:0}form{display:flex;gap:12px;flex-wrap:wrap;align-items:end;margin-block:18px}
      input,select,button{font:inherit;padding:9px;border:1px solid #95b2aa;border-radius:9px;min-width:0}button{background:#00675a;color:white;cursor:pointer}
      div{overflow:auto}table{width:100%;border-collapse:collapse;background:white}th,td{text-align:start;padding:10px;border-bottom:1px solid #d8e1dd}
      article{background:white;border:1px solid #c4dbd6;border-radius:14px;padding:14px;margin-bottom:12px;overflow-wrap:anywhere}
      summary{cursor:pointer;color:#00675a}input,select,button{max-width:100%}form label{flex:1 1 160px}
      dl{display:grid;grid-template-columns:1fr 2fr;gap:5px}dt{font-weight:600}dd{margin:0}
      a{color:#00675a}[role=alert]{color:#85271a}h1,td{overflow-wrap:anywhere}</style>
      <h1>${escape(title)}</h1>${notice?'<p role="alert">'+notice+'</p>':''}${content}</html>`;
  }
  const server=createServer(async(req,res)=>{
    const host='127.0.0.1:'+server.address().port;
    res.setHeader('Content-Security-Policy',"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");
    res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','strict-origin');
    const end=(status,data='',type='text/plain')=>{res.writeHead(status,{'Content-Type':type+';charset=utf-8'});res.end(data)};
    try{
      if(req.headers.host!==host)return end(403);
      const key=req.headers.cookie?.split(/;\s*/).find(x=>x.startsWith(cookie+'='))?.slice(cookie.length+1);
      if(cookies.get(key)?.expires<=Date.now())cookies.delete(key);
      const user=cookies.get(key);
      if(req.method==='GET'){
        if(req.url==='/backup'){
          if(user?.role!=='owner')return end(403);
          res.setHeader('Content-Disposition','attachment; filename="'+(model?'records':'inventory')+'.json"');
          return end(200,JSON.stringify(app.backup()),'application/json');
        }
        if(req.url!=='/'&&!(model&&req.url.startsWith('/?')))return end(404);
        return end(200,page(user?.role,user?.csrf||'',null,new URLSearchParams(req.url.slice(2))),'text/html');
      }
      if(req.method!=='POST'||req.headers.origin!=='http://'+host||
          req.headers['content-type']?.split(';')[0]!=='application/x-www-form-urlencoded')return end(403);
      let data='';
      req.setEncoding('utf8');
      for await(const chunk of req){data+=chunk;if(data.length>(model?32768:4096))return end(413)}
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
          const status=app.apply(user.role,req.url.slice(1),body);
          if(status!==303)return end(status,page(user.role,user.csrf,model?tr('لم يُحفظ. راجع الحقول الفريدة والإصدار الحالي والتصاريح.','Not saved. Check unique values, current revision and permissions.'):tr('لم تُحفظ الحركة. راجع البيانات والصلاحية والتكرار والكمية المتاحة.',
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

export function businessBuilder({field,help,t,action,val,el,button,preview,form}){
  help(t('اختار قالب جاهز أو صمّم سجلاتك. هتنزّل كود تطبيق ويب محلي بقاعدة SQLite فاضية على نفس الكمبيوتر.',
    'Start with a template or design your own records. Download a local web app with an empty SQLite database on this computer.'));
  const name=field(t('اسم التطبيق','Application name'),'text',90);
  const lang=field(t('لغة الواجهة','App language'),t([['ar','العربية'],['en','English']],[['en','English'],['ar','العربية']]));
  const kind=field(t('نوع التطبيق','Application type'),[
    ['inventory',t('المخزون والمبيعات والمرتجعات','Inventory, sales & returns')],
    ['leads',t('متابعة العملاء','CRM & leads')],['tasks',t('توزيع المهام','Task tracker')],
    ['appointments',t('حجز المواعيد','Appointments')],['custom',t('سجلات بحقول من اختياري','Custom records')]
  ]);
  kind.dataset.template='';
  const unit=field(t('رمز العملة من ثلاثة أحرف، مثل EGP','Three-letter currency code, e.g. EGP'),'text',3);
  unit.value='EGP';
  const permissions=field(t('صلاحيات المحرر','Editor permissions'),[['edit',t('إضافة وتعديل','Create and edit')],['submit',t('إضافة فقط','Create only')]]);
  const settings=el('div',undefined,'local-report'),tips=el('p',undefined,'apps-hint');
  form.append(tips,settings);
  const cache=new Map();
  let fields=[];
  const clear=()=>form.dispatchEvent(new Event('input'));
  function layout(){
    const inventory=kind.value==='inventory',key=kind.value+'-'+lang.value;
    unit.parentElement.hidden=!inventory;
    permissions.parentElement.hidden=inventory;
    tips.textContent=inventory?t('المدير يضيف ويورّد ويراجع المرتجعات ويصدّر البيانات. موظف المبيعات يبيع فقط. المشاهد يقرأ فقط.',
      'Owners manage stock, returns and exports. Cashiers sell. Viewers read only.'):
      t('كل الأدوار تقرأ السجلات. المدير وحده يؤرشف ويستعيد ويصدّر. خصّص من حقل إلى ١٢، بينها حقل مطلوب على الأقل. الحقل الفريد يمنع تكرار قيمته في السجلات النشطة.',
        'All roles read records. Only owners archive, restore and export. Define 1–12 fields, including one required field. Unique values cannot repeat in active records.');
    settings.replaceChildren();
    if(inventory)return;
    if(!cache.has(key))cache.set(key,dataTemplate(kind.value,lang.value));
    fields=cache.get(key);
    const redraw=()=>{clear();layout()};
    fields.forEach((f,i)=>{
      const section=el('details',undefined,'local-report'),heading=el('summary',(i+1)+' · '+f.label);
      section.dataset.column=i;
      const input=(title,key,type,options)=>{
        const label=el('label',title),node=el(options?'select':'input');
        if(options)for(const [k,v] of options)node.add(new Option(v,k));
        else{node.type=type;node.maxLength=key==='choices'?1800:60}
        node.value=key==='choices'?f.choices.join('، '):String(f[key]);
        node.oninput=()=>{
          f[key]=key==='choices'?node.value.split(/[,،]/).map(x=>x.trim()):
            ['required','unique'].includes(key)?node.value==='true':node.value;
          heading.textContent=(i+1)+' · '+f.label;
          choices.hidden=f.type!=='select';
        };
        label.append(node);section.append(label);return label;
      };
      section.append(heading);
      input(t('اسم الحقل','Field name'),'label','text');
      input(t('النوع','Type'),'type',null,Object.entries(kindLabels).map(([k,p])=>[k,t(...p)]));
      const choices=input(t('الخيارات مفصولة بفاصلة','Comma-separated choices'),'choices','text');
      choices.hidden=f.type!=='select';
      input(t('الإدخال','Entry'),'required',null,[['true',t('مطلوب','Required')],['false',t('اختياري','Optional')]]);
      input(t('التكرار','Duplicates'),'unique',null,[['true',t('قيمة فريدة','Unique')],['false',t('مسموح','Allowed')]]);
      if(i)section.append(button(t('نقل لأعلى','Move up'),()=>{[fields[i],fields[i-1]]=[fields[i-1],fields[i]];redraw()}));
      if(fields.length>1)section.append(button(t('إزالة الحقل','Remove field'),()=>{fields.splice(i,1);redraw()}));
      settings.append(section);
    });
    if(fields.length<12)settings.append(button(t('إضافة حقل','Add field'),()=>{
      fields.push({label:'',type:'text',required:false,unique:false,choices:[]});redraw();
      const last=settings.querySelector('[data-column="'+(fields.length-1)+'"]');last.open=true;last.querySelector('input').focus();
    }));
  }
  kind.onchange=lang.onchange=layout;layout();
  action(t('تجهيز كود التطبيق','Prepare application source'),current=>{
    const source=businessSource({title:val(name),language:lang.value,id:crypto.randomUUID(),template:kind.value,
      currency:unit.value.trim(),permissions:permissions.value,fields});
    const filename='Lord-'+kind.value+'.mjs';
    const save=button(t('تنزيل المشروع .mjs','Download project .mjs'),()=>{
      if(current()&&save.isConnected)saveFile(new Blob([source],{type:'text/javascript;charset=utf-8'}),filename);
    });
    preview.replaceChildren(el('p',t('احفظ الملف في مجلد خاص على الكمبيوتر وشغّله باستخدام Node.js 24 أو أحدث.',
      'Save in a private computer folder. Run using Node.js 24 or newer.')),el('pre','node '+filename),
      el('p',t('افتح الرابط المحلي الظاهر. خذ مفتاح الدور المطلوب فقط من نافذة التشغيل. المفاتيح تتغير عند إعادة التشغيل. احتفظ بالملف نفسه لفتح نفس قاعدة البيانات.',
        'Open the local URL. Take only the required role key from the terminal. Keys rotate on restart. Keep this same file to reuse the database.')),save);
  },true);
}
