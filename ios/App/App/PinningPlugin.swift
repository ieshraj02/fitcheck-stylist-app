import Capacitor
import Foundation

/// Where the paired PC's host and public-key pin are kept (app-private storage; one PC at a time).
enum PinStore {
    private static let key = "fitmind_pins"

    static func pin(for host: String) -> String? {
        (UserDefaults.standard.dictionary(forKey: key) as? [String: String])?[host]
    }

    static func set(host: String, pin: String) {
        UserDefaults.standard.set([host: pin], forKey: key)
    }

    static func clear() {
        UserDefaults.standard.removeObject(forKey: key)
    }

    /// Same form as JavaScript's `new URL(origin).host`: "192.168.1.5:8443", "[fe80::1]:8443".
    static func hostKey(host: String, port: Int) -> String {
        let h = host.contains(":") && !host.hasPrefix("[") ? "[\(host)]" : host
        return port == 443 || port == 0 ? h : "\(h):\(port)"
    }
}

/// JavaScript side: client/src/data/sync.ts (`Pinning.setPin`, `Pinning.clear`).
@objc(PinningPlugin)
public class PinningPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "PinningPlugin"
    public let jsName = "Pinning"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "setPin", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "clear", returnType: CAPPluginReturnPromise),
    ]

    @objc func setPin(_ call: CAPPluginCall) {
        guard let host = call.getString("host"), let pin = call.getString("pin"),
              pin.range(of: "^[A-Za-z0-9_-]{43}$", options: .regularExpression) != nil,
              host.range(of: "^[A-Za-z0-9.\\-:\\[\\]]{1,100}$", options: .regularExpression) != nil
        else {
            call.reject("Invalid pin")
            return
        }
        PinStore.set(host: host, pin: pin)
        call.resolve()
    }

    @objc func clear(_ call: CAPPluginCall) {
        PinStore.clear()
        call.resolve()
    }
}
