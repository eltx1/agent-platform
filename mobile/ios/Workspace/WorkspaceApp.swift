import SwiftUI
import WebKit
import GoogleMobileAds
import GoogleSignIn

@main struct WorkspaceApp: App {
    var body: some Scene {
        WindowGroup {
            if let value = Bundle.main.object(forInfoDictionaryKey: "WorkspaceOrigin") as? String,
               let url = URL(string: value), url.scheme == "https", url.host != nil,
               url.user == nil, url.password == nil, url.query == nil, url.fragment == nil,
               url.path.isEmpty || url.path == "/" {
                WorkspaceView(origin: url)
                    .onOpenURL { callback in
                        if Bundle.main.object(forInfoDictionaryKey: "GIDClientID") != nil {
                            _ = GIDSignIn.sharedInstance.handle(callback)
                        }
                    }
            } else {
                Text("Workspace origin is not configured.")
            }
        }
    }
}

struct WorkspaceView: UIViewControllerRepresentable {
    let origin: URL
    func makeUIViewController(context: Context) -> WorkspaceController { WorkspaceController(origin) }
    func updateUIViewController(_ controller: WorkspaceController, context: Context) {}
    static func dismantleUIViewController(_ controller: WorkspaceController, coordinator: ()) {
        controller.stop()
    }
}

final class WorkspaceController: UIViewController, WKNavigationDelegate, WKScriptMessageHandler {
    private let origin: URL
    private var web: WKWebView!
    private lazy var voice = VoiceSession(origin)
    private lazy var google = GoogleLogin(origin, host: self)
    private var ads: NativeAds?
    private var urlObserver: NSKeyValueObservation?

    init(_ origin: URL) {
        self.origin = origin
        super.init(nibName: nil, bundle: nil)
    }
    required init?(coder: NSCoder) { fatalError("WorkspaceController requires a configured origin") }

    override func viewDidLoad() {
        super.viewDidLoad()
        let native = Bundle.main.object(forInfoDictionaryKey: "GADApplicationIdentifier") as? String != nil
        let config = WKWebViewConfiguration()
        config.applicationNameForUserAgent = (native ? "AgentPlatformIOS/2" : "AgentPlatformIOS/1") + " LordVoice/2"
        config.allowsInlineMediaPlayback = true
        if native { config.userContentController.add(self, name: "LordNativeAds") }
        config.userContentController.addScriptMessageHandler(voice, contentWorld: .page, name: "LordSpeech")
        if let google {
            config.userContentController.addScriptMessageHandler(google, contentWorld: .page, name: "LordGoogle")
        }
        web = WKWebView(frame: .zero, configuration: config)
        google?.web = web
        voice.web = web
        web.navigationDelegate = self
        web.allowsBackForwardNavigationGestures = true
        let rows = UIStackView(arrangedSubviews: [web])
        rows.axis = .vertical
        rows.alignment = .center
        rows.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(rows)
        let safe = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            rows.topAnchor.constraint(equalTo: safe.topAnchor),
            rows.leadingAnchor.constraint(equalTo: safe.leadingAnchor),
            rows.trailingAnchor.constraint(equalTo: safe.trailingAnchor),
            rows.bottomAnchor.constraint(equalTo: view.keyboardLayoutGuide.topAnchor),
            web.widthAnchor.constraint(equalTo: rows.widthAnchor)
        ])
        if native {
            ads = NativeAds(host: self, rows: rows) { [weak self] in
                guard let self, let url = self.web.url else { return false }
                return self.accepts(url) && (url.path.isEmpty || url.path == "/") && url.fragment == "social"
            }
        } else {
            MobileAds.shared.register(web)
        }
        urlObserver = web.observe(\.url, options: [.new]) { [weak self] _, _ in
            DispatchQueue.main.async {
                self?.google?.checkNavigation()
                self?.ads?.clearIfIneligible()
            }
        }
        web.load(URLRequest(url: origin))
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        ads?.layoutChanged()
    }

    func stop() {
        google?.cancel()
        web.configuration.userContentController.removeScriptMessageHandler(forName: "LordGoogle", contentWorld: .page)
        web.configuration.userContentController.removeScriptMessageHandler(forName: "LordNativeAds")
        voice.stop()
        web.configuration.userContentController.removeScriptMessageHandler(forName: "LordSpeech", contentWorld: .page)
        web.navigationDelegate = nil
        web.stopLoading()
        urlObserver = nil
        ads?.stop()
        ads = nil
    }

    private func accepts(_ url: URL) -> Bool {
        url.scheme == "https" && url.user == nil && url.password == nil &&
            url.host?.lowercased() == origin.host?.lowercased() && (url.port ?? 443) == (origin.port ?? 443)
    }

    func userContentController(_ userContentController: WKUserContentController,
                               didReceive message: WKScriptMessage) {
        let source = message.frameInfo.securityOrigin
        guard message.webView === web, message.name == "LordNativeAds", message.frameInfo.isMainFrame,
              source.protocol == "https", source.host.lowercased() == origin.host?.lowercased(),
              (source.port == 0 ? 443 : source.port) == (origin.port ?? 443),
              let url = web.url, accepts(url) else { return }
        ads?.receive(message.body as? String)
    }

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) { google?.cancel(); voice.stop(); ads?.clear() }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { google?.cancel(); voice.stop(); ads?.clear() }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url, url.scheme == "https" else {
            decisionHandler(.cancel)
            return
        }
        if action.targetFrame?.isMainFrame == false || accepts(url) {
            decisionHandler(.allow)
        } else {
            decisionHandler(.cancel)
            if action.navigationType == .linkActivated { UIApplication.shared.open(url) }
        }
    }
}
