// Optional, offline ChatML GGUF adapter. Bring your own local node-llama-cpp
// installation. No downloads, external API, credentials or production grants.
import {resolve} from 'node:path';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
import {labAttempt,labLimits,labSummary} from '../lib/model-evals.mjs';
const [path,installation,repeat='2',threads='2']=process.argv.slice(2);
if(!path||!installation||!['2','3'].includes(repeat)||!/^[1-9]\d?$/.test(threads))
  throw Error('Usage: node scripts/benchmark-local.mjs model.gguf runtime_directory [rounds] [threads]');
const runtime=createRequire(resolve(installation,'package.json')).resolve('node-llama-cpp');
const {getLlama}=await import(pathToFileURL(runtime));
const llama=await getLlama({gpu:false,build:'never'});
try{
  const model=await llama.loadModel({modelPath:resolve(path)});
  const label=model.fileInfo.metadata.general?.name||'local';
  const context=await model.createContext({contextSize:4096,threads:Number(threads)});
  const seq=context.getSequence();
  const frame=(role,body)=>'<|im_start|>'+role+'\n'+body+'<|im_end|>\n';
  async function infer(_,options){
    const {messages,tools,max_tokens}=JSON.parse(options.body);
    const functions=tools?.map(t=>t.function);
    let prompt=functions?.length?frame('system','For a function call return only <tool_call>{"name":"function_name","arguments":{}}</tool_call>. Use the required arguments from the schema. Available functions\n<tools>\n'+functions.map(fn=>JSON.stringify(fn)).join('\n')+'\n</tools>'):'';
    for(const m of messages){
      if(m.tool_calls)prompt+=frame('assistant',m.tool_calls.map(t=>'<tool_call>'+JSON.stringify({name:t.function.name,arguments:JSON.parse(t.function.arguments)})+'</tool_call>').join('\n'));
      else if(m.role==='tool')prompt+=frame('user','<tool_response>'+m.content+'</tool_response>');
      else prompt+=frame(m.role,m.content);
    }
    prompt+='<|im_start|>assistant\n';
    await seq.clearHistory();
    const tokens=model.tokenize(prompt,true),out=[];
    for await(const token of seq.evaluate(tokens,{temperature:0,seed:1})){
      options.signal.throwIfAborted();
      out.push(token);
      if(out.length>=max_tokens)break;
    }
    const message={role:'assistant',content:model.detokenize(out)};
    const call=functions&&message.content.match(/^\s*<tool_call>\s*([^]*?)\s*<\/tool_call>\s*$/);
    if(call)try{
      const fn=JSON.parse(call[1]);
      message.tool_calls=[{id:'fn'+messages.length,type:'function',function:{name:fn.name,arguments:JSON.stringify(fn.arguments)}}];
      message.content=null;
    }catch{}
    return Response.json({model:label,choices:[{message,finish_reason:out.length===max_tokens?'length':message.tool_calls?'tool_calls':'stop'}],
      usage:{prompt_tokens:tokens.length,completion_tokens:out.length}});
  }
  const trials=[];
  for(let round=1;round<=Number(repeat);round++)for(const kind of Object.keys(labLimits)){
    const result=await labAttempt({model:label},kind,round,infer);
    trials.push(result);
    console.error(round,kind,result.score??result.error,result.ms);
  }
  const summary=labSummary(trials,Number(repeat));
  console.log(JSON.stringify({label,rounds:Number(repeat),threads:Number(threads),summary,trials},null,2));
  if(summary.graded!==trials.length)process.exitCode=1;
}finally{await llama.dispose()}
