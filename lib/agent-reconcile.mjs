import {readCsv, safeCsv} from './agent-csv.mjs';

function reject(code) {
  throw Object.assign(new Error(code), {code, status:code==='csv_limit'?413:400});
}

// Keep all arithmetic in fixed-point units, including sub-cent ad revenue.
// Reject unsupported precision instead of rounding either report.
const precision=12;
function units(raw) {
  const value=raw.trim()
    .replace(/[٠-٩۰-۹]/gu, digit=>String(digit.charCodeAt(0)&15))
    .replaceAll('٫','.').replaceAll('٬',',').replaceAll('−','-');
  if(value.length>64)reject('invalid_amount');
  const match=/^([+-]?)(\d+|\d{1,3}(?:,\d{3})+)?(?:\.(\d+))?$/.exec(value);
  if(!match||(!match[2]&&!match[3]))reject('invalid_amount');
  const [,sign,integer='',fraction='']=match;
  if(fraction.length>precision)reject('invalid_amount');
  const n=BigInt(integer.replaceAll(',','')+fraction.padEnd(precision,'0'));
  return sign==='-'?-n:n;
}

function decimal(n) {
  const digits=(n<0n?-n:n).toString().padStart(precision+1,'0');
  const fraction=digits.slice(-precision).replace(/0+$/,'');
  return (n<0n?'-':'')+digits.slice(0,-precision)+(fraction?'.'+fraction:'');
}

function aggregate(text,key,amount) {
  if(typeof text!=='string'||!text.isWellFormed()||/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/u.test(text))reject('invalid_csv');
  if(Buffer.byteLength(text)>24000)reject('csv_limit');
  let rows;
  try {rows=readCsv(text);} catch {reject('invalid_csv');}
  const headers=rows.shift().map(value=>value.trim());
  const keyIndex=headers.indexOf(key),amountIndex=headers.indexOf(amount);
  if(keyIndex<0||amountIndex<0||new Set(headers.map(h=>h.toLowerCase())).size!==headers.length)reject('invalid_columns');
  const groups=new Map();
  let total=0n;
  for(const row of rows) {
    const id=row[keyIndex].trim();
    if(!id)reject('invalid_key');
    const value=units(row[amountIndex]);
    const group=groups.get(id)??{rows:0,total:0n};
    group.rows++;
    group.total+=value;
    groups.set(id,group);
    total+=value;
  }
  return {groups,total,rows:rows.length};
}

const reasons={leftOnly:'left_only',rightOnly:'right_only',changed:'amount_changed',matched:'matched'};

export function reconcileCsv(leftText,rightText,selection) {
  if(typeof selection?.key!=='string'||typeof selection?.amount!=='string')reject('invalid_columns');
  const key=selection.key.trim(),amount=selection.amount.trim();
  if(!key||!amount||key===amount)reject('invalid_columns');
  const left=aggregate(leftText,key,amount);
  const right=aggregate(rightText,key,amount);
  const ids=new Set([...left.groups.keys(),...right.groups.keys()]);
  const summary={
    key,amount,leftTotal:decimal(left.total),rightTotal:decimal(right.total),
    delta:decimal(right.total-left.total),leftRows:left.rows,rightRows:right.rows,
    keys:ids.size,matched:0,changed:0,leftOnly:0,rightOnly:0,duplicates:0
  };
  const lines=['key,left_rows,right_rows,left_total,right_total,delta,reason'];
  for(const id of ids) {
    const a=left.groups.get(id),b=right.groups.get(id);
    const delta=(b?.total??0n)-(a?.total??0n);
    const bucket=!a?'rightOnly':!b?'leftOnly':delta!==0n?'changed':'matched';
    summary[bucket]++;
    if(a?.rows>1||b?.rows>1)summary.duplicates++;
    // Missing totals stay empty so zero-valued records remain distinguishable.
    lines.push(['"'+id.replaceAll('"','""')+'"',a?.rows??0,b?.rows??0,
      a?decimal(a.total):'',b?decimal(b.total):'',decimal(delta),reasons[bucket]].join(','));
  }
  const result=safeCsv(lines.join('\n'));
  if(result.length>64000)reject('csv_limit');
  return {result,summary};
}
