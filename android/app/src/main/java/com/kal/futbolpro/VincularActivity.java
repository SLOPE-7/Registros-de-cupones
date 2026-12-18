package com.kal.futbolpro;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.Gravity;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.Switch;
import android.widget.TextView;

import org.json.JSONObject;

import java.util.List;

/**
 * Recibe kal://vincular?t=CLAVE desde KAL («Conectar app Android») y guarda la clave del widget en el aparato.
 * También sirve de pantalla de estado: conectado o no, marcador fijo sí/no, actualizar.
 */
public class VincularActivity extends Activity {
    private TextView estado;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        Uri u = getIntent() != null ? getIntent().getData() : null;
        String t = u != null ? u.getQueryParameter("t") : null;
        if (Motor.tokenValido(t)) {
            Motor.prefs(this).edit().putString("token", t).remove("error").remove("datos").apply();
        }
        if (Build.VERSION.SDK_INT >= 33
                && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[] {Manifest.permission.POST_NOTIFICATIONS}, 1);
        }
        construir();
        if (Motor.tokenValido(Motor.token(this))) actualizar();
    }

    private int dp(int v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }

    private TextView texto(String s, int sp, int color) {
        TextView t = new TextView(this);
        t.setText(s);
        t.setTextSize(sp);
        t.setTextColor(color);
        t.setPadding(0, dp(6), 0, dp(6));
        return t;
    }

    private void construir() {
        LinearLayout l = new LinearLayout(this);
        l.setOrientation(LinearLayout.VERTICAL);
        l.setPadding(dp(24), dp(32), dp(24), dp(24));
        TextView titulo = texto("⚽ KAL en Android", 24, 0xFFF5C518);
        titulo.setTypeface(Typeface.DEFAULT_BOLD);
        l.addView(titulo);
        boolean ok = Motor.tokenValido(Motor.token(this));
        l.addView(texto(ok
                ? "✅ App conectada. El widget y el marcador fijo usan tus cupones de KAL."
                : "Falta conectar: abre KAL → Ajustes → 🔔 Avisos (activa las notificaciones) → «📱 Conectar app Android».",
                16, 0xFFF1F5F9));
        estado = texto("", 15, 0xFF94A3B8);
        l.addView(estado);

        Switch fija = new Switch(this);
        fija.setText("Marcador fijo en las notificaciones mientras hay partidos en vivo (cada 30 s)");
        fija.setTextColor(0xFFF1F5F9);
        fija.setTextSize(15);
        fija.setPadding(0, dp(12), 0, dp(12));
        fija.setChecked(Motor.fija(this));
        fija.setOnCheckedChangeListener((b, on) -> {
            Motor.prefs(this).edit().putBoolean("fija", on).apply();
            if (!on) stopService(new Intent(this, VivoService.class));
            actualizar();
        });
        l.addView(fija);

        Button act = new Button(this);
        act.setText("↻ Actualizar ahora");
        act.setOnClickListener(v -> actualizar());
        l.addView(act);

        Button abrir = new Button(this);
        abrir.setText("Abrir KAL");
        abrir.setOnClickListener(v -> {
            startActivity(new Intent(this, KalLauncher.class));
            finish();
        });
        l.addView(abrir);

        l.addView(texto("Para el widget: mantén presionada la pantalla de inicio → Widgets → KAL.", 14, 0xFF94A3B8));

        ScrollView s = new ScrollView(this);
        s.addView(l);
        l.setGravity(Gravity.START);
        setContentView(s);
    }

    private void actualizar() {
        if (!Motor.tokenValido(Motor.token(this))) return;
        estado.setText("Actualizando…");
        new Thread(() -> {
            JSONObject d = Motor.pedir(this);
            if (d == null) d = Motor.guardado(this);
            KalWidget.pintarTodos(this, d);
            final JSONObject datos = d;
            runOnUiThread(() -> mostrar(datos));
            // Con la app en pantalla Android sí deja encender el marcador fijo.
            if (Motor.enVivo(d) && Motor.fija(this)) VivoService.iniciar(this);
            else Alarma.programar(getApplicationContext(), d, 0);
        }).start();
    }

    private void mostrar(JSONObject d) {
        String err = Motor.error(this);
        if (!err.isEmpty()) {
            estado.setText("⚠️ " + err);
            return;
        }
        if (d == null) {
            estado.setText("Sin respuesta del servidor (¿sin internet?). Se reintenta solo.");
            return;
        }
        List<String> f = Motor.filas(d);
        estado.setText(f.isEmpty() ? "Sin cupones abiertos para hoy." : String.join("\n", f));
    }
}
