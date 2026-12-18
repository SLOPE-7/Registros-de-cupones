package com.kal.futbolpro;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Al encender la tablet o actualizar la app, vuelve a programar el despertador. */
public class Arranque extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        Context c = context.getApplicationContext();
        if (Motor.tokenValido(Motor.token(c))) Alarma.programar(c, Motor.guardado(c), 5000);
    }
}
