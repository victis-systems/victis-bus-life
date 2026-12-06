package systems.victis.buslife;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * Downloads a timetable .zip straight from a transit agency's website (or the
 * agency list from MobilityData's page on github.com) into
 * the app's cache folder, so the page can read it back with no browser
 * download limits (many agency sites don't allow browser downloads).
 *
 * download({ url }) -> { path, size }, with "progress" events { done, total }
 * remove({ path })  -> deletes a file this plugin made
 *
 * Runs only when the person taps Download or "Update the list now"; Bus Life
 * never goes online by itself. Nothing is sent but the request itself: no
 * cookies, no account, a plain user agent. http:// addresses are fetched as
 * https://, because plain http is not allowed in this app.
 */
@CapacitorPlugin(name = "VictisDownload")
public class DownloadPlugin extends Plugin {

    private static final long MAX_BYTES = 600L * 1024 * 1024;
    private static final int MAX_REDIRECTS = 8;
    private static final String PREFIX = "timetable-";

    @PluginMethod
    public void download(PluginCall call) {
        final String url = call.getString("url");
        if (url == null || !(url.startsWith("https://") || url.startsWith("http://"))) {
            call.reject("Bad address");
            return;
        }
        new Thread(() -> {
            File out = null;
            try {
                out = File.createTempFile(PREFIX, ".zip", getContext().getCacheDir());
                // Plain http:// is not allowed in this app. Many agencies that
                // list an http:// address also serve it over https://, so try
                // that; if it fails, the page offers the phone's browser.
                fetch(url.startsWith("http://") ? "https://" + url.substring(7) : url, out);
                JSObject r = new JSObject();
                r.put("path", out.getAbsolutePath());
                r.put("size", out.length());
                call.resolve(r);
            } catch (Exception e) {
                if (out != null) {
                    //noinspection ResultOfMethodCallIgnored
                    out.delete();
                }
                String msg = e.getMessage();
                call.reject(msg == null || msg.isEmpty() ? "Download failed" : msg);
            }
        }, "bus-life-download").start();
    }

    private void fetch(String address, File out) throws IOException {
        URL u = new URL(address);
        HttpURLConnection c = null;
        try {
            int redirects = 0;
            while (true) {
                c = (HttpURLConnection) u.openConnection();
                c.setInstanceFollowRedirects(false);
                c.setUseCaches(false);
                c.setConnectTimeout(20000);
                c.setReadTimeout(60000);
                c.setRequestProperty("User-Agent", "BusLife/1.0 (Android)");
                c.setRequestProperty("Accept", "application/zip, application/octet-stream, */*");
                int code = c.getResponseCode();
                if (code >= 300 && code < 400 && code != 304) {
                    String loc = c.getHeaderField("Location");
                    c.disconnect();
                    c = null;
                    if (loc == null || ++redirects > MAX_REDIRECTS) throw new IOException("Too many redirects");
                    u = new URL(u, loc);
                    if (!"https".equals(u.getProtocol())) throw new IOException("Bad redirect");
                    continue;
                }
                if (code != 200) throw new IOException("HTTP " + code);
                break;
            }
            long total = c.getContentLengthLong();
            if (total > MAX_BYTES) throw new IOException("Too big");
            long done = 0;
            long lastEmit = 0;
            try (InputStream in = new BufferedInputStream(c.getInputStream());
                 OutputStream os = new FileOutputStream(out, false)) {
                byte[] buf = new byte[1 << 16];
                int n;
                while ((n = in.read(buf)) > 0) {
                    os.write(buf, 0, n);
                    done += n;
                    if (done > MAX_BYTES) throw new IOException("Too big");
                    long now = System.currentTimeMillis();
                    if (now - lastEmit > 200) {
                        lastEmit = now;
                        JSObject p = new JSObject();
                        p.put("done", done);
                        p.put("total", total > 0 ? total : 0);
                        notifyListeners("progress", p);
                    }
                }
            }
            if (total > 0 && done < total) throw new IOException("Download cut off");
        } finally {
            if (c != null) c.disconnect();
        }
    }

    @PluginMethod
    public void remove(PluginCall call) {
        String path = call.getString("path");
        if (path != null) {
            File f = new File(path);
            File parent = f.getParentFile();
            // Only ever delete this plugin's own files in the cache folder.
            if (parent != null && parent.equals(getContext().getCacheDir()) && f.getName().startsWith(PREFIX)) {
                //noinspection ResultOfMethodCallIgnored
                f.delete();
            }
        }
        call.resolve();
    }
}
