package app.fitmind.stylist;

import android.net.http.SslCertificate;
import android.net.http.SslError;
import android.os.Build;
import android.os.Bundle;
import android.webkit.SslErrorHandler;
import android.webkit.WebView;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeWebViewClient;
import java.io.ByteArrayInputStream;
import java.net.URL;
import java.security.MessageDigest;
import java.security.cert.CertificateFactory;
import java.security.cert.X509Certificate;
import android.util.Base64;

/**
 * Certificate pinning for the user's own PC.
 *
 * The PC serves FITMIND over HTTPS with a self-signed certificate. Its QR code
 * carries the SHA-256 of the certificate's public key (SPKI). A TLS error is
 * accepted ONLY when the host is the paired PC and the public key matches that
 * pin exactly; every other certificate problem is refused, as normal.
 */
public class PinnedWebViewClient extends BridgeWebViewClient {
    public PinnedWebViewClient(Bridge bridge) { super(bridge); }

    @Override
    public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
        try {
            String host = new URL(error.getUrl()).getAuthority();
            String pinned = PinningPlugin.pinFor(view.getContext(), host);
            if (pinned != null && pinned.equals(spkiPin(error.getCertificate()))) {
                handler.proceed();
                return;
            }
        } catch (Exception ignored) { /* fall through to cancel */ }
        handler.cancel();
    }

    static String spkiPin(SslCertificate cert) throws Exception {
        X509Certificate x509;
        if (Build.VERSION.SDK_INT >= 29) {
            x509 = cert.getX509Certificate();
        } else {
            Bundle b = SslCertificate.saveState(cert);
            byte[] der = b.getByteArray("x509-certificate");
            x509 = (X509Certificate) CertificateFactory.getInstance("X.509").generateCertificate(new ByteArrayInputStream(der));
        }
        if (x509 == null) return null;
        byte[] digest = MessageDigest.getInstance("SHA-256").digest(x509.getPublicKey().getEncoded());
        return Base64.encodeToString(digest, Base64.URL_SAFE | Base64.NO_PADDING | Base64.NO_WRAP);
    }
}
