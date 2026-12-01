package app.fitmind.stylist;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(PinningPlugin.class);
        super.onCreate(savedInstanceState);
        // Trust the paired PC's self-signed certificate — and nothing else.
        this.bridge.setWebViewClient(new PinnedWebViewClient(this.bridge));
    }
}
