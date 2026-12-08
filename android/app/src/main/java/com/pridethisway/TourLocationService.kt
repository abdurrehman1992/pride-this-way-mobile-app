package com.pridethisway

import android.Manifest
import android.app.Activity
import android.app.Application
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.media.AudioManager
import android.media.ToneGenerator
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.provider.Settings
import android.util.Log
import androidx.core.content.ContextCompat
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

class TourLocationService : Service() {

  private lateinit var locationManager: LocationManager
  private val handler = Handler(Looper.getMainLooper())
  private var updatesRequested = false
  private var requestedInBackgroundMode = false
  private var appInForeground = true

  // Tells when the tour UI leaves or returns to the screen (Home, Recents,
  // another app). Pause, not stop: Recents keeps the app as a live, started
  // preview, so pause is the only callback before the user can swipe it away.
  private val activityCallbacks = object : Application.ActivityLifecycleCallbacks {
    override fun onActivityResumed(activity: Activity) = onAppVisibilityChanged(true)
    override fun onActivityPaused(activity: Activity) = onAppVisibilityChanged(false)
    override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) = Unit
    override fun onActivityStarted(activity: Activity) = Unit
    override fun onActivityStopped(activity: Activity) = Unit
    override fun onActivitySaveInstanceState(activity: Activity, outState: Bundle) = Unit
    override fun onActivityDestroyed(activity: Activity) = Unit
  }

  private val showLeftAppWarning = Runnable { updateTourNotification(appVisible = false) }

  private val locationListener = object : LocationListener {
    override fun onLocationChanged(location: Location) {
      if (!isUsableLocation(location)) return
      val now = System.currentTimeMillis()
      getSharedPreferences(PREFS_NAME, MODE_PRIVATE).edit()
        .putBoolean("tracking", true)
        .putBoolean("locationEnabled", true)
        .putLong("latitude_e6", (location.latitude * 1_000_000.0).toLong())
        .putLong("longitude_e6", (location.longitude * 1_000_000.0).toLong())
        .putFloat("accuracy", location.accuracy)
        .putFloat("speed", if (location.hasSpeed()) location.speed else -1f)
        .putLong("fixTimestamp", location.time)
        .putLong("timestamp", now)
        .apply()
      appendTracePoint(location, now)
      checkDestinationProximity(this@TourLocationService, location)

      emitLocation(
        type = "update",
        enabled = true,
        location = location,
        timestamp = now,
      )
      TourTrackingUploader.onLocation(this@TourLocationService, location)
    }

    override fun onProviderDisabled(provider: String) {
      if (!isLocationEnabled(this@TourLocationService)) {
        getSharedPreferences(PREFS_NAME, MODE_PRIVATE).edit()
          .putBoolean("locationEnabled", false)
          .apply()
        TourTrackingUploader.onLocationUnavailable(this@TourLocationService)
        emitLocation(
          type = "unavailable",
          enabled = false,
          location = null,
          timestamp = System.currentTimeMillis(),
        )
      }
    }
  }

  private val providerPoll = object : Runnable {
    override fun run() {
      val enabled = isLocationEnabled(this@TourLocationService)
      val prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
      prefs.edit().putBoolean("tracking", true).putBoolean("locationEnabled", enabled).apply()

      if (enabled && !updatesRequested) {
        requestUpdates()
      } else if (!enabled && updatesRequested) {
        removeUpdates()
      }

      if (!enabled) {
        emitLocation(type = "unavailable", enabled = false, location = null, timestamp = System.currentTimeMillis())
      }
      TourTrackingUploader.onTick(this@TourLocationService, enabled)
      handler.postDelayed(this, 2_000L)
    }
  }

  override fun onCreate() {
    super.onCreate()
    locationManager = getSystemService(Context.LOCATION_SERVICE) as LocationManager
    createNotificationChannel()
    startForegroundWithLocationType()
    // A running tour replaces an earlier "tracking stopped" alert.
    getSystemService(NotificationManager::class.java).cancel(STOPPED_ALERT_NOTIFICATION_ID)
    application.registerActivityLifecycleCallbacks(activityCallbacks)
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent?.action == ACTION_STOP) {
      stopTracking()
      stopSelf()
      return START_NOT_STICKY
    }

    getSharedPreferences(PREFS_NAME, MODE_PRIVATE).edit()
      .putBoolean("tracking", true)
      .putBoolean("locationEnabled", isLocationEnabled(this))
      .putBoolean("taskRemovedWhileTracking", false)
      .apply()
    requestUpdates()
    handler.removeCallbacks(providerPoll)
    handler.post(providerPoll)
    // Not sticky: once the app is closed or killed, tracking must not restart
    // on its own without the tour UI.
    return START_NOT_STICKY
  }

  private fun requestUpdates() {
    if (updatesRequested || !hasLocationPermission()) return
    if (!isLocationEnabled(this)) {
      emitLocation(type = "unavailable", enabled = false, location = null, timestamp = System.currentTimeMillis())
      return
    }

    try {
      // Full navigation rate while the tour UI is visible; a lighter rate when
      // only the Firestore upload needs fixes (see TOUR_TRACKING_CONFIG).
      val backgroundMode = !appInForeground
      val (intervalMs, minDistanceMeters) = if (backgroundMode) {
        TourTrackingUploader.backgroundGpsRequest(this)
      } else {
        FOREGROUND_GPS_INTERVAL_MS to FOREGROUND_GPS_MIN_DISTANCE_METERS
      }
      val providers = listOf(LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER)
      providers.filter { provider ->
        try { locationManager.isProviderEnabled(provider) } catch (_: Exception) { false }
      }.forEach { provider ->
        locationManager.requestLocationUpdates(
          provider,
          intervalMs,
          minDistanceMeters,
          locationListener,
          Looper.getMainLooper(),
        )
      }
      updatesRequested = true
      requestedInBackgroundMode = backgroundMode
    } catch (_: SecurityException) {
      emitLocation(type = "unavailable", enabled = false, location = null, timestamp = System.currentTimeMillis())
    }
  }

  private fun removeUpdates() {
    if (!updatesRequested) return
    try {
      locationManager.removeUpdates(locationListener)
    } catch (_: SecurityException) {
      // Permission may have been revoked while the service was running.
    }
    updatesRequested = false
  }

  private fun applyGpsMode() {
    if (updatesRequested && requestedInBackgroundMode != !appInForeground) {
      removeUpdates()
      requestUpdates()
    }
  }

  private fun onAppVisibilityChanged(visible: Boolean) {
    if (appInForeground == visible) return
    Log.d(TAG, "Tour UI visible=$visible")
    appInForeground = visible
    applyGpsMode()
    handler.removeCallbacks(showLeftAppWarning)
    if (visible) {
      updateTourNotification(appVisible = true)
    } else {
      // Skip pauses that end right away, such as a system dialog flashing by.
      handler.postDelayed(showLeftAppWarning, LEFT_APP_WARNING_DELAY_MS)
    }
  }

  private fun stopTracking() {
    handler.removeCallbacks(providerPoll)
    removeUpdates()
    clearArrivalNotification(this)
    getSharedPreferences(PREFS_NAME, MODE_PRIVATE).edit()
      .putBoolean("tracking", false)
      .putBoolean("taskRemovedWhileTracking", false)
      .apply()
  }

  // JS can be paused while Android continues this foreground service. Keep a
  // short, bounded history so the map can draw every recorded movement when
  // the activity resumes instead of joining two distant points with a line.
  private fun appendTracePoint(location: Location, timestamp: Long) {
    try {
      val prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
      val points = JSONArray(prefs.getString(TRACE_POINTS_KEY, "[]") ?: "[]")
      val retained = JSONArray()
      val oldestAllowed = timestamp - TRACE_POINT_RETENTION_MS
      for (index in 0 until points.length()) {
        val point = points.optJSONObject(index) ?: continue
        if (point.optLong("timestamp", 0L) >= oldestAllowed) retained.put(point)
      }
      retained.put(
        JSONObject()
          .put("latitude", location.latitude)
          .put("longitude", location.longitude)
          .put("accuracy", location.accuracy.toDouble())
          .put("speed", if (location.hasSpeed()) location.speed.toDouble() else -1.0)
          .put("timestamp", timestamp),
      )
      while (retained.length() > MAX_TRACE_POINTS) retained.remove(0)
      prefs.edit().putString(TRACE_POINTS_KEY, retained.toString()).apply()
    } catch (_: Exception) {
      // A trace cache is optional; the latest location is still persisted.
    }
  }

  private fun hasLocationPermission(): Boolean =
    ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED ||
      ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED

  private fun isUsableLocation(location: Location): Boolean =
    location.latitude.isFinite() && location.longitude.isFinite() && location.accuracy <= 100f

  private fun emitLocation(type: String, enabled: Boolean, location: Location?, timestamp: Long) {
    val intent = Intent(EVENT_ACTION).setPackage(packageName)
      .putExtra("type", type)
      .putExtra("locationEnabled", enabled)
      .putExtra("timestamp", timestamp)
    if (location != null) {
      intent.putExtra("latitude", location.latitude)
        .putExtra("longitude", location.longitude)
        .putExtra("accuracy", location.accuracy.toDouble())
        .putExtra("speed", if (location.hasSpeed()) location.speed.toDouble() else -1.0)
    }
    sendBroadcast(intent)
  }

  private fun createNotificationChannel() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val manager = getSystemService(NotificationManager::class.java)
    // Android requires a notification while this foreground service runs; MIN
    // keeps it out of the status bar and collapsed at the bottom of the shade.
    // A channel's importance cannot be lowered after creation, so the earlier
    // LOW channel is replaced.
    manager.deleteNotificationChannel(LEGACY_CHANNEL_ID)
    manager.createNotificationChannel(
      NotificationChannel(CHANNEL_ID, "Active tour location", NotificationManager.IMPORTANCE_MIN)
    )
    manager.createNotificationChannel(
      NotificationChannel(ALERT_CHANNEL_ID, "Tour tracking alerts", NotificationManager.IMPORTANCE_HIGH)
    )
  }

  private fun startForegroundWithLocationType() {
    val notification = buildTourNotification(appVisible = true)
    if (Build.VERSION.SDK_INT >= 29) {
      startForeground(
        NOTIFICATION_ID,
        notification,
        android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION,
      )
    } else {
      startForeground(NOTIFICATION_ID, notification)
    }
  }

  /**
   * The single notification of a running tour. Android requires one while
   * this service runs: it stays quiet while the tour UI is visible and turns
   * into a heads-up warning when the user leaves the app, so closing the app
   * from Recents (which stops tracking) is never a surprise.
   */
  private fun buildTourNotification(appVisible: Boolean): Notification {
    val title = if (appVisible) "Tour in progress" else "Your tour is still running"
    val text = if (appVisible) {
      "Location is active for your tour. Closing the app from recent apps stops tracking."
    } else {
      "Keep Pride This Way open in the background. If you close it from recent apps, location tracking will stop."
    }
    val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      Notification.Builder(this, if (appVisible) CHANNEL_ID else ALERT_CHANNEL_ID)
    } else {
      @Suppress("DEPRECATION")
      Notification.Builder(this)
        .setPriority(if (appVisible) Notification.PRIORITY_MIN else Notification.PRIORITY_HIGH)
    }
    return builder
      .setContentTitle(title)
      .setContentText(text)
      .setStyle(Notification.BigTextStyle().bigText(text))
      .setSmallIcon(android.R.drawable.ic_menu_mylocation)
      .setOngoing(true)
      .setCategory(Notification.CATEGORY_SERVICE)
      .apply { launchAppIntent(this@TourLocationService)?.let(::setContentIntent) }
      .build()
  }

  private fun updateTourNotification(appVisible: Boolean) {
    // Same id as the foreground notification: replaced, never a second one.
    val notification = buildTourNotification(appVisible)
    getSystemService(NotificationManager::class.java)
      .notify(NOTIFICATION_ID, notification)
    if (!appVisible) {
      recordInboxAlert(this, TourTrackingUploader.currentUserId(this),
        notification.extras.getCharSequence(Notification.EXTRA_TITLE).toString(),
        notification.extras.getCharSequence(Notification.EXTRA_TEXT).toString())
    }
  }

  override fun onDestroy() {
    application.unregisterActivityLifecycleCallbacks(activityCallbacks)
    handler.removeCallbacks(showLeftAppWarning)
    // An update posted while stopping would otherwise outlive the service.
    getSystemService(NotificationManager::class.java).cancel(NOTIFICATION_ID)
    stopTracking()
    super.onDestroy()
  }

  override fun onTaskRemoved(rootIntent: Intent?) {
    // Closing the app from Recents ends location tracking. Android does not
    // let an app block or confirm that swipe, so the user was warned when the
    // app left the screen (onAppVisibilityChanged) and is told now. The tour
    // itself stays active and tracking resumes when the app is reopened.
    val userId = TourTrackingUploader.currentUserId(this)
    TourTrackingUploader.stopSession(this, "app_closed")
    stopTracking()
    handler.removeCallbacks(showLeftAppWarning)
    showTourAlert(
      this,
      "Location tracking stopped",
      "You closed Pride This Way, so your tour location is no longer tracked. Open the app to continue your tour.",
      STOPPED_ALERT_NOTIFICATION_ID,
      userId,
    )
    stopForeground(STOP_FOREGROUND_REMOVE)
    stopSelf()
    super.onTaskRemoved(rootIntent)
  }

  override fun onBind(intent: Intent?): IBinder? = null

  companion object {
    const val ACTION_START = "com.pridethisway.TOUR_LOCATION_START"
    const val ACTION_STOP = "com.pridethisway.TOUR_LOCATION_STOP"
    const val EVENT_ACTION = "com.pridethisway.TOUR_LOCATION_EVENT"
    const val JS_EVENT = "TourLocationEvent"
    const val PREFS_NAME = "tour_location_state"
    const val TRACE_POINTS_KEY = "trace_points"
    private const val CHANNEL_ID = "active_tour_location_min"
    private const val LEGACY_CHANNEL_ID = "active_tour_location"
    private const val NOTIFICATION_ID = 4201

    private const val TAG = "TourLocationService"
    private const val ALERT_CHANNEL_ID = "tour_tracking_alerts"
    private const val STOPPED_ALERT_NOTIFICATION_ID = 4202
    private const val ARRIVAL_NOTIFICATION_ID = 4203
    private const val MISSED_STOP_NOTIFICATION_ID = 4204
    private const val ALERT_GROUP_KEY = "com.pridethisway.TOUR_TRACKING_ALERT"
    private const val LEFT_APP_WARNING_DELAY_MS = 700L
    private const val ARRIVAL_FIX_MAX_AGE_MS = 15_000L

    fun clearArrivalNotification(context: Context) {
      context.getSystemService(NotificationManager::class.java)
        .cancel(ARRIVAL_NOTIFICATION_ID)
    }

    private fun launchAppIntent(context: Context): PendingIntent? =
      context.packageManager.getLaunchIntentForPackage(context.packageName)?.let {
        PendingIntent.getActivity(
          context,
          0,
          it,
          PendingIntent.FLAG_UPDATE_CURRENT or
            (if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) PendingIntent.FLAG_IMMUTABLE else 0),
        )
      }

    fun showMissedStopAlert(context: Context, title: String, message: String): Boolean {
      val played = try {
        val tone = ToneGenerator(AudioManager.STREAM_NOTIFICATION, 90)
        val started = tone.startTone(ToneGenerator.TONE_PROP_BEEP2, 500)
        Handler(Looper.getMainLooper()).postDelayed({ tone.release() }, 600)
        started
      } catch (error: RuntimeException) {
        Log.w("TourLocationService", "Unable to play missed stop sound", error)
        false
      }
      return showTourAlert(context, title, message, MISSED_STOP_NOTIFICATION_ID, silent = played) || played
    }

    fun readInboxAlerts(context: Context, userId: String): String =
      context.getSharedPreferences("tour_notification_inbox", Context.MODE_PRIVATE)
        .getString(userId, "[]") ?: "[]"

    @Synchronized
    private fun recordInboxAlert(context: Context, userId: String?, title: String, body: String) {
      if (userId.isNullOrBlank()) return
      val previous = try {
        JSONArray(readInboxAlerts(context, userId))
      } catch (_: Exception) {
        JSONArray()
      }
      val entries = JSONArray().put(JSONObject()
        .put("id", "native:${UUID.randomUUID()}")
        .put("title", title)
        .put("body", body)
        .put("createdAt", System.currentTimeMillis()))
      for (index in 0 until minOf(previous.length(), 59)) {
        entries.put(previous.get(index))
      }
      context.getSharedPreferences("tour_notification_inbox", Context.MODE_PRIVATE)
        .edit().putString(userId, entries.toString()).apply()
    }

    private fun showTourAlert(
      context: Context,
      title: String,
      text: String,
      notificationId: Int,
      inboxUserId: String? = null,
      silent: Boolean = false,
    ): Boolean {
      if (Build.VERSION.SDK_INT >= 33 &&
        ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) !=
        PackageManager.PERMISSION_GRANTED
      ) return false

      val manager = context.getSystemService(NotificationManager::class.java)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        manager.createNotificationChannel(
          NotificationChannel(ALERT_CHANNEL_ID, "Tour tracking alerts", NotificationManager.IMPORTANCE_HIGH)
        )
      }
      val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        Notification.Builder(context, ALERT_CHANNEL_ID)
      } else {
        @Suppress("DEPRECATION")
        Notification.Builder(context)
          .setPriority(Notification.PRIORITY_HIGH)
          .setDefaults(Notification.DEFAULT_SOUND)
      }
      val notification = builder
        .setContentTitle(title)
        .setContentText(text)
        .setStyle(Notification.BigTextStyle().bigText(text))
        .setSmallIcon(android.R.drawable.ic_menu_mylocation)
        .setAutoCancel(true)
        // A separate group keeps the banner visible without replaying the exit tone.
        .apply {
          if (silent && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            setGroup("tour_missed_stop")
            setGroupAlertBehavior(Notification.GROUP_ALERT_SUMMARY)
          } else if (silent) {
            @Suppress("DEPRECATION")
            setDefaults(0)
          }
        }
        // Keep the arrival alert separate from the quiet ongoing tour notification.
        .apply { if (!silent) setGroup(ALERT_GROUP_KEY) }
        .apply { launchAppIntent(context)?.let(::setContentIntent) }
        .build()
      manager.notify(notificationId, notification)
      recordInboxAlert(context, inboxUserId, title, text)
      return true
    }

    // Called by both the background service and the active screen's GPS feed.
    // The shared entered flag ensures the two sources cannot show duplicate alerts.
    @Synchronized
    fun checkDestinationProximity(context: Context, location: Location): Boolean {
      val now = System.currentTimeMillis()
      if (!location.latitude.isFinite() || !location.longitude.isFinite() ||
        !location.hasAccuracy() || !location.accuracy.isFinite() ||
        location.accuracy <= 0f || location.accuracy > 100f ||
        location.time <= 0L || location.time > now + 5_000L ||
        now - location.time > ARRIVAL_FIX_MAX_AGE_MS
      ) return false

      val preferences = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      if (!preferences.getBoolean("tracking", false) ||
        !preferences.contains("notificationDestinationLatitude") ||
        !preferences.contains("notificationDestinationLongitude") ||
        preferences.getBoolean("notificationDestinationEntered", false)
      ) return false

      val destination = Location("tour-destination").apply {
        latitude = preferences.getString("notificationDestinationLatitude", null)?.toDoubleOrNull() ?: return false
        longitude = preferences.getString("notificationDestinationLongitude", null)?.toDoubleOrNull() ?: return false
      }
      if (location.distanceTo(destination) > 100f) return false

      val title = preferences.getString("notificationDestinationTitle", null)
        ?.takeIf { it.isNotBlank() } ?: "your destination"
      if (!showTourAlert(
          context,
          "You can verify your visit",
          "$title is within 100 meters. You can scan and verify it now.",
          ARRIVAL_NOTIFICATION_ID,
          TourTrackingUploader.currentUserId(context),
        )) return false

      preferences.edit().putBoolean("notificationDestinationEntered", true).apply()
      return true
    }

    // Navigation rate while the tour UI is visible.
    private const val FOREGROUND_GPS_INTERVAL_MS = 1_000L
    private const val FOREGROUND_GPS_MIN_DISTANCE_METERS = 1f
    private const val TRACE_POINT_RETENTION_MS = 30 * 60 * 1_000L
    private const val MAX_TRACE_POINTS = 1_000

    fun isLocationEnabled(context: Context): Boolean {
      val manager = context.getSystemService(Context.LOCATION_SERVICE) as? LocationManager ?: return false
      return try {
        // Some vendor Android builds briefly report a provider as enabled
        // after the quick-settings master Location tile has been turned off.
        // LOCATION_MODE is the authoritative fallback for that cold-relaunch
        // window and prevents JS from waiting forever for a fix.
        val secureLocationEnabled = try {
          Settings.Secure.getInt(
            context.contentResolver,
            Settings.Secure.LOCATION_MODE,
          ) != Settings.Secure.LOCATION_MODE_OFF
        } catch (_: Exception) {
          null
        }

        if (secureLocationEnabled == false) {
          return false
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
          manager.isLocationEnabled
        } else {
          secureLocationEnabled ?: (
            manager.isProviderEnabled(LocationManager.GPS_PROVIDER) ||
              manager.isProviderEnabled(LocationManager.NETWORK_PROVIDER)
          )
        }
      } catch (_: Settings.SettingNotFoundException) {
        false
      } catch (_: Exception) {
        false
      }
    }
  }
}
