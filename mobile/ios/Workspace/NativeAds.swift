import UIKit
import GoogleMobileAds
import UserMessagingPlatform

// Reads a short-lived placement path from the first-party Social feed.
// No account keys, agent data or user content are passed to Google.
@MainActor
final class NativeAds: NSObject, BannerViewDelegate {
    private weak var host: UIViewController?
    private let rows: UIStackView
    private let social: () -> Bool
    private let privacy = UIButton(type: .system)
    private var checked = false
    private var needsForm = false
    private var presenting = false
    private var starting = false
    private var started = false
    private var typing = false
    private var active = UIApplication.shared.applicationState == .active
    private var unit: String?
    private var until: TimeInterval = 0
    private var nextAttempt: TimeInterval = 0
    private var expiry: DispatchWorkItem?
    private var banner: AdManagerBannerView?
    private var fits = false

    init(host: UIViewController, rows: UIStackView, social: @escaping () -> Bool) {
        self.host = host
        self.rows = rows
        self.social = social
        super.init()
        privacy.setTitle(Locale.preferredLanguages.first?.hasPrefix("ar") == true
                         ? "خصوصية الإعلانات" : "Ad privacy", for: .normal)
        privacy.addTarget(self, action: #selector(showPrivacy), for: .touchUpInside)
        privacy.heightAnchor.constraint(greaterThanOrEqualToConstant: 44).isActive = true
        let center = NotificationCenter.default
        center.addObserver(self, selector: #selector(resume), name: UIApplication.didBecomeActiveNotification, object: nil)
        center.addObserver(self, selector: #selector(pauseAds), name: UIApplication.willResignActiveNotification, object: nil)
        center.addObserver(self, selector: #selector(background), name: UIApplication.didEnterBackgroundNotification, object: nil)
        center.addObserver(self, selector: #selector(keyboardAppeared), name: UIResponder.keyboardWillShowNotification, object: nil)
        center.addObserver(self, selector: #selector(keyboardDisappeared), name: UIResponder.keyboardWillHideNotification, object: nil)
        Task { [weak self] in
            do {
                try await ConsentInformation.shared.requestConsentInfoUpdate(with: RequestParameters())
                self?.checked = true
                self?.needsForm = true
            } catch {
                self?.checked = false
            }
            self?.updatePrivacy()
            self?.reconcile()
        }
    }

    private func updatePrivacy() {
        if ConsentInformation.shared.privacyOptionsRequirementStatus == .required {
            if privacy.superview == nil { rows.addArrangedSubview(privacy) }
        } else {
            privacy.removeFromSuperview()
        }
    }

    @objc private func showPrivacy() {
        guard active, !presenting, privacy.superview != nil, let host else { return }
        remove()
        presenting = true
        Task { [weak self] in
            try? await ConsentForm.presentPrivacyOptionsForm(from: host)
            self?.presenting = false
            self?.updatePrivacy()
            self?.reconcile()
        }
    }

    func receive(_ message: String?) {
        guard let message, message.utf8.count <= 512,
              let payload = try? JSONSerialization.jsonObject(with: Data(message.utf8)) as? [String: Any],
              payload.count == 1 else { clear(); return }
        if payload["privacy"] as? Bool == true { showPrivacy(); return }
        guard social(), let path = payload["unit"] as? String, path.utf8.count <= 255,
              !path.split(separator: "/").contains(where: { $0 == "." || $0 == ".." }),
              path.range(of: #"\A/[1-9][0-9]{0,19}(?:,[1-9][0-9]{0,19})?(?:/[A-Za-z0-9_.-]{1,100}){1,10}\z"#,
                         options: .regularExpression) != nil else { clear(); return }
        let sample = Bundle.main.object(forInfoDictionaryKey: "GADApplicationIdentifier") as? String
                    == "ca-app-pub-3940256099942544~1458002511"
        if !sample && path.lowercased().hasPrefix("/21775744923/example/") { clear(); return }
        let next = sample ? "/21775744923/example/fixed-size-banner" : path
        if next != unit { remove() }
        unit = next
        until = ProcessInfo.processInfo.systemUptime + 75
        expiry?.cancel()
        let work = DispatchWorkItem { [weak self] in self?.clear() }
        expiry = work
        DispatchQueue.main.asyncAfter(deadline: .now() + 75, execute: work)
        reconcile()
    }

    private var available: Bool {
        active && fits && !typing && !presenting && unit != nil && host?.viewIfLoaded?.window != nil &&
            ProcessInfo.processInfo.systemUptime < until && social()
    }

    private func reconcile() {
        guard available, checked, let host else { remove(); return }
        if needsForm {
            needsForm = false
            presenting = true
            Task { [weak self] in
                do { try await ConsentForm.loadAndPresentIfRequired(from: host) }
                catch { self?.checked = false }
                self?.presenting = false
                self?.updatePrivacy()
                self?.reconcile()
            }
            return
        }
        guard ConsentInformation.shared.canRequestAds else { remove(); return }
        if !started {
            if starting { return }
            starting = true
            Task { [weak self] in
                _ = await MobileAds.shared.start()
                self?.started = true
                self?.reconcile()
            }
            return
        }
        guard banner == nil, ProcessInfo.processInfo.systemUptime >= nextAttempt else { return }
        let ad = AdManagerBannerView(adSize: AdSizeBanner)
        ad.rootViewController = host
        ad.adUnitID = unit
        ad.delegate = self
        banner = ad
        ad.load(AdManagerRequest())
    }

    func bannerViewDidReceiveAd(_ bannerView: BannerView) {
        guard bannerView === banner else { return }
        guard available && ConsentInformation.shared.canRequestAds else { remove(); return }
        guard bannerView.superview == nil else { return }
        // Let the WebView shrink into the remaining safe space. Never overlay it.
        rows.insertArrangedSubview(bannerView, at: 1)
        rows.spacing = 8
        NSLayoutConstraint.activate([
            bannerView.widthAnchor.constraint(equalToConstant: 320),
            bannerView.heightAnchor.constraint(equalToConstant: 50)
        ])
    }

    func bannerView(_ bannerView: BannerView, didFailToReceiveAdWithError error: Error) {
        guard bannerView === banner else { return }
        nextAttempt = ProcessInfo.processInfo.systemUptime + 60
        remove()
    }

    private func remove() {
        banner?.delegate = nil
        banner?.removeFromSuperview()
        banner = nil
    }
    func layoutChanged() {
        let enough = rows.bounds.width >= 320
        if enough != fits { fits = enough; reconcile() }
    }
    func clearIfIneligible() { if unit != nil && !social() { clear() } }
    func clear() { expiry?.cancel(); unit = nil; remove() }
    func stop() { NotificationCenter.default.removeObserver(self); active = false; host = nil; clear() }
    @objc private func background() { clear() }
    @objc private func resume() { active = true; reconcile() }
    @objc private func pauseAds() { active = false; remove() }
    @objc private func keyboardAppeared() { typing = true; remove() }
    @objc private func keyboardDisappeared() { typing = false; reconcile() }
}
