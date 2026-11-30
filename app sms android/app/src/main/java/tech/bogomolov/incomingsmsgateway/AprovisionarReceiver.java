package tech.bogomolov.incomingsmsgateway;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.os.Build;
import android.util.Log;

import java.util.ArrayList;

/**
 * La Bomba 2.13.0: autoconfiguración del teléfono desde el servidor, para no escribir ningún dato en la app.
 *
 * Se dispara SOLO por cable o por adb: el receptor exige el permiso android.permission.DUMP, que tiene el shell de adb
 * y ninguna app de terceros. Ejemplo:
 *   adb shell am broadcast -n tech.bogomolov.incomingsmsgateway/.AprovisionarReceiver \
 *       -a tech.bogomolov.incomingsmsgateway.APROVISIONAR --es codigo E0123...
 * El código es de un solo uso (el servidor lo vence y lo limita). Con él la app pide a sinpe-enrolar su regla de reenvío
 * firmada y los ajustes del latido, los valida con una lista cerrada (AprovisionarPolitica), los guarda, arranca el
 * servicio y manda un latido. Resultado en el dato de la difusión: "ok:soda" / "ok:pollos" o "error:<motivo>".
 *
 * Solo la compilación de depuración (pruebas en emulador) acepta el extra "base" para apuntar a un servidor falso.
 */
public class AprovisionarReceiver extends BroadcastReceiver {

    static final String TAG = "SmsGateway";
    public static final String ACCION = "tech.bogomolov.incomingsmsgateway.APROVISIONAR";

    @Override
    public void onReceive(final Context contexto, final Intent intent) {
        if (intent == null || !ACCION.equals(intent.getAction())) return;
        final Context app = contexto.getApplicationContext() != null ? contexto.getApplicationContext() : contexto;
        final String codigo = intent.getStringExtra("codigo");
        final boolean depurable = (app.getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
        final String base = depurable ? intent.getStringExtra("base") : null;
        final PendingResult pendiente = goAsync();
        new Thread(() -> {
            String resultado;
            try {
                resultado = ejecutar(app, codigo, base);
            } catch (Throwable e) {
                Log.e(TAG, "aprovisionar: " + e);
                resultado = "error:inesperado";
            }
            Log.i(TAG, "aprovisionar: " + resultado);
            try {
                pendiente.setResultData(resultado);
                pendiente.setResultCode(resultado.startsWith("ok:") ? 1 : 0);
                pendiente.finish();
            } catch (Throwable ignored) {
            }
        }, "Aprovisionar").start();
    }

    /** @return "ok:<empresa>" o "error:<motivo>". Nunca guarda nada si algo falla. */
    static String ejecutar(Context app, String codigo, String base) {
        if (!AprovisionarPolitica.codigoValido(codigo)) return "error:codigo";
        String url = base != null && !base.isEmpty() ? base.replaceAll("/+$", "") + "/enrolar" : AprovisionarPolitica.URL_ENROLAR;
        String version = "";
        try {
            version = app.getPackageManager().getPackageInfo(app.getPackageName(), 0).versionName;
        } catch (Throwable ignored) {
        }
        String cuerpo = AprovisionarPolitica.cuerpoEnrolar(codigo, version, Build.MANUFACTURER + " " + Build.MODEL, Build.VERSION.RELEASE);

        Request pedido = new Request(url, cuerpo);
        pedido.setUseChunkedMode(false);
        String res = pedido.execute();
        if (!Request.RESULT_SUCCESS.equals(res)) {
            return pedido.getResponseCode() == 401 ? "error:codigo_no_vale" : "error:red_" + pedido.getResponseCode();
        }
        String[] motivo = new String[]{""};
        AprovisionarPolitica.Plan p = AprovisionarPolitica.validar(pedido.getResponseBody(), motivo, base != null && !base.isEmpty() ? base.replaceAll("/+$", "") : null);
        if (p == null) return "error:respuesta_" + motivo[0];

        guardar(app, p);
        Guardian.startServiceSafely(app, true);
        Guardian.scheduleWatchers(app);
        try {
            Intent re = new Intent(app, SmsReceiverService.class);
            re.setAction(SmsReceiverService.ACTION_RESCHEDULE_HEARTBEAT);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) app.startForegroundService(re); else app.startService(re);
        } catch (Throwable e) {
            Log.w(TAG, "aprovisionar: no se pudo reprogramar el latido: " + e);
        }
        String l = Guardian.sendHeartbeat(app, true);
        Log.i(TAG, "aprovisionar: latido inicial " + l);
        return "ok:" + p.empresa;
    }

    /** Guarda la regla (reusando la clave de la regla ya existente para el mismo remitente y dirección: repetir no duplica) y el latido. */
    static void guardar(Context app, AprovisionarPolitica.Plan p) {
        String clave = null;
        ArrayList<ForwardingConfig> todas = ForwardingConfig.getAll(app);
        for (ForwardingConfig c : todas) {
            if (p.url.equals(c.getUrl()) && p.sender.equals(c.getSender())) {
                if (clave == null) {
                    clave = c.getKey();
                } else {
                    c.remove();   // duplicados de intentos anteriores
                }
            }
        }
        ForwardingConfig c = new ForwardingConfig(app);
        if (clave != null) c.setKey(clave);
        c.setSender(p.sender);
        c.setIsSenderRegex(false);
        c.setSmsFilter(p.smsFilter);
        c.setUrl(p.url);
        c.setSimSlot(p.simSlot);
        c.setTemplate(p.template);
        c.setHeaders(p.headers);
        c.setRetriesNumber(p.retries);
        c.setIgnoreSsl(false);
        c.setChunkedMode(p.chunked);
        c.setIsSmsEnabled(p.smsEnabled);
        c.setSignHmacSha256(true);
        c.setSignHmacSha256Secret(p.secreto);
        c.setStoreFailed(p.storeFailed);
        c.setLocalMode(p.localMode);
        c.save();
        new HeartbeatSettings(p.latidoActivo, p.latidoUrl, p.latidoIntervaloMin).save(app);
    }
}
