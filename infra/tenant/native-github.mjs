// Stdio MCP transport inside a single OpenClaw task. No OAuth credentials,
// arbitrary endpoints, shell, model client, tool loop or publishing authority.
import {createInterface} from 'node:readline';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
const tool={name:'repository',description:'Inspect the connected GitHub repository. list returns paths, read returns file content. stage takes path and complete new text, restoring discards pending edits. Changes require a separate human review. Never claim publication.',
  inputSchema:{type:'object',additionalProperties:false,required:['action'],properties:{
    action:{type:'string',enum:['list','read','stage','restore']},offset:{type:'integer',minimum:0},
    path:{type:'string',maxLength:300},content:{type:'string',maxLength:16000}}}};
export async function protocol(req,invoke){
  if(req?.jsonrpc!=='2.0'||req.id===undefined)return;
  const reply={jsonrpc:'2.0',id:req.id};
  if(req.method==='initialize')reply.result={protocolVersion:['2024-11-05','2025-03-26','2025-06-18','2025-11-25'].includes(req.params?.protocolVersion)?req.params.protocolVersion:'2025-06-18',
    capabilities:{tools:{}},serverInfo:{name:'lord-github',version:'1.0.0'}};
  else if(req.method==='ping')reply.result={};
  else if(req.method==='tools/list')reply.result={tools:[tool]};
  else if(req.method==='tools/call'&&req.params?.name===tool.name){
    try{
      const result=await invoke(req.params.arguments);
      reply.result={content:[{type:'text',text:JSON.stringify(result)}]};
    }catch{
      reply.result={isError:true,content:[{type:'text',text:'Repository operation unavailable. Check the selected path, file size and connection. No publication was made.'}]};
    }
  }else reply.error={code:-32601,message:'Unsupported method'};
  return reply;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const token=JSON.parse(readFileSync('/opt/lord/lord.json','utf8')).models.providers.pilot.apiKey;
  const [job,attempt]=process.argv.slice(2);
  const invoke=async args=>{
    const r=await fetch('http://lord-agent-proxy:8080/repository',{method:'POST',redirect:'error',signal:AbortSignal.timeout(35000),
      headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({job,attempt:Number(attempt),args})});
    if(!r.ok)throw Error();
    return r.json();
  };
  for await(const line of createInterface({input:process.stdin})){
    try{
      if(line.length>100000)continue;
      const result=await protocol(JSON.parse(line),invoke);
      if(result)process.stdout.write(JSON.stringify(result)+'\n');
    }catch{process.stdout.write('{"jsonrpc":"2.0","id":null,"error":{"code":-32700,"message":"Invalid JSON"}}\n')}
  }
}
