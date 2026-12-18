package com.kal.futbolpro;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

import org.json.JSONObject;

/**
 * Despertador de la app. Sin partidos en vivo actualiza el widget cada 15 min y despierta justo al inicio del
 * próximo partido; con partidos en vivo enciende el marcador fijo (VivoService), que sigue cada 30 s.
 */
public class Alarma extends BroadcastReceiver {
    static final long CADA = 15 * 60 * 1000L;

    @Override
    public void onReceive(Context context, Intent intent) {
        final Context c = context.getApplicationContext();
        final PendingResult pendiente = goAsync();
        new Thread(() -> {
            try {
                JSONObject d = Motor.ciclo(c);
                if (Motor.enVivo(d) && Motor.fija(c) && Motor.tokenValido(Motor.token(c))) {
                    // Desde una alarma exacta Android deja encender el marcador fijo; si la orden vino de otro lado
                    // (widget, arranque) y no lo permite, se agenda una alarma exacta en 2 s que sí puede.
                    if (!VivoService.iniciar(c)) programar(c, d, intent.getBooleanExtra("alarma", false) ? 60 * 1000L : 0);
                } else {
                    programar(c, d, 0);
                }
            } finally {
                pendiente.finish();
            }
        }).start();
    }

    /** Pide una actualización ya (al abrir la app, al conectar, al tocar el widget). */
    static void refrescar(Context c) {
        c.sendBroadcast(new Intent(c, Alarma.class));
    }

    static PendingIntent intento(Context c) {
        return PendingIntent.getBroadcast(c, 7, new Intent(c, Alarma.class).putExtra("alarma", true),
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    /** Programa el siguiente despertar. espera > 0 fuerza ese plazo (reintento). */
    static void programar(Context c, JSONObject d, long espera) {
        if (!Motor.tokenValido(Motor.token(c))) return;
        AlarmManager am = (AlarmManager) c.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        long ahora = System.currentTimeMillis();
        long cuando = ahora + (espera > 0 ? espera : CADA);
        boolean exacta = false;
        if (espera <= 0) {
            if (Motor.enVivo(d) && Motor.fija(c)) {
                cuando = ahora + 2000;
                exacta = true;
            } else {
                long k = Motor.proximoInicio(d, ahora);
                if (k > 0 && k - 30000 < cuando) {
                    cuando = Math.max(ahora + 2000, k - 30000);
                    exacta = true;
                }
            }
        }
        PendingIntent pi = intento(c);
        try {
            boolean puede = Build.VERSION.SDK_INT < 31 || am.canScheduleExactAlarms();
            if (exacta && puede) am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, cuando, pi);
            else am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, cuando, pi);
        } catch (SecurityException e) {
            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, cuando, pi);
        }
    }

    static void cancelar(Context c) {
        AlarmManager am = (AlarmManager) c.getSystemService(Context.ALARM_SERVICE);
        if (am != null) am.cancel(intento(c));
    }
}
