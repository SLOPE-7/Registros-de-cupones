package com.kal.futbolpro;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.widget.RemoteViews;

import org.json.JSONObject;

import java.text.DateFormat;
import java.util.Date;
import java.util.List;

/** Widget de la pantalla de inicio: las 3 líneas de KAL (partido en vivo, cupón, próximo partido). */
public class KalWidget extends AppWidgetProvider {

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        pintarTodos(context, Motor.guardado(context));
        Alarma.refrescar(context);
    }

    @Override
    public void onEnabled(Context context) {
        Alarma.refrescar(context);
    }

    static void pintarTodos(Context c, JSONObject d) {
        AppWidgetManager m = AppWidgetManager.getInstance(c);
        int[] ids = m.getAppWidgetIds(new ComponentName(c, KalWidget.class));
        if (ids == null || ids.length == 0) return;
        RemoteViews v = vista(c, d);
        for (int id : ids) m.updateAppWidget(id, v);
    }

    static RemoteViews vista(Context c, JSONObject d) {
        RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.widget_kal);
        boolean conectado = Motor.tokenValido(Motor.token(c));
        List<String> f = Motor.filas(d);
        String err = Motor.error(c);
        String[] t = new String[3];
        if (!conectado) {
            t[0] = "Conecta la app";
            t[1] = "En KAL: Ajustes → 🔔 Avisos";
            t[2] = "→ «Conectar app Android»";
        } else if (f.isEmpty()) {
            t[0] = err.isEmpty() ? "Sin cupones abiertos hoy" : "Reconecta la app";
            t[1] = err.isEmpty() ? "Toca para abrir KAL" : err;
            t[2] = "";
        } else {
            for (int i = 0; i < 3; i++) t[i] = i < f.size() ? f.get(i) : "";
        }
        v.setTextViewText(R.id.fila1, t[0]);
        v.setTextViewText(R.id.fila2, t[1]);
        v.setTextViewText(R.id.fila3, t[2]);
        long at = Motor.prefs(c).getLong("at", 0);
        v.setTextViewText(R.id.hora, at > 0 ? "↻ " + DateFormat.getTimeInstance(DateFormat.SHORT).format(new Date(at)) : "↻");
        int flags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
        Intent abrir = new Intent(c, conectado ? KalLauncher.class : VincularActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        v.setOnClickPendingIntent(R.id.raiz, PendingIntent.getActivity(c, 2, abrir, flags));
        v.setOnClickPendingIntent(R.id.hora, PendingIntent.getBroadcast(c, 3, new Intent(c, Alarma.class), flags));
        return v;
    }
}
