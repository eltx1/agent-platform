// Talk uses 200 ms at 24 kHz, mono PCM16 LE. Video requests two separate
// channels at 16 kHz to avoid destructive downmix before polarity checks.
// Never forward idle microphone samples to the page.
class TalkFrames extends AudioWorkletProcessor {
  constructor(options){
    super();
    this.frame=new Int16Array(4800);
    if(options?.processorOptions?.videoStereo)this.right=new Int16Array(4800);
    this.index=0;
    this.port.onmessage=e=>{
      // Keep partial video blocks during media buffering. Paused microphone
      // input, by contrast, is always discarded and can never be flushed.
      if(this.right&&e.data==='wait'){this.active=false;return}
      if(this.right&&e.data==='finish'){
        this.active=false;
        const last=[this.frame.slice(0,this.index).buffer,this.right.slice(0,this.index).buffer];
        this.port.postMessage({last},last);
        this.index=0;
        return;
      }
      this.active=e.data===true;
      if(!this.right||!this.active)this.index=0;
    };
  }
  process(inputs){
    const samples=inputs[0]?.[0];
    if(this.active&&samples){
      for(let i=0;i<samples.length;i++){
        const v=samples[i];
        if(this.right){
          const other=inputs[0][1]?.[i]??v;
          this.right[this.index]=Math.max(-32768,Math.min(32767,Math.round(other*32768)));
        }
        this.frame[this.index++]=Math.max(-32768,Math.min(32767,Math.round(v*32768)));
        if(this.index===this.frame.length){
          if(this.right){
            const pair=[this.frame.buffer,this.right.buffer];
            this.port.postMessage(pair,pair);
            this.right=new Int16Array(4800);
          }else this.port.postMessage(this.frame.buffer,[this.frame.buffer]);
          this.index=0;
          this.frame=new Int16Array(4800);
        }
      }
    }
    return true;
  }
}
registerProcessor('talk-frames',TalkFrames);
