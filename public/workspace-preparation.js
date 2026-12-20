// Retry only the broker's explicit transient deferral, never a generic
// failure or privacy/resource denial. The second attempt cannot reschedule.
export function retryPreparation(reply,{retried,eligible,run,schedule=setTimeout,random=Math.random}){
  if(retried||reply?.ready!==false||reply.retry!==true||!eligible())return;
  schedule(()=>{
    if(eligible())run();
  },8000+Math.floor(random()*4000));
}

// Selecting Chat is enough intent to start the user's private runtime.
// Give an immediate mic tap priority. This never sends the draft or a prompt.
export function composerWarmup(schedule=setTimeout,cancel=clearTimeout){
  let timer;
  function stop(){
    cancel(timer);
    timer=undefined;
  }
  return {
    stop,
    plan(eligible,run){
      stop();
      if(!eligible())return;
      timer=schedule(()=>{
        timer=undefined;
        if(eligible())run();
      },1400);
    }
  };
}
