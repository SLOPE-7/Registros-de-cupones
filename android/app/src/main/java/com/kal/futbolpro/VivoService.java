package com.kal.futbolpro;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;

import org.json.JSONObject;

import java.util.List;

/**
 * Marcador fijo: notificación permanente («● 34' Villarreal 2-0 Sevilla») que se actualiza cada 30 s mientras hay
 * partidos en vivo. Cuando no queda ninguno se quita sola y deja programado el próximo inicio.
 */
public class VivoService extends Service {
    static final String CANAL = "vivo";
    static final int ID = 4200;
    static final long CADA = 30 * 1000L;

    private HandlerThread hilo;
    private Handler handler;
    private int fallos;

    /** Enciende el servicio. Devuelve false si Android no lo permite en este momento. */
    static boolean iniciar(Context c) {
        try {
            Intent i = new Intent(c, VivoService.class);
            if (Build.VERSION.SDK_INT >= 26) c.startForegroundService(i);
            else c.startService(i);
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    static void canal(Context c) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (nm == null || nm.getNotificationChannel(CANAL) != null) return;
        NotificationChannel ch = new NotificationChannel(CANAL, "Marcador en vivo", NotificationManager.IMPORTANCE_LOW);
        ch.setDescription("Marcador fijo de tus partidos mientras se juegan (sin sonido).");
        ch.setShowBadge(false);
        nm.createNotificationChannel(ch);
    }

    static Notification notificacion(Context c, JSONObject d) {
        canal(c);
        List<String> f = Motor.filas(d);
        String titulo = f.isEmpty() ? "KAL · buscando tus partidos…" : f.get(0);
        String texto = f.size() > 1 ? f.get(1) : "Marcador en vivo";
        StringBuilder todo = new StringBuilder(texto);
        for (int i = 2; i < f.size(); i++) todo.append('\n').append(f.get(i));
        Intent abrir = new Intent(c, KalLauncher.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        PendingIntent pi = PendingIntent.getActivity(c, 1, abrir, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(c, CANAL) : new Notification.Builder(c);
        b.setSmallIcon(R.drawable.ic_balon)
                .setContentTitle(titulo)
                .setContentText(texto)
                .setStyle(new Notification.BigTextStyle().bigText(todo.toString()))
                .setContentIntent(pi)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setShowWhen(false)
                .setColor(0xFFF5C518)
                .setCategory(Notification.CATEGORY_STATUS)
                .setVisibility(Notification.VISIBILITY_PUBLIC);
        if (Build.VERSION.SDK_INT < 26) b.setPriority(Notification.PRIORITY_LOW);
        return b.build();
    }

    @Override
    public void onCreate() {
        super.onCreate();
        hilo = new HandlerThread("kal-vivo");
        hilo.start();
        handler = new Handler(hilo.getLooper());
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        Notification n = notificacion(this, Motor.guardado(this));
        try {
            if (Build.VERSION.SDK_INT >= 29) startForeground(ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
            else startForeground(ID, n);
        } catch (Exception e) {
            stopSelf();
            return START_NOT_STICKY;
        }
        handler.removeCallbacksAndMessages(null);
        handler.post(this::vuelta);
        return START_NOT_STICKY;
    }

    private void vuelta() {
        JSONObject d = Motor.pedir(this);
        if (d == null) {
            // Sin red un momento: deja el último marcador y reintenta; tras ~5 min sin respuesta se apaga.
            fallos++;
            KalWidget.pintarTodos(this, Motor.guardado(this));
            if (fallos > 10 || !Motor.tokenValido(Motor.token(this))) {
                terminar(Motor.guardado(this));
                return;
            }
            handler.postDelayed(this::vuelta, CADA);
            return;
        }
        fallos = 0;
        KalWidget.pintarTodos(this, d);
        if (Motor.enVivo(d) && Motor.fija(this)) {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) nm.notify(ID, notificacion(this, d));
            handler.postDelayed(this::vuelta, CADA);
        } else {
            terminar(d);
        }
    }

    private void terminar(JSONObject d) {
        Alarma.programar(this, d, 0);
        if (Build.VERSION.SDK_INT >= 24) stopForeground(STOP_FOREGROUND_REMOVE);
        else stopForeground(true);
        stopSelf();
    }

    @Override
    public void onDestroy() {
        handler.removeCallbacksAndMessages(null);
        hilo.quitSafely();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
