import {readCsv} from '../public/agent-csv.js';
export {readCsv};

export function safeCsv(text) {
  return readCsv(text).map(r=>r.map(c=>{
    // Protect spreadsheet apps against untrusted formulas; preserve bare negative numbers.
    if(/^[\s\uFEFF]*[=+@-]|^[\t\r\n]/u.test(c)&&!(/^-\d+(?:\.\d+)?$/u.test(c)))c="'"+c;
    return '"'+c.replaceAll('"','""')+'"';
  }).join(',')).join('\r\n')+'\r\n';
}

// Row counts are parsed locally; never inferred from a model's prose.
export function csvReceipt(output,input) {
  const after=readCsv(output);
  let before;
  if(typeof input==='string')try{before=readCsv(input);}catch{}
  return {after:after.length-1,before:before?before.length-1:null,columns:after[0].length};
}
