package com.kal.futbolpro;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.TimeZone;

/** Lee /api/widget de KAL (lo mismo que el widget de iPhone) y guarda la última respuesta para trabajar sin red. */
public final class Motor {
    public static final String ORIGEN = "https://kal-cupones.sergio-davidlopezmartinez-hn.workers.dev";
    private static final String PREFS = "kal";

    private Motor() {}

    static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static String token(Context c) {
        return prefs(c).getString("token", "");
    }

    static boolean tokenValido(String t) {
        return t != null && t.matches("[0-9a-f]{36}");
    }

    /** Marcador fijo en las notificaciones mientras hay partidos en vivo (se puede apagar en «Conectar KAL»). */
    static boolean fija(Context c) {
        return prefs(c).getBoolean("fija", true);
    }

    static String error(Context c) {
        return prefs(c).getString("error", "");
    }

    /** Pide los datos al servidor. Sin red o con error devuelve lo último guardado (o null). Llamar fuera del hilo principal. */
    static JSONObject ciclo(Context c) {
        JSONObject d = pedir(c);
        if (d == null) d = guardado(c);
        KalWidget.pintarTodos(c, d);
        return d;
    }

    static JSONObject pedir(Context c) {
        String t = token(c);
        if (!tokenValido(t)) return null;
        int tz = TimeZone.getDefault().getOffset(System.currentTimeMillis()) / 60000;
        HttpURLConnection con = null;
        try {
            con = (HttpURLConnection) new URL(ORIGEN + "/api/widget?t=" + t + "&tz=" + tz).openConnection();
            con.setConnectTimeout(10000);
            con.setReadTimeout(12000);
            con.setRequestProperty("Accept", "application/json");
            int code = con.getResponseCode();
            if (code == 401) {
                prefs(c).edit().putString("error", "La clave cambió: en KAL toca «Conectar app Android» otra vez.").apply();
                return null;
            }
            if (code != 200) return null;
            String cuerpo = leer(con.getInputStream());
            JSONObject d = new JSONObject(cuerpo);
            if (!d.optBoolean("ok")) return null;
            prefs(c).edit().putString("datos", cuerpo).putLong("at", System.currentTimeMillis()).remove("error").apply();
            return d;
        } catch (Exception e) {
            return null;
        } finally {
            if (con != null) con.disconnect();
        }
    }

    static JSONObject guardado(Context c) {
        try {
            String s = prefs(c).getString("datos", "");
            return s.isEmpty() ? null : new JSONObject(s);
        } catch (Exception e) {
            return null;
        }
    }

    private static String leer(InputStream in) throws Exception {
        try (InputStream i = in) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = i.read(buf)) > 0) {
                out.write(buf, 0, n);
                if (out.size() > 512 * 1024) break;
            }
            return out.toString(StandardCharsets.UTF_8.name());
        }
    }

    /** Las 3 líneas que arma el servidor (las mismas de la pantalla de bloqueo del iPhone). */
    static List<String> filas(JSONObject d) {
        List<String> r = new ArrayList<>();
        JSONObject b = d == null ? null : d.optJSONObject("bloqueo");
        JSONArray f = b == null ? null : b.optJSONArray("filas");
        if (f != null) for (int i = 0; i < f.length() && r.size() < 3; i++) {
            String s = f.optString(i, "").trim();
            if (!s.isEmpty()) r.add(s);
        }
        return r;
    }

    static boolean enVivo(JSONObject d) {
        JSONArray p = d == null ? null : d.optJSONArray("partidos");
        if (p != null) for (int i = 0; i < p.length(); i++) {
            JSONObject m = p.optJSONObject(i);
            if (m != null && "in".equals(m.optString("estado"))) return true;
        }
        return false;
    }

    /** Hora (ms) del próximo partido que aún no empieza, o 0. */
    static long proximoInicio(JSONObject d, long ahora) {
        long r = 0;
        JSONArray p = d == null ? null : d.optJSONArray("partidos");
        if (p != null) for (int i = 0; i < p.length(); i++) {
            JSONObject m = p.optJSONObject(i);
            if (m == null || !"pre".equals(m.optString("estado"))) continue;
            long k = m.optLong("kickoff", 0);
            if (k > ahora && (r == 0 || k < r)) r = k;
        }
        return r;
    }
}
