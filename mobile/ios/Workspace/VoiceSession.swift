import UIKit
import AVFoundation
import Speech
import WebKit

// All capture and playback belong to one foreground, first-party call.
final class VoiceSession: NSObject, WKScriptMessageHandlerWithReply, AVSpeechSynthesizerDelegate {
    weak var web: WKWebView?
    let origin: URL
    private var recognition: SFSpeechRecognitionTask?
    private var recognizer: SFSpeechRecognizer?
    private var request: SFSpeechAudioBufferRecognitionRequest?
    private var engine: AVAudioEngine?
    private var timeout: Timer?
    private var speaker = AVSpeechSynthesizer()
    private var utterance: AVSpeechUtterance?
    private var reply: ((Any?, String?) -> Void)?
    private var turn = UUID()
    private var callID: String?

    init(_ origin: URL) {
        self.origin = origin
        super.init()
        speaker.delegate = self
        NotificationCenter.default.addObserver(self, selector: #selector(stop),
            name: UIApplication.didEnterBackgroundNotification, object: nil)
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        let source = message.frameInfo.securityOrigin
        guard message.frameInfo.isMainFrame, message.webView === web,
              let url = web?.url, url.scheme == "https", url.host?.lowercased() == origin.host?.lowercased(),
              url.path == "/" || url.path.isEmpty, (url.port ?? 443) == (origin.port ?? 443),
              source.protocol == "https", source.host.lowercased() == origin.host?.lowercased(),
              (source.port == 0 ? 443 : source.port) == (origin.port ?? 443),
              let input = message.body as? [String:String], let action = input["action"],
              let id = input["id"], !id.isEmpty, id.count <= 60 else {
            replyHandler(nil, "Unavailable")
            return
        }
        if action == "stop" {
            if callID == id { stop() }
            replyHandler(["event":"stopped"], nil)
            return
        }
        stop()
        guard UIApplication.shared.applicationState == .active else { replyHandler(nil,"Inactive"); return }
        reply = replyHandler
        callID = id
        guard let language = input["lang"], ["ar-EG","ar-SA","ar-AE","ar-JO","en-US","en-GB"].contains(language)
            else { finish("unavailable"); return }
        let token = turn
        if action == "listen" {
            SFSpeechRecognizer.requestAuthorization { [weak self] permission in
                DispatchQueue.main.async {
                    guard let self, self.turn == token else { return }
                    guard permission == .authorized else { self.finish("denied"); return }
                    AVAudioSession.sharedInstance().requestRecordPermission { [weak self] ok in
                        DispatchQueue.main.async {
                            guard let self, self.turn == token else { return }
                            if ok { self.listen(language, token) } else { self.finish("denied") }
                        }
                    }
                }
            }
        } else if action == "speak", let text = input["text"], !text.isEmpty, text.count <= 500 {
            let phrase = AVSpeechUtterance(string: text)
            guard let voice = AVSpeechSynthesisVoice(language: language) ??
                AVSpeechSynthesisVoice(language: language.hasPrefix("ar-") ? "ar-SA" : "en-US")
                else { finish("unavailable"); return }
            phrase.voice = voice
            utterance = phrase
            speaker.speak(phrase)
        } else { finish("error") }
    }

    private func listen(_ language: String, _ token: UUID) {
        guard UIApplication.shared.applicationState != .background,
              let recognizer = SFSpeechRecognizer(locale: Locale(identifier: language)),
              recognizer.isAvailable else { finish("unavailable"); return }
        self.recognizer = recognizer
        let audio = AVAudioSession.sharedInstance()
        do {
            try audio.setCategory(.playAndRecord, mode: .voiceChat, options: [.defaultToSpeaker, .allowBluetooth])
            try audio.setActive(true)
            let audioEngine = AVAudioEngine()
            let input = audioEngine.inputNode
            let format = input.outputFormat(forBus: 0)
            guard format.channelCount > 0, format.sampleRate > 0 else { finish("error"); return }
            let capture = SFSpeechAudioBufferRecognitionRequest()
            capture.shouldReportPartialResults = true
            request = capture
            input.installTap(onBus: 0, bufferSize: 1024, format: format) { buffer, _ in capture.append(buffer) }
            engine = audioEngine
            recognition = recognizer.recognitionTask(with: capture) { [weak self] result, error in
                DispatchQueue.main.async {
                    guard let self, self.turn == token else { return }
                    if let value = result?.bestTranscription.formattedString, !value.isEmpty {
                        self.timeout?.invalidate()
                        if result?.isFinal == true { self.finish("done", value) }
                        else {
                            self.timeout = Timer.scheduledTimer(withTimeInterval: 1.2, repeats: false) { [weak self] _ in
                                guard self?.turn == token else { return }
                                self?.finish("done",value)
                            }
                        }
                    } else if error != nil { self.finish("error") }
                }
            }
            audioEngine.prepare()
            try audioEngine.start()
            timeout = Timer.scheduledTimer(withTimeInterval: 15, repeats: false) { [weak self] _ in
                if self?.turn == token { self?.finish("silence") }
            }
        } catch { finish("error") }
    }

    func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish phrase: AVSpeechUtterance) {
        DispatchQueue.main.async { [weak self] in
            if self?.utterance === phrase { self?.finish("done") }
        }
    }

    private func finish(_ event: String, _ text: String = "") {
        turn = UUID()
        let callback = reply
        reply = nil
        callID = nil
        timeout?.invalidate()
        timeout = nil
        if let engine {
            engine.stop()
            engine.inputNode.removeTap(onBus: 0)
        }
        engine = nil
        request?.endAudio()
        request = nil
        recognition?.cancel()
        recognition = nil
        if recognizer != nil {
            try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        }
        recognizer = nil
        var response = ["event":event, "text":text]
        if event == "done", let language = utterance?.voice?.language {
            response["playbackLocale"] = language
        }
        utterance = nil
        if speaker.isSpeaking { speaker.stopSpeaking(at: .immediate) }
        callback?(response, nil)
    }

    @objc func stop() { finish("stopped") }
}
