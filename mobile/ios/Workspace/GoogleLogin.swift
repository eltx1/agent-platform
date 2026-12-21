import GoogleSignIn
import UIKit
import WebKit

// Only the original top-level document receives a result. The Lord server
// verifies the Google signature, audience, presenter and single-use nonce.
final class GoogleLogin: NSObject, WKScriptMessageHandlerWithReply {
    private let origin: URL
    private let client: String
    private weak var host: UIViewController?
    weak var web: WKWebView?
    private var turn: UUID?
    private var document: URL?
    private var reply: ((Any?, String?) -> Void)?

    init?(_ origin: URL, host: UIViewController) {
        guard let client = Bundle.main.object(forInfoDictionaryKey: "GIDClientID") as? String,
              !client.isEmpty else { return nil }
        self.origin = origin
        self.client = client
        self.host = host
        super.init()
    }

    func cancel() {
        let complete = reply
        reply = nil
        document = nil
        turn = nil
        complete?(nil, "cancelled")
    }

    func checkNavigation() {
        if turn != nil && web?.url != document { cancel() }
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        let source = message.frameInfo.securityOrigin
        guard turn == nil, message.name == "LordGoogle", message.frameInfo.isMainFrame,
              let web, message.webView === web, let url = web.url,
              url.scheme == "https", url.user == nil, url.password == nil,
              url.host?.lowercased() == origin.host?.lowercased(), (url.port ?? 443) == (origin.port ?? 443),
              url.path == "/" || url.path.isEmpty,
              source.protocol == "https", source.host.lowercased() == origin.host?.lowercased(),
              (source.port == 0 ? 443 : source.port) == (origin.port ?? 443),
              let host, host.viewIfLoaded?.window != nil, host.presentedViewController == nil,
              UIApplication.shared.applicationState == .active,
              let raw = message.body as? String, raw.utf8.count <= 512,
              let input = try? JSONDecoder().decode([String: String].self, from: Data(raw.utf8)),
              input.count == 2, let server = input["clientId"], let nonce = input["nonce"],
              server.range(of: #"^[0-9]{5,24}(-[A-Za-z0-9_-]{8,160})?\.apps\.googleusercontent\.com\z"#,
                           options: .regularExpression) != nil,
              server.prefix(while: { $0.isNumber }) == client.prefix(while: { $0.isNumber }),
              nonce.range(of: #"^(login_[a-zA-Z0-9_-]{43}|link_[a-f0-9]{64})\z"#, options: .regularExpression) != nil
        else { replyHandler(nil, "unavailable"); return }

        let id = UUID()
        turn = id
        document = url
        reply = replyHandler
        DispatchQueue.main.asyncAfter(deadline: .now() + 120) { [weak self] in
            if self?.turn == id { self?.cancel() }
        }
        let sdk = GIDSignIn.sharedInstance
        sdk.configuration = GIDConfiguration(clientID: client, serverClientID: server)
        sdk.signIn(withPresenting: host, hint: nil, additionalScopes: nil, nonce: nonce) { [weak self] result, error in
            let token = result?.user.idToken?.tokenString
            // The Lord session cookie is the only local session we need.
            sdk.signOut()
            guard let self, self.turn == id else { return }
            self.checkNavigation()
            guard let complete = self.reply else { return }
            self.reply = nil
            self.document = nil
            self.turn = nil
            var response = ["nonce": nonce]
            if let token, error == nil, token.utf8.count <= 12000,
               token.range(of: #"^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\z"#,
                           options: .regularExpression) != nil {
                response["credential"] = token
            } else {
                response["error"] = (error as NSError?)?.code == -5 ? "cancelled" : "unavailable"
            }
            guard let data = try? JSONEncoder().encode(response) else { complete(nil, "unavailable"); return }
            complete(String(decoding: data, as: UTF8.self), nil)
        }
    }
}
