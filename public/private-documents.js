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
  credit:['credit_id','credit_note_id','credit_no','رقم الإشعار','رقم الإشعار الدائن','رقم إشعار الخصم'],
  amountCredited:['credit_amount','قيمة الإشعار','قيمة الإشعار الدائن','قيمة الخصم'],
  paid:['paid','paid_amount','payment','amount','المدفوع','المبلغ المدفوع','المبلغ','قيمة الدفعة'],
  status:['status','payment_status','الحالة','حالة الدفع','حالة']
};
const settled=new Set(['verified','paid','settled','confirmed','completed','مسدد','مؤكد','مكتمل','مدفوع','تم السداد','ناجحة','تم الدفع'].map(key));
const issued=new Set(['issued','posted','applied','صادر','تم الإصدار','مطبق','تم التطبيق','مرحل'].map(key));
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
  pending:['دفعة غير مؤكدة','Unconfirmed payment'],invalid:['بيانات غير صالحة','Invalid data'],review:['مراجعة مطلوبة','Review required'],
  duplicateCredit:['إشعار دائن مكرر','Duplicate credit note'],pendingCredit:['إشعار غير محتسب','Unapplied credit note'],
  excessCredit:['الخصم أكبر من قيمة الفاتورة','Credit exceeds invoice total']
};

function parseSheet(text,kind){
  const invoices=kind==='invoice',credit=kind==='credit';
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
  const columns=invoices?['invoice','currency','total']:credit?['invoice','currency','amountCredited','credit','status']:
    ['invoice','currency','paid','receipt','status'];
  const indexes=columns.map(name=>{
    const aliases=headings[name].map(key);
    const matches=names.flatMap((v,i)=>aliases.includes(v)?[i]:[]);
    if(matches.length!==1)fail('heading:'+name);
    return matches[0];
  });
  return rows.map((cells,i)=>{
    const [invoice,unit,amount,receipt,status]=indexes.map(j=>cells[j]);
    return {row:i+2,invoice:identifier(invoice),currency:currency(unit),amount:money(amount),
      ...(invoices?{}:{kind,receipt:identifier(receipt),status:status.trim()})};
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
export function reconcileInvoices(invoicesCSV,paymentsCSV,creditsCSV){
  const hasCredits=creditsCSV!==undefined;
  const invoices=parseSheet(invoicesCSV,'invoice'),entries=paymentsCSV===undefined&&hasCredits?[]:parseSheet(paymentsCSV,'payment');
  if(hasCredits)entries.push(...parseSheet(creditsCSV,'credit'));
  // A credit note adjusts the amount due. It never counts as cash. Reference
  // IDs must be unique across invoices and currencies within each ledger.
  const bills=groups(invoices,rowKey),transactions=groups(entries,rowKey);
  const reference=p=>p.kind+'|'+p.receipt,refs=groups(entries,reference);
  const totals=new Map();
  const invalid=r=>!r.invoice||!r.currency||r.amount===null;
  const issues=[];
  for(const p of entries){
    const credit=p.kind==='credit';
    let state;
    if(invalid(p)||!p.receipt||p.amount===0n)state='invalid';
    else if(refs.get(reference(p)).length>1)state=credit?'duplicateCredit':'duplicatePayment';
    else if(!bills.has(rowKey(p)))state='unmatched';
    else if(bills.get(rowKey(p)).length!==1||invalid(bills.get(rowKey(p))[0]))state='review';
    else if(held.has(key(p.status)))state=credit?'pendingCredit':'pending';
    else if(!(credit?issued:settled).has(key(p.status)))state='unknown';
    if(state){
      p.block=state;
      issues.push({state,kind:p.kind,invoice:p.invoice,currency:p.currency,receipt:p.receipt,row:p.row,amount:display(p.amount)});
    }
  }
  const rows=invoices.map(b=>{
    const candidates=invalid(b)||bills.get(rowKey(b)).length!==1?[]:transactions.get(rowKey(b))||[];
    const sum=kind=>candidates.reduce((total,p)=>!p.block&&p.kind===kind?total+p.amount:total,0n);
    const credit=sum('credit');
    let state,paid=null,remaining=null;
    if(invalid(b))state='invalid';
    else if(bills.get(rowKey(b)).length!==1)state='duplicateInvoice';
    else if(candidates.some(p=>p.block&&!['pending','pendingCredit'].includes(p.block)))state='review';
    else if(credit>b.amount)state='excessCredit';
    else{
      paid=sum('payment');
      remaining=b.amount-credit-paid;
      state=remaining===0n?'match':remaining>0n?'short':'over';
      if(!totals.has(b.currency))totals.set(b.currency,{total:0n,credit:0n,paid:0n,short:0n,over:0n});
      const s=totals.get(b.currency);
      s.total+=b.amount;s.credit+=credit;s.paid+=paid;
      if(remaining>0n)s.short+=remaining;
      if(remaining<0n)s.over-=remaining;
    }
    return {state,invoice:b.invoice,currency:b.currency,row:b.row,total:display(b.amount),paid:display(paid),
      ...(hasCredits?{credit:display(paid===null?null:credit),net:display(paid===null?null:b.amount-credit)}:{}),
      remaining:display(remaining),evidence:candidates.map(p=>({kind:p.kind,row:p.row,receipt:p.receipt,amount:display(p.amount),
        included:!p.block&&paid!==null}))};
  });
  return {rows,issues,hasCredits,totals:[...totals].map(([currency,s])=>({currency,total:display(s.total),paid:display(s.paid),
    ...(hasCredits?{credit:display(s.credit),net:display(s.total-s.credit)}:{}),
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
  const extra=data.hasCredits?['credit_total','net_due','credit_record','credit_id','credit_amount']:[];
  const records=[['invoice_record','invoice_id','currency','total','paid','remaining','result','payment_record','payment_id','payment_amount','included',...extra]];
  const evidence=(p,invoiceRow,state,included)=>{
    const fields=[p.row,p.receipt,p.amount],credit=p.kind==='credit';
    records.push([invoiceRow,p.invoice,p.currency,'','','',state,...(credit?['','','']:fields),included,
      ...(data.hasCredits?['','',...(credit?fields:['','',''])]:[])]);
  };
  for(const r of data.rows){
    records.push([r.row,r.invoice,r.currency,r.total,r.paid,r.remaining,r.state,'','','','',...(data.hasCredits?[r.credit,r.net,'','','']:[])]);
    for(const p of r.evidence)evidence({...p,invoice:r.invoice,currency:r.currency},r.row,'evidence',p.included);
  }
  for(const p of data.issues)evidence(p,'',p.state,false);
  return csv(records);
}

const followUp={
  short:['تحقّق من الدفعات المعلّقة وكشف التحصيل.','Check pending payments and the collections ledger.'],
  over:['راجع الإيصالات والإشعارات قبل أي رد للمبلغ.','Check receipts and credits before a refund.'],
  duplicateInvoice:['راجع تكرار رقم الفاتورة لنفس العملة.','Check for repeated invoice IDs in this currency.'],
  duplicatePayment:['طابق رقم الإيصال المكرر مع كشف التحصيل.','Check the repeated receipt ID against the collections ledger.'],
  duplicateCredit:['طابق رقم الإشعار المكرر مع سجل الإصدار.','Check the repeated credit ID against issued notes.'],
  excessCredit:['راجع إجمالي الإشعارات والفاتورة الأصلية.','Check combined credits against the original invoice.'],
  unmatched:['راجع رقم الفاتورة والعملة في الملفين.','Check invoice ID and currency in both files.'],
  unknown:['راجع حالة السجل في المصدر.','Confirm the record status at source.'],
  pending:['تحقق من تأكيد الدفع قبل احتسابه.','Confirm settlement before counting this payment.'],
  pendingCredit:['تحقق من إصدار الإشعار قبل خصمه.','Confirm issuance before applying this credit.'],
  invalid:['صحح المعرّفات والعملة والمبلغ في المصدر.','Check identifiers, currency and amount at source.'],
  review:['راجع السجلات المرتبطة بنفس رقم الفاتورة والعملة.','Check related rows with this invoice ID and currency.']
};
export function invoiceReviewCSV(data,t=(_,en)=>en){
  const rows=[['source','record','invoice_id','currency','reference','amount','balance','issue','next_step']];
  for(const r of [...data.issues,...data.rows])if(r.state!=='match'){
    rows.push([r.kind||'invoice',r.row,r.invoice,r.currency,r.receipt||'',r.amount??r.total,r.remaining||'',r.state,t(...followUp[r.state])]);
  }
  return csv(rows);
}

export function redactDocument(text,terms='',mask=()=> '████',names=[]){
  const words=[...new Set(terms.split(/\r?\n/).map(x=>x.trim()).filter(Boolean))].sort((a,b)=>b.length-a.length);
  if(text.length>24000||terms.length>1200||words.length>60)fail('document_long');
  // Match against the untouched input. A phone number, email, or a second
  // literal inside a longer phrase must not cause a partial disclosure.
  const spans=new Int32Array(text.length+1);
  const hide=(i,word)=>{spans[i]++;spans[i+word.length]--};
  for(const re of [/[^\s@"<>,;:|،؛]{1,128}@[^\s@"<>,;:|،؛]+/gu,/\+?\p{Nd}(?:[() .\u00a0-]*\p{Nd}){6,}/gu,
    /\bBearer[ \t]+[A-Za-z0-9._~+\/=-]+/gi,
    /(?:password|passcode|api[_ -]?key|token|secret|كلمة المرور|كلمه السر|كلمة السر)[ \t]*["']?[ \t]*[=:：][ \t]*(?:"(?:[^"\\\r\n]|\\.)*"?|'(?:[^'\\\r\n]|\\.)*'?|[^\r\n,;،؛]+)/giu]){
    for(const m of text.matchAll(re))hide(m.index,m[0]);
  }
  for(const word of [...words,...names.filter(Boolean)]){
    const literal=word.replace(/[.*+?^$()|[\]{}\\]/g,'\\$&');
    // Look ahead to catch overlapping names, including mixed-case mentions.
    for(const m of text.matchAll(new RegExp('(?=('+literal+'))','giu')))hide(m.index,m[1]);
  }
  let count=0,active=0,clean='',start=0;
  for(let i=0;i<=text.length;i++){
    if(!active&&spans[i]>0){count++;start=i}
    active+=spans[i];
    if(!active&&spans[i]<0)clean+=mask(text.slice(start,i));
    if(!active&&i<text.length)clean+=text[i];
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
  help(t('يُخفى البريد والأرقام الطويلة تلقائيًا. العبارات الإضافية بتتطابق من غير تمييز الحروف الكبيرة والصغيرة. راجع الباقي قبل الحفظ. الصور الممسوحة تحتاج نصًا قابلًا للقراءة.',
    'Emails and long numbers are masked automatically. Additional phrases are case-insensitive. Review the output for anything missed. Scanned images require a text layer.'));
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
  help(t('اختار كشف الدفعات أو الإشعارات الدائنة أو الاتنين. الإشعار الصادر بيخصم من قيمة الفاتورة بدون زيادة المدفوع.',
    'Choose payments, credit notes or both. Issued credits reduce the invoice amount due and leave cash received unchanged.'));
  const payments=field(t('الدفعات CSV','Payments CSV'),'.csv');
  const credits=field(t('الإشعارات الدائنة CSV (اختياري)','Credit notes CSV (optional)'),'.csv');
  const formats=el('details',undefined,'local-report');
  formats.append(el('summary',t('شكل البيانات والقوالب','Formats and templates')),
    el('p',t('للمستند النصي، اكتب ثلاثة أسطر مثل المثال. للجدول، استخدم العناوين في القوالب بالعربي أو الإنجليزي.',
      'For a document, use three labelled lines as shown. For CSV, use the template headers in English or Arabic.')),
    el('p',t('اكتب قيمة الإشعار موجبة برقم فريد. الحالات المحتسبة للإشعار هي صادر أو تم الإصدار أو مطبق أو تم التطبيق أو مرحل.',
      'Enter a positive credit amount and a unique note ID. Accepted credit statuses are issued, posted and applied.')),
    el('pre',t('رقم الفاتورة: 001\nالعملة: EGP\nالإجمالي: ٢٥٠٫٥٠','Invoice ID: 001\nCurrency: EGP\nTotal: 250.50')));
  for(const [name,label,example] of [['invoices',t('قالب الفواتير','Invoice template'),
    t('رقم الفاتورة,العملة,الإجمالي\n001,EGP,250.50','invoice_id,currency,total\n001,EGP,250.50')],
    ['payments',t('قالب الدفعات','Payment template'),
    t('رقم الدفعة,رقم الفاتورة,العملة,المدفوع,الحالة\nP1,001,EGP,100,مؤكد\nP2,001,EGP,50,معلق',
      'payment_id,invoice_id,currency,paid,status\nP1,001,EGP,100,verified\nP2,001,EGP,50,pending')],
    ['credits',t('قالب الإشعارات الدائنة','Credit note template'),
    t('رقم الإشعار الدائن,رقم الفاتورة,العملة,قيمة الإشعار,الحالة\nC1,001,EGP,25,صادر',
      'credit_id,invoice_id,currency,credit_amount,status\nC1,001,EGP,25,issued')]]){
    formats.append(button(label,()=>{if(live())saveCSV(example,'Lord-'+name+'.csv')}));
  }
  form.append(formats);
  action(t('مطابقة على الجهاز','Reconcile locally'),async current=>{
    const file=pick(bills)[0],creditFile=credits.files[0],paymentFile=creditFile?payments.files[0]:pick(payments)[0];
    const input=/\.csv$/i.test(file.name)?{text:await asCSV(file)}:invoiceFromText((await documentFile(file)).content);
    const data=reconcileInvoices(input.text,paymentFile&&await asCSV(paymentFile),creditFile&&await asCSV(creditFile));
    if(!current())return;
    const report=el('div',undefined,'local-report');
    report.append(el('strong',t('فواتير ','Invoices ')+data.rows.length+t(' · مستبعدة من الإجمالي ',' · Excluded from totals ')+data.excluded+
      t(' · ملاحظات السجلات ',' · Record flags ')+data.issues.length));
    if(input.lines)report.append(el('small',t('أسطر الرقم والعملة والإجمالي في النص المستخرج ','Extracted lines for ID, currency and total ')+input.lines.join(' / ')));
    if(data.excluded||data.issues.length)report.append(el('p',t('راجع الفواتير والسجلات المستبعدة قبل اعتماد الإجماليات.',
      'Review excluded invoices and records before relying on these figures.')));
    const adjusted=r=>data.hasCredits?t(' · خصم ',' · Credits ')+(r.credit||'—')+t(' · صافي الفاتورة ',' · Net due ')+(r.net||'—'):'';
    const kind=p=>p.kind==='credit'?t('إشعار دائن ','Credit note '):t('دفعة ','Payment ');
    for(const r of data.totals)report.append(el('p',r.currency+' · '+t('إجمالي ','Total ')+r.total+adjusted(r)+t(' · مدفوع ',' · Paid ')+r.paid+
      t(' · متبقي ',' · Outstanding ')+r.short+t(' · زائد ',' · Overpaid ')+r.over));
    const list=el('div'),next=button(t('عرض المزيد','Show more'),render);
    const all=[...data.issues,...data.rows],flagged=all.filter(r=>r.state!=='match');
    let cursor=0,records=all;
    function render(){
      if(!current())return;
      const end=Math.min(cursor+30,records.length);
      while(cursor<end){
        const r=records[cursor];
        const block=el('details');
        block.append(el('summary',(r.evidence?t('فاتورة ','Invoice '):kind(r))+'#'+r.row+' · '+(r.invoice||'—')+' '+r.currency+' · '+t(...states[r.state])));
        if(r.evidence){
          block.append(el('p',t('إجمالي ','Total ')+(r.total||'—')+adjusted(r)+t(' · مدفوع ',' · Paid ')+(r.paid||'—')+t(' · الفرق ',' · Balance ')+(r.remaining||'—')));
          for(const p of r.evidence)block.append(el('p',kind(p)+'#'+p.row+' · '+p.receipt+' · '+(p.amount||'—')+' · '+
            (p.included?t('محسوبة','Included'):t('مستبعدة','Excluded'))));
        }else block.append(el('p',(r.receipt||'—')+' · '+(r.amount||'—')));
        if(r.state!=='match')block.append(el('small',t(...followUp[r.state])));
        list.append(block);cursor++;
      }
      next.hidden=cursor===records.length;
    }
    render();
    const save=button(t('تنزيل المطابقة والأدلة CSV','Download reconciliation and evidence CSV'),()=>{
      if(current()&&save.isConnected)saveCSV(invoiceCSV(data),'Lord-reconciliation.csv');
    });
    report.append(save);
    if(flagged.length){
      const only=t('عرض المطلوب مراجعته فقط','Show exceptions only')+' · '+flagged.length;
      const toggle=button(only,()=>{
        if(!current()||!toggle.isConnected)return;
        records=records===all?flagged:all;
        toggle.textContent=records===all?only:t('عرض الكل','Show all');
        cursor=0;list.replaceChildren();render();
      });
      const saveIssues=button(t('تنزيل قائمة المراجعة CSV','Download review checklist CSV'),()=>{
        if(current()&&saveIssues.isConnected)saveCSV(invoiceReviewCSV(data,t),'Lord-review.csv');
      });
      report.append(toggle,saveIssues);
    }
    report.append(list,next);
    preview.replaceChildren(report);
  },true);
}

// The raw extraction belongs to this tab only. Its name and content cannot
// cross a JSON boundary by accident, even when an older submission path is used.
const local=new WeakMap();
const byteLength=text=>new TextEncoder().encode(text).length;
export async function privateAttachment(file,pages=''){
  if(!file?.size||file.size>12*1024*1024)fail('document_long');
  const image=/\.(?:jpg|jpeg|webp|png)$/i.test(file.name);
  let content='',manual=image;
  if(!manual){
    try{
      // Never ask the normal decoder for pixels or a vision fallback.
      const extract=await documentFile(file,false,pages);
      if(extract.images)fail('private_file');
      content=extract.content;
    }catch(error){
      if(error.message!=='vision_unavailable')throw error;
      manual=true;
    }
  }
  const draft=Object.freeze(Object.defineProperties({
    name:/\.csv$/i.test(file.name)?'private.csv':'private.txt'
  },{
    content:{value:content},
    toJSON:{value:()=>fail('private_file')}
  }));
  local.set(draft,{manual,name:file.name});
  return draft;
}

// Keep join semantics across the two CSVs. Masking every key with the same
// placeholder would silently collapse different people into one record.
function privatePair(files,columns,mask){
  const ids=new Map();
  return files.map((file,index)=>{
    const [head,...rows]=readCsv(file.content),names=head.map(v=>v.trim());
    const keyIndex=names.indexOf(columns.key),amountIndex=names.indexOf(columns.amount);
    if(keyIndex<0||amountIndex<0||keyIndex===amountIndex||
      new Set(names.map(s=>s.toLowerCase())).size!==names.length)fail('invalid_columns');
    const out=[['private_id','amount']];
    for(const row of rows){
      const id=row[keyIndex].trim(),amount=row[amountIndex].trim();
      if(!id)fail('invalid_key');
      if(!/^[+\-−]?[\p{Nd},٬.٫]{1,64}$/u.test(amount))fail('private_amount');
      if(!ids.has(id))ids.set(id,'R'+(ids.size+1));
      out.push([ids.get(id),amount]);
    }
    const amounts=out.slice(1).map(row=>row[1]).join('\n');
    if(mask(amounts)!==amounts)fail('private_amount');
    return {name:'private-'+(index+1)+'.csv',content:csv(out)};
  });
}

// Construct a new, allowlisted transport shape. Never spread or send the
// parser result, its private metadata, the mask list or a browser File.
export function privatePreview({files,title,columns},terms='',edits){
  if(!Array.isArray(files)||files.length!==(columns?2:1)||files.some(f=>!local.has(f)))fail('private_file');
  const originals=files.map(f=>local.get(f).name);
  const mask=value=>redactDocument(value,terms,undefined,originals).text;
  const cleanTitle=mask(edits?.title??title);
  const clean=columns?privatePair(files,columns,mask):
    [{name:files[0].name,content:mask(edits?.content??files[0].content)}];
  if(cleanTitle.length>2000||clean.some(f=>byteLength(f.content)>24000))fail('document_long');
  return columns?{title:cleanTitle,left:clean[0],right:clean[1],key:'private_id',amount:'amount'}:
    {title:cleanTitle,file:clean[0]};
}

function inputText(value,rows){
  const el=document.createElement('textarea');
  el.dir='auto';el.rows=rows;el.autocomplete='off';el.spellcheck=false;el.autocapitalize='off';
  el.setAttribute('autocorrect','off');el.setAttribute('translate','no');
  el.value=value;
  return el;
}
export function attachmentPrivacy({owner,t,changed}){
  let enabled=false,revision=0,cancel;
  const buttons=[];
  function node(tag,text='',className=''){
    const item=document.createElement(tag);
    item.textContent=text;if(className)item.className=className;
    if(tag==='button')item.type='button';
    return item;
  }
  function render(){
    for(const item of buttons){
      item.textContent=t('خصوصية المرفقات','Private attachments')+' · '+(enabled?t('مفعّلة','On'):t('متوقفة','Off'));
      item.setAttribute('aria-pressed',String(enabled));
      item.title=t('نقّح النص محليًا وراجعه قبل الإرسال. يشمل مرفقات الشات والوكيل فقط.',
        'Mask locally and review before sending. Applies to Chat and Agent file attachments only.');
    }
  }
  function invalidate(){
    revision++;cancel?.();
  }
  function reset(){
    invalidate();enabled=false;render();
  }
  function mount(id){
    const item=node('button','','private-attachment-switch');
    item.id=id;
    item.onclick=()=>{
      if(!owner())return;
      invalidate();enabled=!enabled;
      render();changed(enabled);
    };
    buttons.push(item);render();
    return item;
  }
  async function review(input,active){
    if(!enabled||!owner()||!active()||document.hidden||cancel)fail('private_file');
    const account=owner(),ticket=revision;
    const current=()=>enabled&&revision===ticket&&owner()===account&&active()&&!document.hidden;
    const pair=!!input.columns,manual=local.get(input.files[0])?.manual;
    const initial=privatePreview(input);
    const dialog=node('dialog','','suite-dialog attachment-review');
    const panel=node('section','','suite-panel');
    const heading=node('h2',t('راجع النسخة المنقحة','Review masked copy'));
    heading.id='privateReviewTitle';dialog.setAttribute('aria-labelledby',heading.id);
    panel.append(heading,node('p',t('المراجعة على جهازك. هنبعت النص المعروض فقط باسم عام من غير أصل الملف أو صوره. راجع أي بيانات حساسة ممكن تفوتنا.',
      'Review on this device. Only the text shown below and generic filenames can be shared. Check for sensitive details we missed. The original file and images stay here.')));
    if(pair)panel.append(node('small',t('استبدلنا المعرّفات برموز ثابتة بين الكشفين وحذفنا باقي الأعمدة عدا المبلغ. النتيجة هتستخدم نفس الرموز.',
      'Only amounts and matching aliases remain. Both sheets and the result use the same aliases.')));
    if(manual)panel.append(node('p',t('الملف محتاج تعرّف ضوئي غير متاح محليًا. انسخ النص من جهازك والصقه هنا للتنقيح، أو الغِ العملية. مش هنرفع الصورة.',
      'Local OCR is unavailable. Paste the text from your device to mask it, or cancel. The image will not be uploaded.'),'attention'));
    const field=(label,box)=>{
      const wrap=node('label',label);wrap.append(box);panel.append(wrap);return box;
    };
    const terms=field(t('أسماء أو عبارات إضافية للإخفاء، كل عبارة في سطر','More phrases to mask, one per line'),inputText('',2));
    terms.maxLength=1200;
    const update=node('button',t('تنقيح النص من جديد','Mask again'));
    panel.append(update);
    const title=field(t('الطلب اللي هيتبعت','Instructions to share'),inputText(initial.title,2));title.maxLength=2000;
    const copies=(pair?[initial.left,initial.right]:[initial.file]).map(f=>{
      const box=field(f.name,inputText(f.content,pair?4:7));box.readOnly=pair;
      return box;
    });
    const status=node('small');status.setAttribute('role','status');
    const agree=node('input');agree.type='checkbox';
    const consent=node('label','','work-choice');
    consent.append(agree,node('span',input.draft?t('أوافق على حفظ النسخة دي في حسابي','Save this copy to my account'):
      t('أوافق على إرسال النسخة دي للمنصة للتحليل والحفظ','Share this copy for processing and storage')));
    const allow=node('button',input.draft?t('احفظ النسخة المنقحة','Save masked copy'):t('أرسل النسخة المنقحة','Send masked copy'),'primary');
    const back=node('button',t('إلغاء','Cancel'));
    const actions=node('div','','suite-row');actions.append(back,allow);
    panel.append(status,consent,actions);dialog.append(panel);
    allow.disabled=true;
    let approved;
    function revoke(){
      approved=undefined;agree.checked=false;allow.disabled=true;status.textContent='';
    }
    function snapshot(){
      return JSON.stringify([terms.value,title.value,...copies.map(x=>x.value)]);
    }
    function checked(){
      try{
        const data=privatePreview(input,terms.value,{title:title.value,content:copies[0].value});
        if(!data.title.trim()||!pair&&!data.file.content.trim())throw Error('empty');
        const texts=pair?[data.left.content,data.right.content]:[data.file.content];
        // Textareas normalize CRLF. Compare exactly what is visible, and
        // require a second opt-in after any redaction or manual edit.
        if(data.title!==title.value||texts.some((s,i)=>s.replace(/\r\n?/g,'\n')!==copies[i].value)){
          title.value=data.title;
          texts.forEach((s,i)=>copies[i].value=s);
          revoke();
          status.textContent=t('أخفينا بيانات إضافية. راجع النسخة الجديدة قبل الموافقة.','More details masked. Review the updated copy before consenting.');
          return;
        }
        return data;
      }catch(error){
        revoke();
        status.textContent=error.message==='private_amount'?t('اخترت إخفاء مبلغ. استخدم المطابقة المحلية بدل مشاركة الكشف.',
          'An amount needs masking. Use local reconciliation to keep amounts on your device.'):
          t('راجع الطلب والنص وحجم البيانات أو قلّل عبارات الإخفاء.','Check the instructions, attachment length and masking phrases.');
      }
    }
    for(const box of [title,terms,...copies])box.oninput=revoke;
    update.onclick=()=>{revoke();if(checked())status.textContent=t('تمت المراجعة المحلية.','Local check complete.')};
    agree.onchange=()=>{
      if(!agree.checked||!current())return revoke();
      if(checked()){approved=snapshot();allow.disabled=false}
    };
    return new Promise(resolve=>{
      const hide=()=>{if(document.hidden)finish()};
      const watch=setInterval(()=>{if(!current())finish()},300);
      function finish(data){
        if(cancel!==finish)return;
        cancel=null;clearInterval(watch);
        document.removeEventListener('visibilitychange',hide);
        for(const box of [terms,title,...copies])box.value='';
        approved=undefined;dialog.close();dialog.remove();resolve(data);
      }
      cancel=finish;
      back.onclick=()=>finish();
      dialog.onclose=()=>finish();
      dialog.oncancel=e=>{e.preventDefault();finish()};
      document.addEventListener('visibilitychange',hide);
      allow.onclick=()=>{
        if(!dialog.open||!current())return finish();
        if(!agree.checked||approved!==snapshot())return revoke();
        const data=checked();
        if(data)finish(data);
      };
      try{document.body.append(dialog);dialog.showModal()}catch{finish()}
    });
  }
  return {mount,reset,invalidate,review,render,get enabled(){return enabled},get revision(){return revision}};
}
