import Capacitor
import CryptoKit
import Security
import WebKit

/// The app's main screen: Capacitor's web view, plus certificate pinning for the user's own PC.
///
/// The PC serves FITMIND over HTTPS with a self-signed certificate. Its QR code carries the
/// SHA-256 of the certificate's public key (SPKI). A certificate that iOS wouldn't normally trust
/// is accepted ONLY when the host is the paired PC and its public key matches that pin exactly.
/// Everything else gets iOS's normal checks. (Android does the same in PinnedWebViewClient.java.)
class PinnedBridgeViewController: CAPBridgeViewController {
    private var pinning: PinningNavigationDelegate?

    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(PinningPlugin())
        guard let webView = webView else { return }
        let delegate = PinningNavigationDelegate(inner: webView.navigationDelegate)
        pinning = delegate // web views hold their delegate weakly
        webView.navigationDelegate = delegate
    }
}

/// Answers TLS challenges; every other navigation event goes to Capacitor's own delegate unchanged.
final class PinningNavigationDelegate: NSObject, WKNavigationDelegate {
    private weak var inner: WKNavigationDelegate?

    init(inner: WKNavigationDelegate?) { self.inner = inner }

    override func responds(to selector: Selector!) -> Bool {
        super.responds(to: selector) || (inner?.responds(to: selector) ?? false)
    }

    override func forwardingTarget(for selector: Selector!) -> Any? {
        inner?.responds(to: selector) == true ? inner : nil
    }

    func webView(
        _ webView: WKWebView,
        didReceive challenge: URLAuthenticationChallenge,
        completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void
    ) {
        let space = challenge.protectionSpace
        guard space.authenticationMethod == NSURLAuthenticationMethodServerTrust, let trust = space.serverTrust else {
            completionHandler(.performDefaultHandling, nil)
            return
        }
        if let pinned = PinStore.pin(for: PinStore.hostKey(host: space.host, port: space.port)),
           let actual = spkiPin(trust), actual == pinned {
            completionHandler(.useCredential, URLCredential(trust: trust))
        } else {
            completionHandler(.performDefaultHandling, nil) // normal iOS validation
        }
    }

    /// base64url(SHA-256(SubjectPublicKeyInfo)) of the server's certificate — the same value the PC puts in its QR code.
    private func spkiPin(_ trust: SecTrust) -> String? {
        guard let cert = (SecTrustCopyCertificateChain(trust) as? [SecCertificate])?.first,
              let key = SecCertificateCopyKey(cert),
              let attrs = SecKeyCopyAttributes(key) as? [CFString: Any],
              attrs[kSecAttrKeyType] as? String == (kSecAttrKeyTypeECSECPrimeRandom as String),
              attrs[kSecAttrKeySizeInBits] as? Int == 256,
              let raw = SecKeyCopyExternalRepresentation(key, nil) as Data?
        else { return nil } // FITMIND PCs use P-256 keys; anything else is not our PC
        // iOS gives the bare EC point; SPKI = this fixed P-256 header + the point.
        let header = Data([0x30, 0x59, 0x30, 0x13, 0x06, 0x07, 0x2A, 0x86, 0x48, 0xCE, 0x3D, 0x02, 0x01,
                           0x06, 0x08, 0x2A, 0x86, 0x48, 0xCE, 0x3D, 0x03, 0x01, 0x07, 0x03, 0x42, 0x00])
        let digest = Data(SHA256.hash(data: header + raw))
        return digest.base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }
}
