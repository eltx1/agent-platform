// 200 ms, mono, PCM16 LE. Never forward idle microphone samples to the page.
class TalkFrames extends AudioWorkletProcessor {
  constructor(){
    super();
    this.frame=new Int16Array(4800);
    this.index=0;
    this.port.onmessage=e=>{this.active=e.data===true;this.index=0};
  }
  process(inputs){
    const samples=inputs[0]?.[0];
    if(this.active&&samples){
      for(const v of samples){
        this.frame[this.index++]=Math.max(-32768,Math.min(32767,Math.round(v*32768)));
        if(this.index===this.frame.length){
          this.port.postMessage(this.frame.buffer,[this.frame.buffer]);
          this.index=0;
          this.frame=new Int16Array(4800);
        }
      }
    }
    return true;
  }
}
registerProcessor('talk-frames',TalkFrames);
