package com.shayan.ytmusicnext

import android.Manifest
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.ServiceConnection
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.os.IBinder
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import org.json.JSONObject

class MainActivity : TauriActivity() {
    private var musicService: MusicService? = null
    private var webViewRef: WebView? = null
    private var serviceBound = false

    private val serviceConnection = object : ServiceConnection {
        override fun onServiceConnected(name: ComponentName?, service: IBinder?) {
            val binder = service as MusicService.LocalBinder
            musicService = binder.getService().also { svc ->
                svc.setListener(object : MusicService.Listener {
                    override fun onEvent(type: String, currentTime: Double, duration: Double, message: String) {
                        val payload = JSONObject().apply {
                            put("type", type)
                            put("currentTime", currentTime)
                            put("duration", duration)
                            if (message.isNotEmpty()) put("message", message)
                        }
                        webViewRef?.post {
                            webViewRef?.evaluateJavascript(
                                "window.__androidAudioEvent && window.__androidAudioEvent($payload);",
                                null
                            )
                        }
                    }
                })
            }
            serviceBound = true
        }

        override fun onServiceDisconnected(name: ComponentName?) {
            serviceBound = false
            musicService = null
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED
            ) {
                ActivityCompat.requestPermissions(
                    this,
                    arrayOf(Manifest.permission.POST_NOTIFICATIONS),
                    2001
                )
            }
        }
        val intent = Intent(this, MusicService::class.java)
        startService(intent)
        bindService(intent, serviceConnection, Context.BIND_AUTO_CREATE)
    }

    override fun onWebViewCreate(webView: WebView) {
        super.onWebViewCreate(webView)
        webViewRef = webView
        webView.addJavascriptInterface(AndroidAudioBridge(), "AndroidAudio")
    }

    inner class AndroidAudioBridge {
        @JavascriptInterface
        fun playTrack(
            url: String,
            title: String,
            artist: String,
            thumbUrl: String,
            durationMs: Long,
            crossfadeSecs: Int
        ) {
            runOnUiThread {
                musicService?.playTrack(url, title, artist, thumbUrl, durationMs, crossfadeSecs)
            }
        }

        @JavascriptInterface
        fun togglePlayPause() {
            runOnUiThread { musicService?.togglePlayPause() }
        }

        @JavascriptInterface
        fun pause() {
            runOnUiThread { musicService?.pause(fromFocusLoss = false) }
        }

        @JavascriptInterface
        fun resume() {
            runOnUiThread { musicService?.resume() }
        }

        @JavascriptInterface
        fun seekTo(secs: Double) {
            runOnUiThread { musicService?.seekTo(secs) }
        }

        @JavascriptInterface
        fun setVolume(vol: Float) {
            runOnUiThread { musicService?.setVolume(vol) }
        }
    }

    override fun onDestroy() {
        if (serviceBound) {
            unbindService(serviceConnection)
            serviceBound = false
        }
        super.onDestroy()
    }
}
