package net.lordai.mobile;

import android.speech.tts.*;
import java.io.InputStream;

// The emulator may lack language packs. Stream a generated spoken fixture
// through Android's own synthesis queue, waiting for onDone in the WebView.
public class EmulatorSpeech extends TextToSpeechService {
    protected int onIsLanguageAvailable(String l,String c,String v) { return TextToSpeech.LANG_COUNTRY_AVAILABLE; }
    protected int onLoadLanguage(String l,String c,String v) { return onIsLanguageAvailable(l,c,v); }
    protected String[] onGetLanguage() { return new String[]{"eng","USA",""}; }
    protected void onStop() {}
    protected void onSynthesizeText(SynthesisRequest r,SynthesisCallback cb) {
        try (InputStream pcm = getResources().openRawResource(R.raw.running)) {
            if (!"running".contentEquals(r.getCharSequenceText())) throw new IllegalArgumentException();
            cb.start(22050,android.media.AudioFormat.ENCODING_PCM_16BIT,1);
            byte[] bytes = new byte[cb.getMaxBufferSize()];
            int n, total = 0;
            while ((n = pcm.read(bytes)) > 0) {
                if (cb.audioAvailable(bytes,0,n) != TextToSpeech.SUCCESS) throw new IllegalStateException();
                total += n;
            }
            if (total < 4096) throw new IllegalStateException();
            try (java.io.DataOutputStream proof = new java.io.DataOutputStream(openFileOutput("playback",MODE_PRIVATE))) { proof.writeInt(total); }
            android.util.Log.i("LordProbe","Virtual output bytes " + total);
            cb.done();
        } catch(Exception e) {
            android.util.Log.e("LordProbe","Virtual speech failed",e);
            cb.error();
        }
    }
}
