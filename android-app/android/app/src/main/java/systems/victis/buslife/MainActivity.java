package systems.victis.buslife;

import android.os.Bundle;
import android.webkit.WebView;
import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // Bus Life's own downloader, used only when the person taps Download
        // or "Update the list now".
        registerPlugin(DownloadPlugin.class);
        super.onCreate(savedInstanceState);

        // Back button: the page decides (it closes a pop-up, goes back a
        // screen, or returns to the Stops tab). When it has nothing left to
        // close, the app goes to the background like a normal Android app,
        // keeping its place.
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                WebView webView = getBridge() != null ? getBridge().getWebView() : null;
                if (webView == null) {
                    moveTaskToBack(true);
                    return;
                }
                webView.evaluateJavascript(
                    "(function(){try{return window.__victisAndroidBack?window.__victisAndroidBack():false;}catch(e){return false;}})()",
                    (result) -> {
                        if (!"true".equals(result)) {
                            moveTaskToBack(true);
                        }
                    }
                );
            }
        });
    }
}
