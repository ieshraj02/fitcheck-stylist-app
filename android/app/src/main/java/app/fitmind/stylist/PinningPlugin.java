package app.fitmind.stylist;

import android.content.Context;
import android.content.SharedPreferences;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Stores the paired PC's host and public-key pin in private app storage. */
@CapacitorPlugin(name = "Pinning")
public class PinningPlugin extends Plugin {
    private static final String PREFS = "fitmind_pins";

    static String pinFor(Context ctx, String host) {
        return ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("pin:" + host, null);
    }

    @PluginMethod
    public void setPin(PluginCall call) {
        String host = call.getString("host");
        String pin = call.getString("pin");
        if (host == null || pin == null || !pin.matches("^[A-Za-z0-9_-]{43}$") || !host.matches("^[A-Za-z0-9.\\-:\\[\\]]{1,100}$")) {
            call.reject("Invalid pin");
            return;
        }
        SharedPreferences.Editor e = getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit();
        e.clear(); // only one paired PC at a time
        e.putString("pin:" + host, pin);
        e.apply();
        call.resolve(new JSObject());
    }

    @PluginMethod
    public void clear(PluginCall call) {
        getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().clear().apply();
        call.resolve(new JSObject());
    }
}
