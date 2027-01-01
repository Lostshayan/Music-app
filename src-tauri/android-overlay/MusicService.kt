package com.shayan.ytmusicnext

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.MediaMetadata
import android.media.MediaPlayer
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.os.Binder
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

class MusicService : Service(), AudioManager.OnAudioFocusChangeListener {

    companion object {
        const val CHANNEL_ID = "music_playback_channel"
        const val NOTIFICATION_ID = 1001
        const val ACTION_PLAY_PAUSE = "com.shayan.ytmusicnext.ACTION_PLAY_PAUSE"
        const val ACTION_NEXT = "com.shayan.ytmusicnext.ACTION_NEXT"
        const val ACTION_PREV = "com.shayan.ytmusicnext.ACTION_PREV"
        const val ACTION_STOP = "com.shayan.ytmusicnext.ACTION_STOP"
    }

    interface Listener {
        fun onEvent(type: String, currentTime: Double = 0.0, duration: Double = 0.0, message: String = "")
    }

    inner class LocalBinder : Binder() {
        fun getService(): MusicService = this@MusicService
    }

    private val binder = LocalBinder()
    private var listener: Listener? = null

    private lateinit var mediaSession: MediaSession
    private lateinit var audioManager: AudioManager
    private lateinit var notificationManager: NotificationManager
    private var focusRequest: AudioFocusRequest? = null

    private var activePlayer: MediaPlayer? = null
    private var fadePlayer: MediaPlayer? = null
    private val mainHandler = Handler(Looper.getMainLooper())
    private val ioExecutor = Executors.newSingleThreadExecutor()

    private var currentTitle: String = "Music"
    private var currentArtist: String = ""
    private var currentThumbUrl: String = ""
    private var currentBitmap: Bitmap? = null
    private var knownDurationMs: Long = 0L
    private var userVolume: Float = 1.0f
    private var ducked: Boolean = false
    private var pausedByTransientFocus: Boolean = false
    private var isPrepared: Boolean = false

    private var fadeRunnable: Runnable? = null

    private val tickRunnable = object : Runnable {
        override fun run() {
            val p = activePlayer
            if (p != null && isPrepared) {
                try {
                    val pos = p.currentPosition / 1000.0
                    val dur = effectiveDurationMs() / 1000.0
                    listener?.onEvent("timeupdate", pos, dur)
                    if (p.isPlaying) {
                        updatePlaybackState(PlaybackState.STATE_PLAYING)
                    }
                } catch (_: Exception) {
                }
            }
            if (activePlayer?.isPlaying == true) {
                mainHandler.postDelayed(this, 500)
            }
        }
    }

    override fun onCreate() {
        super.onCreate()
        audioManager = getSystemService(Context.AUDIO_SERVICE) as AudioManager
        notificationManager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        createNotificationChannel()

        mediaSession = MediaSession(this, "MusicAppSession").apply {
            setCallback(object : MediaSession.Callback() {
                override fun onPlay() {
                    resume()
                }

                override fun onPause() {
                    pause(fromFocusLoss = false)
                }

                override fun onSkipToNext() {
                    listener?.onEvent("next")
                }

                override fun onSkipToPrevious() {
                    listener?.onEvent("prev")
                }

                override fun onSeekTo(pos: Long) {
                    seekTo(pos / 1000.0)
                }

                override fun onStop() {
                    pause(fromFocusLoss = false)
                    stopForegroundCompat()
                }
            })
            isActive = true
        }
    }

    override fun onBind(intent: Intent?): IBinder = binder

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_PLAY_PAUSE -> togglePlayPause()
            ACTION_NEXT -> listener?.onEvent("next")
            ACTION_PREV -> listener?.onEvent("prev")
            ACTION_STOP -> {
                pause(fromFocusLoss = false)
                stopForegroundCompat()
            }
        }
        return START_STICKY
    }

    fun setListener(l: Listener?) {
        listener = l
    }

    fun playTrack(
        url: String,
        title: String,
        artist: String,
        thumbUrl: String,
        durationMs: Long,
        crossfadeSecs: Int
    ) {
        currentTitle = title
        currentArtist = artist
        knownDurationMs = durationMs
        pausedByTransientFocus = false
        ducked = false

        if (thumbUrl.isNotEmpty() && thumbUrl != currentThumbUrl) {
            currentThumbUrl = thumbUrl
            currentBitmap = null
            loadArtwork(thumbUrl)
        } else if (thumbUrl.isEmpty()) {
            currentThumbUrl = ""
            currentBitmap = null
        }

        requestAudioFocus()

        val prev = activePlayer
        val shouldCrossfade = crossfadeSecs > 0 && prev != null && try { prev.isPlaying } catch (_: Exception) { false }

        if (shouldCrossfade && prev != null) {
            cancelFade()
            fadePlayer = prev
        } else {
            cancelFade()
            releasePlayer(prev)
        }

        isPrepared = false
        val player = MediaPlayer().apply {
            setWakeMode(applicationContext, PowerManager.PARTIAL_WAKE_LOCK)
            setAudioAttributes(
                AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_MEDIA)
                    .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                    .build()
            )
            setVolume(if (shouldCrossfade) 0f else currentEffectiveVolume(), if (shouldCrossfade) 0f else currentEffectiveVolume())
            setOnPreparedListener { mp ->
                if (mp !== activePlayer) return@setOnPreparedListener
                isPrepared = true
                if (knownDurationMs <= 0 && mp.duration > 0) {
                    knownDurationMs = mp.duration.toLong()
                }
                mp.start()
                if (shouldCrossfade) {
                    startCrossfade(mp, fadePlayer, crossfadeSecs)
                }
                updateMetadata()
                updatePlaybackState(PlaybackState.STATE_PLAYING)
                showNotification(isPlaying = true)
                listener?.onEvent("play", mp.currentPosition / 1000.0, effectiveDurationMs() / 1000.0)
                mainHandler.removeCallbacks(tickRunnable)
                mainHandler.post(tickRunnable)
            }
            setOnCompletionListener { mp ->
                if (mp !== activePlayer) return@setOnCompletionListener
                mainHandler.removeCallbacks(tickRunnable)
                listener?.onEvent("ended")
            }
            setOnErrorListener { mp, what, extra ->
                if (mp === activePlayer) {
                    listener?.onEvent("error", 0.0, 0.0, "MediaPlayer error ($what/$extra)")
                }
                true
            }
            setDataSource(url)
            prepareAsync()
        }
        activePlayer = player
        updateMetadata()
        updatePlaybackState(PlaybackState.STATE_BUFFERING)
        showNotification(isPlaying = true)
    }

    fun togglePlayPause() {
        val p = activePlayer ?: return
        if (!isPrepared) return
        if (p.isPlaying) {
            pause(fromFocusLoss = false)
        } else {
            resume()
        }
    }

    fun pause(fromFocusLoss: Boolean = false) {
        if (!fromFocusLoss) {
            pausedByTransientFocus = false
        }
        cancelFade()
        fadePlayer?.let { releasePlayer(it) }
        fadePlayer = null

        val p = activePlayer
        if (p != null && isPrepared) {
            try {
                if (p.isPlaying) p.pause()
            } catch (_: Exception) {
            }
        }
        mainHandler.removeCallbacks(tickRunnable)
        updatePlaybackState(PlaybackState.STATE_PAUSED)
        showNotification(isPlaying = false)
        listener?.onEvent("pause", (p?.currentPosition ?: 0) / 1000.0, effectiveDurationMs() / 1000.0)
    }

    fun resume() {
        val p = activePlayer ?: return
        if (!isPrepared) return
        pausedByTransientFocus = false
        ducked = false
        requestAudioFocus()
        val vol = currentEffectiveVolume()
        p.setVolume(vol, vol)
        if (!p.isPlaying) {
            p.start()
        }
        updatePlaybackState(PlaybackState.STATE_PLAYING)
        showNotification(isPlaying = true)
        listener?.onEvent("play", p.currentPosition / 1000.0, effectiveDurationMs() / 1000.0)
        mainHandler.removeCallbacks(tickRunnable)
        mainHandler.post(tickRunnable)
    }

    fun seekTo(secs: Double) {
        val p = activePlayer ?: return
        if (!isPrepared) return
        val targetMs = (secs * 1000.0).toInt().coerceAtLeast(0)
        p.seekTo(targetMs)
        updatePlaybackState(if (p.isPlaying) PlaybackState.STATE_PLAYING else PlaybackState.STATE_PAUSED)
        listener?.onEvent("timeupdate", targetMs / 1000.0, effectiveDurationMs() / 1000.0)
    }

    fun setVolume(vol: Float) {
        userVolume = vol.coerceIn(0f, 1f)
        val eff = currentEffectiveVolume()
        try {
            activePlayer?.setVolume(eff, eff)
        } catch (_: Exception) {
        }
    }

    override fun onAudioFocusChange(focusChange: Int) {
        when (focusChange) {
            AudioManager.AUDIOFOCUS_GAIN -> {
                ducked = false
                val eff = currentEffectiveVolume()
                try {
                    activePlayer?.setVolume(eff, eff)
                } catch (_: Exception) {
                }
                if (pausedByTransientFocus) {
                    pausedByTransientFocus = false
                    resume()
                }
            }
            AudioManager.AUDIOFOCUS_LOSS_TRANSIENT -> {
                val wasPlaying = try {
                    activePlayer?.isPlaying == true
                } catch (_: Exception) {
                    false
                }
                if (wasPlaying) {
                    pausedByTransientFocus = true
                    pause(fromFocusLoss = true)
                }
            }
            AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK -> {
                ducked = true
                val eff = currentEffectiveVolume()
                try {
                    activePlayer?.setVolume(eff, eff)
                } catch (_: Exception) {
                }
            }
            AudioManager.AUDIOFOCUS_LOSS -> {
                pausedByTransientFocus = false
                ducked = false
                pause(fromFocusLoss = false)
            }
        }
    }

    private fun currentEffectiveVolume(): Float = if (ducked) userVolume * 0.2f else userVolume

    private fun effectiveDurationMs(): Long {
        if (knownDurationMs > 0) return knownDurationMs
        return try {
            val d = activePlayer?.duration?.toLong() ?: 0L
            if (d > 0) d else 0L
        } catch (_: Exception) {
            0L
        }
    }

    private fun requestAudioFocus() {
        val attrs = AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_MEDIA)
            .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
            .build()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val req = focusRequest ?: AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                .setAudioAttributes(attrs)
                .setAcceptsDelayedFocusGain(true)
                .setOnAudioFocusChangeListener(this, mainHandler)
                .build()
                .also { focusRequest = it }
            audioManager.requestAudioFocus(req)
        } else {
            @Suppress("DEPRECATION")
            audioManager.requestAudioFocus(this, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN)
        }
    }

    private fun startCrossfade(incoming: MediaPlayer, outgoing: MediaPlayer?, secs: Int) {
        if (outgoing == null) return
        val steps = (secs * 20).coerceAtLeast(10)
        var step = 0
        val runnable = object : Runnable {
            override fun run() {
                step++
                val ratio = (step.toFloat() / steps).coerceIn(0f, 1f)
                val targetVol = currentEffectiveVolume()
                try {
                    incoming.setVolume(targetVol * ratio, targetVol * ratio)
                    outgoing.setVolume(targetVol * (1f - ratio), targetVol * (1f - ratio))
                } catch (_: Exception) {
                }
                if (ratio >= 1f) {
                    releasePlayer(outgoing)
                    if (fadePlayer === outgoing) fadePlayer = null
                    fadeRunnable = null
                } else {
                    mainHandler.postDelayed(this, 50)
                }
            }
        }
        fadeRunnable = runnable
        mainHandler.postDelayed(runnable, 50)
    }

    private fun cancelFade() {
        fadeRunnable?.let { mainHandler.removeCallbacks(it) }
        fadeRunnable = null
    }

    private fun releasePlayer(p: MediaPlayer?) {
        if (p == null) return
        try {
            if (p.isPlaying) p.stop()
        } catch (_: Exception) {
        }
        try {
            p.release()
        } catch (_: Exception) {
        }
    }

    private fun loadArtwork(urlStr: String) {
        ioExecutor.execute {
            try {
                val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
                    connectTimeout = 5000
                    readTimeout = 5000
                }
                conn.inputStream.use { stream ->
                    val bmp = BitmapFactory.decodeStream(stream)
                    if (bmp != null && urlStr == currentThumbUrl) {
                        currentBitmap = bmp
                        mainHandler.post {
                            updateMetadata()
                            val playing = try {
                                activePlayer?.isPlaying == true
                            } catch (_: Exception) {
                                false
                            }
                            showNotification(playing)
                        }
                    }
                }
            } catch (_: Exception) {
            }
        }
    }

    private fun updateMetadata() {
        val builder = MediaMetadata.Builder()
            .putString(MediaMetadata.METADATA_KEY_TITLE, currentTitle)
            .putString(MediaMetadata.METADATA_KEY_ARTIST, currentArtist)
            .putLong(MediaMetadata.METADATA_KEY_DURATION, effectiveDurationMs())
        currentBitmap?.let {
            builder.putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, it)
        }
        mediaSession.setMetadata(builder.build())
    }

    private fun updatePlaybackState(state: Int) {
        val pos = try {
            if (isPrepared) activePlayer?.currentPosition?.toLong() ?: 0L else 0L
        } catch (_: Exception) {
            0L
        }
        val actions = PlaybackState.ACTION_PLAY or
            PlaybackState.ACTION_PAUSE or
            PlaybackState.ACTION_PLAY_PAUSE or
            PlaybackState.ACTION_SKIP_TO_NEXT or
            PlaybackState.ACTION_SKIP_TO_PREVIOUS or
            PlaybackState.ACTION_SEEK_TO
        val ps = PlaybackState.Builder()
            .setActions(actions)
            .setState(state, pos, if (state == PlaybackState.STATE_PLAYING) 1f else 0f)
            .build()
        mediaSession.setPlaybackState(ps)
    }

    private fun showNotification(isPlaying: Boolean) {
        val openIntent = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            },
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val prevPending = servicePendingIntent(ACTION_PREV, 1)
        val playPausePending = servicePendingIntent(ACTION_PLAY_PAUSE, 2)
        val nextPending = servicePendingIntent(ACTION_NEXT, 3)

        val playPauseIcon = if (isPlaying) android.R.drawable.ic_media_pause else android.R.drawable.ic_media_play
        val playPauseLabel = if (isPlaying) "Pause" else "Play"

        val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Notification.Builder(this, CHANNEL_ID)
        } else {
            @Suppress("DEPRECATION")
            Notification.Builder(this)
        }

        builder
            .setSmallIcon(applicationInfo.icon)
            .setContentTitle(currentTitle)
            .setContentText(currentArtist)
            .setContentIntent(openIntent)
            .setOngoing(isPlaying)
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .addAction(Notification.Action.Builder(android.R.drawable.ic_media_previous, "Previous", prevPending).build())
            .addAction(Notification.Action.Builder(playPauseIcon, playPauseLabel, playPausePending).build())
            .addAction(Notification.Action.Builder(android.R.drawable.ic_media_next, "Next", nextPending).build())
            .setStyle(
                Notification.MediaStyle()
                    .setMediaSession(mediaSession.sessionToken)
                    .setShowActionsInCompactView(0, 1, 2)
            )

        currentBitmap?.let { builder.setLargeIcon(it) }

        val notification = builder.build()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK)
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
        if (!isPlaying) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                stopForeground(STOP_FOREGROUND_DETACH)
            }
            notificationManager.notify(NOTIFICATION_ID, notification)
        }
    }

    private fun servicePendingIntent(action: String, reqCode: Int): PendingIntent {
        val intent = Intent(this, MusicService::class.java).apply { this.action = action }
        return PendingIntent.getService(
            this,
            reqCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }

    private fun stopForegroundCompat() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            stopForeground(STOP_FOREGROUND_REMOVE)
        } else {
            @Suppress("DEPRECATION")
            stopForeground(true)
        }
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                "Music Playback",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "Media playback controls and now playing notification"
                setShowBadge(false)
            }
            notificationManager.createNotificationChannel(channel)
        }
    }

    override fun onDestroy() {
        mainHandler.removeCallbacks(tickRunnable)
        cancelFade()
        releasePlayer(activePlayer)
        releasePlayer(fadePlayer)
        mediaSession.release()
        ioExecutor.shutdownNow()
        super.onDestroy()
    }
}
