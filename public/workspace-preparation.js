// Retry only the broker's explicit transient deferral, never a generic
// failure or privacy/resource denial. The second attempt cannot reschedule.
export function retryPreparation(reply,{retried,eligible,run,schedule=setTimeout,random=Math.random}){
  if(retried||reply?.ready!==false||reply.retry!==true||!eligible())return;
  schedule(()=>{
    if(eligible())run();
  },8000+Math.floor(random()*4000));
}
