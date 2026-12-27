package net.lordai.mobile;

import android.content.Intent;
import android.media.*;
import android.os.Bundle;
import android.speech.*;
import java.util.ArrayList;
import java.util.List;

// Disposable AVD only. Capture a real virtual microphone buffer, discard the
// samples, then supply a deterministic transcript without a cloud recognizer.
public class EmulatorMic extends RecognitionService {
    protected void onStartListening(Intent request, Callback cb) {
        new Thread(() -> {
            AudioRecord mic = null;
            try {
                int format = AudioFormat.ENCODING_PCM_16BIT, channels = AudioFormat.CHANNEL_IN_MONO;
                int size = AudioRecord.getMinBufferSize(16000,channels,format);
                if (size <= 0) throw new IllegalStateException();
                mic = new AudioRecord(MediaRecorder.AudioSource.MIC,16000,channels,format,Math.max(6400,size));
                mic.startRecording();
                int count = mic.read(new short[1600],0,1600);
                if (count != 1600) throw new IllegalStateException();
                mic.stop();
                try (java.io.DataOutputStream proof = new java.io.DataOutputStream(openFileOutput("capture",MODE_PRIVATE))) { proof.writeInt(count); }
                android.util.Log.i("LordProbe","Virtual input frames " + count);
                // Verify the playback head independently of the installed TTS
                // package. Then deliver the transcript to the production TTS path.
                byte[] samples;
                try (java.io.InputStream stream = getResources().openRawResource(R.raw.running)) {
                    samples = stream.readAllBytes();
                }
                AudioTrack track = new AudioTrack(AudioManager.STREAM_MUSIC, 22050, AudioFormat.CHANNEL_OUT_MONO,
                    format, samples.length, AudioTrack.MODE_STATIC);
                try {
                    if (track.write(samples,0,samples.length) != samples.length) throw new IllegalStateException();
                    track.play();
                    for (int i=0; i<60 && track.getPlaybackHeadPosition()<2048; i++) Thread.sleep(50);
                    int frames = track.getPlaybackHeadPosition();
                    if (frames<2048) throw new IllegalStateException();
                    try (java.io.DataOutputStream proof = new java.io.DataOutputStream(openFileOutput("playback",MODE_PRIVATE))) {
                        proof.writeInt(frames);
                    }
                    track.stop();
                } finally { track.release(); }
                Bundle result = new Bundle();
                result.putStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION,new ArrayList<>(List.of("status")));
                cb.results(result);
            } catch(Exception e) {
                android.util.Log.e("LordProbe","Virtual microphone failed",e);
                try { cb.error(SpeechRecognizer.ERROR_AUDIO); } catch(Exception ignored) {}
            } finally {
                if (mic != null) mic.release();
            }
        }).start();
    }
    protected void onStopListening(Callback cb) {}
    protected void onCancel(Callback cb) {}
}
