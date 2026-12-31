// Strictly local tools. No task staging, third-party parsers, or persistent storage.
import {documentFile} from './documents.js';
import {readCsv} from './agent-csv.js';
import {saveFile} from './app-lab.js';

const digits=x=>x.replace(/[٠-٩۰-۹]/g,d=>String(d.charCodeAt(0)&15));
const key=x=>x.trim().normalize('NFKD').replace(/[\p{M}ـ _.-]/gu,'').replace(/ة/g,'ه').toLowerCase();
const headings={
  invoice:['invoice_id','invoice','invoice_no','invoice number','رقم الفاتورة','رقم فاتورة','فاتورة','معرف الفاتورة'],
  total:['total','gross','invoice_total','amount','الإجمالي','إجمالي','إجمالي الفاتورة','القيمة','المبلغ'],
  currency:['currency','عملة','العملة'],
  receipt:['payment_id','receipt_id','receipt','transaction_id','رقم الإيصال','رقم الدفعة','معرف الدفعة','رقم العملية','رقم السداد'],
  paid:['paid','paid_amount','payment','amount','المدفوع','المبلغ المدفوع','المبلغ','قيمة الدفعة'],
  status:['status','payment_status','الحالة','حالة الدفع','حالة']
};
const settled=new Set(['verified','paid','settled','confirmed','completed','مسدد','مؤكد','مكتمل','مدفوع','تم السداد','ناجحة','تم الدفع'].map(key));
const held=new Set(['pending','cancelled','canceled','failed','void','معلق','قيد الانتظار','ملغي','ملغاة','فشل','مرفوض'].map(key));
const fail=(message,row)=>{throw Object.assign(Error(message),{row})};
const money=x=>{
  const n=digits(x.trim()).replaceAll('٫','.');
  if(!/^(?:\d{1,14}|\d{1,3}(?:[٬,]\d{3}){1,3})(?:\.\d{1,2})?$/.test(n))return null;
  const [major,minor='']=n.replaceAll(/[٬,]/g,'').split('.');
  return BigInt(major)*100n+BigInt(minor.padEnd(2,'0'));
};
const display=n=>n===null?'':(n<0n?'-':'')+(n<0n?-n:n)/100n+'.'+String((n<0n?-n:n)%100n).padStart(2,'0');
const identifier=x=>/^[\p{L}\p{N}][\p{L}\p{N}_.\/-]{0,95}$/u.test(x.trim())?digits(x.trim()):'';
const currency=x=>/^[a-z]{3}$/i.test(x.trim())?x.trim().toUpperCase():'';
const rowKey=r=>r.currency+'|'+r.invoice;
const states={
  match:['مطابقة','Matched'],short:['متبقي','Outstanding'],over:['دفع زائد','Overpaid'],
  duplicateInvoice:['فاتورة مكررة','Duplicate invoice'],duplicatePayment:['إيصال مكرر','Duplicate receipt'],
  unknown:['حالة غير معروفة','Unknown status'],unmatched:['لا توجد فاتورة بنفس الرقم والعملة','No matching invoice and currency'],
  pending:['دفعة غير مؤكدة','Unconfirmed payment'],invalid:['بيانات غير صالحة','Invalid data'],review:['راجع الدفعات','Check payments']
};

function parseSheet(text,invoices){
  if(typeof text!=='string'||text.length>1024*1024||text.includes('\0'))fail('document_long');
  // Accept an Excel semicolon export or tab-delimited file. A comma in a
  // quoted cell, decimal or thousands group must never split a record.
  const separator=/[;\t]/.exec(text.split(/\r?\n/,1)[0])?.[0];
  if(separator){
    let quoted=false,s='';
    for(const ch of text){
      if(ch==='"')quoted=!quoted;
      if(!quoted&&ch===',')fail('shape');
      s+=!quoted&&ch===separator?',':ch;
    }
    text=s;
  }
  let sheet;
  try{sheet=readCsv(text)}catch{fail('shape')}
  const [head,...rows]=sheet;
  if(head.length>64||rows.length>10000)fail('document_long');
  const names=head.map(key);
  const columns=invoices?['invoice','currency','total']:['invoice','currency','paid','receipt','status'];
  const indexes=columns.map(name=>{
    const aliases=headings[name].map(key);
    const matches=names.flatMap((v,i)=>aliases.includes(v)?[i]:[]);
    if(matches.length!==1)fail('heading:'+name);
    return matches[0];
  });
  return rows.map((cells,i)=>{
    const [invoice,unit,amount,receipt,status]=indexes.map(j=>cells[j]);
    return {row:i+2,invoice:identifier(invoice),currency:currency(unit),amount:money(amount),
      ...(invoices?{}:{receipt:identifier(receipt),status:status.trim()})};
  });
}
function groups(rows,by){
  const result=new Map();
  for(const row of rows){
    const k=by(row);
    if(!result.has(k))result.set(k,[]);
    result.get(k).push(row);
  }
  return result;
}
export function reconcileInvoices(invoicesCSV,paymentsCSV){
  const invoices=parseSheet(invoicesCSV,true),payments=parseSheet(paymentsCSV,false);
  const bills=groups(invoices,rowKey),transactions=groups(payments,rowKey),receipts=groups(payments,p=>p.receipt);
  const totals=new Map();
  const invalid=r=>!r.invoice||!r.currency||r.amount===null;
  const issues=[];
  for(const p of payments){
    let state;
    if(invalid(p)||!p.receipt||p.amount===0n)state='invalid';
    else if(receipts.get(p.receipt).length>1)state='duplicatePayment';
    else if(!bills.has(rowKey(p)))state='unmatched';
    else if(bills.get(rowKey(p)).length!==1||invalid(bills.get(rowKey(p))[0]))state='review';
    else if(held.has(key(p.status)))state='pending';
    else if(!settled.has(key(p.status)))state='unknown';
    if(state){
      p.block=state;
      issues.push({state,invoice:p.invoice,currency:p.currency,receipt:p.receipt,row:p.row,amount:display(p.amount)});
    }
  }
  const rows=invoices.map(b=>{
    const candidates=invalid(b)||bills.get(rowKey(b)).length!==1?[]:transactions.get(rowKey(b))||[];
    let state,paid=null,remaining=null;
    if(invalid(b))state='invalid';
    else if(bills.get(rowKey(b)).length!==1)state='duplicateInvoice';
    else if(candidates.some(p=>p.block&&p.block!=='pending'))state='review';
    else{
      paid=candidates.reduce((sum,p)=>p.block?sum:sum+p.amount,0n);
      remaining=b.amount-paid;
      state=remaining===0n?'match':remaining>0n?'short':'over';
      if(!totals.has(b.currency))totals.set(b.currency,{total:0n,paid:0n,short:0n,over:0n});
      const s=totals.get(b.currency);
      s.total+=b.amount;s.paid+=paid;
      if(remaining>0n)s.short+=remaining;
      if(remaining<0n)s.over-=remaining;
    }
    return {state,invoice:b.invoice,currency:b.currency,row:b.row,total:display(b.amount),paid:display(paid),
      remaining:display(remaining),evidence:candidates.map(p=>({row:p.row,receipt:p.receipt,amount:display(p.amount),
        included:!p.block&&paid!==null}))};
  });
  return {rows,issues,totals:[...totals].map(([currency,s])=>({currency,total:display(s.total),paid:display(s.paid),
    short:display(s.short),over:display(s.over)})),excluded:rows.filter(r=>r.paid==='').length};
}

// For a single text-layer document, accept only one explicitly labelled
// value per field. Never guess the invoice total from arbitrary numbers.
export function invoiceFromText(text){
  const lines=text.split(/\r?\n/);
  const cells=['invoice','currency','total'].map(name=>{
    const aliases=headings[name].map(key);
    const values=lines.flatMap((line,i)=>{
      const m=/^([^:：]{1,48})[:：]\s*(.+?)\s*$/.exec(line);
      return m&&aliases.includes(key(m[1]))?[{value:m[2],line:i+1}]:[];
    });
    if(values.length!==1)fail('heading:'+name);
    return values[0];
  });
  return {text:csv([['invoice_id','currency','total'],cells.map(x=>x.value)]),lines:cells.map(x=>x.line)};
}

function csv(rows){
  return rows.map(row=>row.map(cell=>{
    let s=String(cell);
    if(/^[\s\uFEFF]*[=+@-]/.test(s)&&!/^[-+]?\d+(?:\.\d+)?$/.test(s))s="'"+s;
    return '"'+s.replaceAll('"','""')+'"';
  }).join(',')).join('\r\n');
}
export function invoiceCSV(data){
  const records=[['invoice_record','invoice_id','currency','total','paid','remaining','result','payment_record','payment_id','payment_amount','included']];
  for(const r of data.rows){
    records.push([r.row,r.invoice,r.currency,r.total,r.paid,r.remaining,r.state,'','','','']);
    for(const p of r.evidence)records.push([r.row,r.invoice,r.currency,'','','','evidence',p.row,p.receipt,p.amount,p.included]);
  }
  for(const p of data.issues)records.push(['',p.invoice,p.currency,'','','',p.state,p.row,p.receipt,p.amount,false]);
  return csv(records);
}
export function redactDocument(text,terms=''){
  const words=[...new Set(terms.split(/\r?\n/).map(x=>x.trim()).filter(Boolean))].sort((a,b)=>b.length-a.length);
  if(text.length>24000||terms.length>1200||words.length>60)fail('document_long');
  // Match against the untouched input. A phone number, email, or a second
  // literal inside a longer phrase must not cause a partial disclosure.
  const spans=new Int32Array(text.length+1);
  const hide=(i,word)=>{spans[i]++;spans[i+word.length]--};
  for(const re of [/[^\s@"<>]{1,128}@[^\s@"<>]+/gu,/\+?\p{Nd}(?:[() .\u00a0-]*\p{Nd}){6,}/gu]){
    for(const m of text.matchAll(re))hide(m.index,m[0]);
  }
  for(const word of words){
    for(let i=text.indexOf(word);i>=0;i=text.indexOf(word,i+1))hide(i,word);
  }
  let count=0,active=0,clean='';
  for(let i=0;i<text.length;i++){
    if(!active&&spans[i]>0){count++;clean+='████'}
    active+=spans[i];
    if(!active)clean+=text[i];
  }
  return {text:clean,count};
}
const saveCSV=(text,name)=>saveFile(new Blob(['\uFEFF',text],{type:'text/csv;charset=utf-8'}),name);
export function privateDocuments({field,help,el,button,action,preview,t,live,pick,form}){
  help(t('يتم استخراج النص وتنقيحه على الجهاز. لا يُحفظ تلقائيًا ولا يُرسل للإيجنت. الميزة تخص هذه الأداة فقط.',
    'This tool extracts and masks text on this device. Nothing is saved automatically or sent to the agent. Other tools have separate settings.'));
  const file=field(t('ملف نصي أو مستند بنص قابل للتحديد','Text file or document with selectable text'),'.txt,.md,.csv,.pdf,.docx,.xlsx');
  const terms=field(t('أسماء أو قيم إضافية للإخفاء، كل قيمة في سطر','Additional phrases to mask, one per line'),'area',1200);
  terms.autocomplete='off';terms.spellcheck=false;
  help(t('يُخفى البريد والأرقام الطويلة تلقائيًا. طابق العبارات يدويًا وراجع الباقي قبل الحفظ. الصور الممسوحة تحتاج نصًا قابلًا للقراءة.',
    'Emails and long numbers are masked automatically. Additional phrases match exactly. Review the output for anything missed. Scanned images require a text layer.'));
  action(t('تنقيح الملف محليًا','Mask locally'),async current=>{
    const {content}=await documentFile(pick(file)[0]);
    if(!current())return;
    const result=redactDocument(content,terms.value);
    const output=el('textarea');output.rows=9;output.dir='auto';output.value=result.text;output.autocomplete='off';output.spellcheck=false;
    const label=el('label',t('راجع وعدّل النص المنقح','Review and edit masked text'));label.append(output);
    const save=button(t('حفظ النص المنقح','Save masked text'),()=>{
      if(current()&&save.isConnected&&output.value.trim())saveFile(new Blob([output.value],{type:'text/plain;charset=utf-8'}),'Lord-private.txt');
    });
    preview.replaceChildren(el('p',t('القيم المخفية ','Values masked ')+result.count),label,save);
  },true);
  action(t('مسح المدخلات والنتيجة','Clear inputs and result'),()=>{
    if(!live())return;
    file.value='';terms.value='';form.dispatchEvent(new Event('input'));
  });
}
async function asCSV(file){
  if(!file?.size||file.size>1024*1024)fail('document_long');
  if(!/\.csv$/i.test(file.name))fail('shape');
  return new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer());
}
export function documentIntelligence({field,help,el,button,action,preview,t,pick,form,live}){
  help(t('مطابقة محلية بلا رفع. يُحتسب فقط المبلغ المؤكد برقم إيصال فريد لنفس الفاتورة والعملة. استخدم رمز عملة من ثلاثة أحرف ومبلغًا حتى منزلتين.',
    'Local reconciliation without uploads. Only confirmed payments with unique receipts and matching invoice and currency count. Use three-letter currency codes and up to two decimals.'));
  const bills=field(t('الفواتير CSV أو فاتورة نصية واحدة','Invoices CSV or a single labelled document'),'.csv,.txt,.pdf,.docx');
  const payments=field(t('الدفعات CSV','Payments CSV'),'.csv');
  const formats=el('details',undefined,'local-report');
  formats.append(el('summary',t('شكل البيانات والقوالب','Formats and templates')),
    el('p',t('للمستند النصي، اكتب ثلاثة أسطر مثل المثال. للجدول، استخدم العناوين في القوالب بالعربي أو الإنجليزي.',
      'For a document, use three labelled lines as shown. For CSV, use the template headers in English or Arabic.')),
    el('pre',t('رقم الفاتورة: 001\nالعملة: EGP\nالإجمالي: ٢٥٠٫٥٠','Invoice ID: 001\nCurrency: EGP\nTotal: 250.50')));
  for(const [name,label,example] of [['invoices',t('قالب الفواتير','Invoice template'),
    t('رقم الفاتورة,العملة,الإجمالي\n001,EGP,250.50','invoice_id,currency,total\n001,EGP,250.50')],
    ['payments',t('قالب الدفعات','Payment template'),
    t('رقم الدفعة,رقم الفاتورة,العملة,المدفوع,الحالة\nP1,001,EGP,100,مؤكد\nP2,001,EGP,50,معلق',
      'payment_id,invoice_id,currency,paid,status\nP1,001,EGP,100,verified\nP2,001,EGP,50,pending')]]){
    formats.append(button(label,()=>{if(live())saveCSV(example,'Lord-'+name+'.csv')}));
  }
  form.append(formats);
  action(t('مطابقة على الجهاز','Reconcile locally'),async current=>{
    const file=pick(bills)[0],paymentFile=pick(payments)[0];
    const input=/\.csv$/i.test(file.name)?{text:await asCSV(file)}:invoiceFromText((await documentFile(file)).content);
    const data=reconcileInvoices(input.text,await asCSV(paymentFile));
    if(!current())return;
    const report=el('div',undefined,'local-report');
    report.append(el('strong',t('فواتير ','Invoices ')+data.rows.length+t(' · مستبعدة من الإجمالي ',' · Excluded from totals ')+data.excluded+
      t(' · ملاحظات الدفعات ',' · Payment flags ')+data.issues.length));
    if(input.lines)report.append(el('small',t('أسطر الرقم والعملة والإجمالي في النص المستخرج ','Extracted lines for ID, currency and total ')+input.lines.join(' / ')));
    if(data.excluded||data.issues.length)report.append(el('p',t('نتيجة للمراجعة. افحص المستبعدات والدفعات غير المحتسبة قبل الاعتماد.',
      'Review excluded invoices and uncounted payments before relying on these figures.')));
    for(const r of data.totals)report.append(el('p',r.currency+' · '+t('إجمالي ','Total ')+r.total+t(' · مدفوع ',' · Paid ')+r.paid+
      t(' · متبقي ',' · Outstanding ')+r.short+t(' · زائد ',' · Overpaid ')+r.over));
    const list=el('div'),next=button(t('عرض المزيد','Show more'),render);
    let cursor=0;
    function render(){
      if(!current())return;
      const end=Math.min(cursor+30,data.rows.length+data.issues.length);
      while(cursor<end){
        const r=data.issues[cursor]||data.rows[cursor-data.issues.length];
        const block=el('details');
        block.append(el('summary',(r.evidence?t('فاتورة ','Invoice '):t('دفعة ','Payment '))+'#'+r.row+' · '+(r.invoice||'—')+' '+r.currency+' · '+t(...states[r.state])));
        if(r.evidence){
          block.append(el('p',t('إجمالي ','Total ')+(r.total||'—')+t(' · مدفوع ',' · Paid ')+(r.paid||'—')+t(' · الفرق ',' · Balance ')+(r.remaining||'—')));
          for(const p of r.evidence)block.append(el('p',t('دفعة ','Payment ')+'#'+p.row+' · '+p.receipt+' · '+(p.amount||'—')+' · '+
            (p.included?t('محسوبة','Included'):t('مستبعدة','Excluded'))));
        }else block.append(el('p',(r.receipt||'—')+' · '+(r.amount||'—')));
        list.append(block);cursor++;
      }
      next.hidden=cursor===data.rows.length+data.issues.length;
    }
    render();
    const save=button(t('تنزيل المطابقة والأدلة CSV','Download reconciliation and evidence CSV'),()=>{
      if(current()&&save.isConnected)saveCSV(invoiceCSV(data),'Lord-reconciliation.csv');
    });
    report.append(save,list,next);
    preview.replaceChildren(report);
  },true);
}
