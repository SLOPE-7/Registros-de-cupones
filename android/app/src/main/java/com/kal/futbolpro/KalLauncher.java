package com.kal.futbolpro;

import android.os.Bundle;

import com.google.androidbrowserhelper.trusted.LauncherActivity;

/** Abre KAL a pantalla completa con Chrome y, de paso, actualiza el widget y el marcador fijo. */
public class KalLauncher extends LauncherActivity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        if (Motor.tokenValido(Motor.token(this))) Alarma.refrescar(this);
    }
}
