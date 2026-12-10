import SwiftUI
import WebKit
import GoogleMobileAds

@main struct WorkspaceApp: App {
    var body: some Scene {
        WindowGroup {
            if let value = Bundle.main.object(forInfoDictionaryKey: "WorkspaceOrigin") as? String,
               let url = URL(string: value), url.scheme == "https", url.host != nil,
               url.user == nil, url.password == nil {
                WorkspaceView(origin: url)
            } else {
                Text("Workspace origin is not configured.")
            }
        }
    }
}

struct WorkspaceView: UIViewRepresentable {
    let origin: URL
    func makeCoordinator() -> Coordinator { Coordinator(origin: origin) }
    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.applicationNameForUserAgent = "AgentPlatformIOS/1"
        let view = WKWebView(frame: .zero, configuration: config)
        MobileAds.shared.register(view)
        view.navigationDelegate = context.coordinator
        view.allowsBackForwardNavigationGestures = true
        view.load(URLRequest(url: origin))
        return view
    }
    func updateUIView(_ view: WKWebView, context: Context) {}
    final class Coordinator: NSObject, WKNavigationDelegate {
        let origin: URL
        init(origin: URL) { self.origin = origin }
        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                     decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            guard let url = action.request.url, url.scheme == "https" else {
                decisionHandler(.cancel)
                return
            }
            if action.targetFrame?.isMainFrame == false {
                decisionHandler(.allow)
                return
            }
            if url.host?.lowercased() == origin.host?.lowercased() && (url.port ?? 443) == (origin.port ?? 443) {
                decisionHandler(.allow)
            } else {
                decisionHandler(.cancel)
                if action.navigationType == .linkActivated { UIApplication.shared.open(url) }
            }
        }
    }
}
