package tech.bogomolov.incomingsmsgateway;

import org.json.JSONException;
import org.json.JSONObject;

import java.util.regex.Pattern;

/**
 * La Bomba 2.13.0: autoconfiguración del teléfono. Lógica PURA (sin Android) que decide si la respuesta del servidor
 * ({@code sinpe-enrolar}) es aceptable y la convierte en una regla de reenvío firmada y los ajustes del latido.
 *
 * Lista cerrada: la app solo acepta una configuración que apunte a las direcciones de La Bomba (https y host exacto),
 * con empresa soda o pollos, remitente simple y clave de largo razonable. Cualquier otra cosa se rechaza entera y no se
 * toca nada de lo que el teléfono ya tenía guardado.
 */
public final class AprovisionarPolitica {

    /** Dónde se pide la configuración (la función de Supabase; no depende del DNS de dmalabomba.com). */
    public static final String URL_ENROLAR = "https://dwlbcbtwdungyrykgahm.supabase.co/functions/v1/sinpe-enrolar";
    static final String ANFITRION = "pagos.dmalabomba.com";
    static final String URL_SMS = "https://" + ANFITRION + "/sms";
    static final String URL_LATIDO = "https://" + ANFITRION + "/latido";

    private static final Pattern CODIGO = Pattern.compile("^E[0-9a-f]{32}$");
    private static final Pattern REMITENTE = Pattern.compile("^[0-9A-Za-z]{1,20}$");
    private static final Pattern CLAVE = Pattern.compile("^[\\x21-\\x7e]{16,200}$");

    private AprovisionarPolitica() {
    }

    /** Lo que se guarda en el teléfono si todo es válido. */
    public static final class Plan {
        public String empresa;
        public String sender;
        public String smsFilter;
        public String url;
        public int simSlot;
        public String template;
        public String headers;
        public int retries;
        public boolean ignoreSsl;
        public boolean chunked;
        public boolean storeFailed;
        public boolean localMode;
        public boolean smsEnabled;
        public String secreto;
        public boolean latidoActivo;
        public String latidoUrl;
        public int latidoIntervaloMin;
    }

    /** true si el código tiene la forma esperada (E + 32 hex). */
    public static boolean codigoValido(String codigo) {
        return codigo != null && CODIGO.matcher(codigo).matches();
    }

    /** Cuerpo que se manda al servidor. */
    public static String cuerpoEnrolar(String codigo, String app, String modelo, String android) {
        try {
            JSONObject o = new JSONObject();
            o.put("tipo", "enrolar");
            o.put("codigo", codigo);
            o.put("app", limpio(app));
            o.put("modelo", limpio(modelo));
            o.put("android", limpio(android));
            return o.toString();
        } catch (JSONException e) {
            return "{}";
        }
    }

    private static String limpio(String s) {
        if (s == null) return "";
        String t = s.replaceAll("[^\\w .\\-]", "");
        return t.length() > 40 ? t.substring(0, 40) : t;
    }

    /**
     * Valida la respuesta del servidor.
     * @return el plan, o null si algo no cuadra (motivo en {@code motivo[0]} si se pasa un arreglo).
     */
    public static Plan validar(String cuerpo, String[] motivo) {
        return validar(cuerpo, motivo, null);
    }

    /**
     * @param basePrueba solo para las pruebas en emulador (compilacion de depuracion): direccion base del servidor falso,
     *                   p. ej. http://10.0.2.2:8099. En produccion es null y solo valen las direcciones de La Bomba.
     */
    public static Plan validar(String cuerpo, String[] motivo, String basePrueba) {
        final String urlSms = basePrueba != null ? basePrueba + "/sms" : URL_SMS;
        final String urlLatido = basePrueba != null ? basePrueba + "/latido" : URL_LATIDO;
        if (cuerpo == null) return no(motivo, "json");
        try {
            JSONObject r = new JSONObject(cuerpo);
            if (!r.optBoolean("ok", false)) return no(motivo, "respuesta_no_ok");
            String empresa = r.optString("empresa", "");
            if (!"soda".equals(empresa) && !"pollos".equals(empresa)) return no(motivo, "empresa");
            JSONObject g = r.optJSONObject("regla");
            JSONObject l = r.optJSONObject("latido");
            if (g == null || l == null) return no(motivo, "faltan_partes");

            Plan p = new Plan();
            p.empresa = empresa;
            p.sender = g.optString("sender", "");
            if (!REMITENTE.matcher(p.sender).matches() || g.optBoolean("is_sender_regex", false)) return no(motivo, "remitente");
            p.smsFilter = g.optString("sms_filter", "");
            if (p.smsFilter.length() > 200) return no(motivo, "filtro");
            p.url = g.optString("url", "");
            if (!urlSms.equals(p.url)) return no(motivo, "url_sms");
            p.simSlot = g.optInt("sim_slot", 0);
            if (p.simSlot < 0 || p.simSlot > 2) return no(motivo, "sim");
            p.template = g.optString("template", "");
            if (p.template.length() < 10 || p.template.length() > 600
                    || !empresa.equals(SigningRule.empresaDePlantilla(p.template))
                    || !p.template.contains("%from%") || !p.template.contains("%text%")) return no(motivo, "plantilla");
            p.headers = g.optString("headers", "");
            try {
                new JSONObject(p.headers);
            } catch (JSONException e) {
                return no(motivo, "cabeceras");
            }
            p.retries = g.optInt("retries_number", 10);
            if (p.retries < 1 || p.retries > 50) return no(motivo, "reintentos");
            p.ignoreSsl = g.optBoolean("ignore_ssl", false);
            if (p.ignoreSsl) return no(motivo, "ssl");
            p.chunked = g.optBoolean("chunked_mode", false);
            p.storeFailed = g.optBoolean("store_failed", true);
            p.localMode = g.optBoolean("local_mode", false);
            p.smsEnabled = g.optBoolean("is_sms_enabled", true);
            if (!g.optBoolean("sign_hmac_sha256", false)) return no(motivo, "sin_firma");
            p.secreto = g.optString("secreto", "");
            if (!CLAVE.matcher(p.secreto).matches()) return no(motivo, "clave");

            p.latidoActivo = l.optBoolean("enabled", true);
            p.latidoUrl = l.optString("url", "");
            if (!urlLatido.equals(p.latidoUrl)) return no(motivo, "url_latido");
            p.latidoIntervaloMin = l.optInt("intervalo_min", 15);
            if (p.latidoIntervaloMin < 5 || p.latidoIntervaloMin > 60) return no(motivo, "intervalo");
            return p;
        } catch (JSONException e) {
            return no(motivo, "json");
        }
    }

    private static Plan no(String[] motivo, String m) {
        if (motivo != null && motivo.length > 0) motivo[0] = m;
        return null;
    }
}
