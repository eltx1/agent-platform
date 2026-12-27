// Match the entire instruction, including an explicit number-only constraint.
// This is deliberately stricter than arithmeticOnly (a browser routing hint).
// In particular NFKC would turn the superscript in 2² into an extra digit.
const request=/^(?:(?:calculate|compute|evaluate|what is|احسب(?: لي|لي)?|كام|كم يساوي)[ \t]*[:：]?[ \t]*)?([0-9٠-٩۰-۹()+×÷*/− \t-]+?)(?:[.,،?؟][ \t]*|[ \t]+)(?:return (?:only the (?:number|result)|the (?:number|result) only)|(?:الناتج|الرقم|النتيجة) (?:فقط|بس))[.!]?$/iu;
const digits=text=>text.replace(/[٠-٩۰-۹]/g,c=>String(c.charCodeAt(0)&15)).replaceAll('−','-');

// Parse a bounded integer grammar, with precedence and explicit parentheses.
// Division must be exact at each step. Never evaluate a caller's script.
export function integerResult(title){
  if(typeof title!=='string'||title.length>180)return;
  const expression=request.exec(title.trim())?.[1];
  if(!expression)return;
  const tokens=digits(expression).match(/[0-9]+|[^ \t]/g);
  if(!tokens||tokens.length>65)return;
  let pos=0,operations=0;
  function factor(depth){
    const item=tokens[pos++];
    if(item==='('){
      if(depth>=8)throw Error();
      const value=sum(depth+1);
      if(tokens[pos++]!==')')throw Error();
      return value;
    }
    if(!/^(?:0|[1-9][0-9]{0,23})$/.test(item))throw Error();
    return BigInt(item);
  }
  function product(depth){
    let value=factor(depth);
    while(['*','×','/','÷'].includes(tokens[pos])){
      const op=tokens[pos++],right=factor(depth);
      operations++;
      if(op==='*'||op==='×')value*=right;
      else{
        if(!right||value%right!==0n)throw Error();
        value/=right;
      }
    }
    return value;
  }
  function sum(depth){
    const negative=tokens[pos]==='-';
    if(negative)pos++;
    let value=product(depth);
    if(negative)value=-value;
    while(tokens[pos]==='+'||tokens[pos]==='-'){
      const op=tokens[pos++],right=product(depth);
      operations++;
      value=op==='+'?value+right:value-right;
    }
    return value;
  }
  try{
    const result=String(sum(0));
    if(pos===tokens.length&&operations>0&&result.length<=64)return result;
  }catch{/* Ambiguous or unsupported arithmetic needs the normal review. */}
}

// A refusal, a failed turn or a deliverable with additional text is not an
// integer candidate. Preserve a correct answer in its original numeral script.
export function checkInteger(title,raw){
  if(typeof raw!=='string'||raw.length>128)return;
  const candidate=raw.trim();
  if(!/^[−-]?[0-9٠-٩۰-۹]{1,64}$/u.test(candidate))return;
  const expected=integerResult(title);
  if(expected!==undefined)return digits(candidate)===expected?candidate:expected;
}
