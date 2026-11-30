package tech.bogomolov.incomingsmsgateway;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.json.JSONObject;
import org.junit.Test;

/** La Bomba 2.13.0: la autoconfiguracion solo acepta lo que apunte a las direcciones de La Bomba. */
public class AprovisionarPoliticaTest {

    private static JSONObject buena(String empresa) throws Exception {
        JSONObject regla = new JSONObject()
                .put("sender", "4066").put("is_sender_regex", false).put("sms_filter", "")
                .put("url", "https://pagos.dmalabomba.com/sms").put("sim_slot", 0)
                .put("template", "{\n  \"from\":\"%from%\",\n  \"text\":\"%text%\",\n  \"sentStamp\":%sentStamp%,\n  \"empresa\":\"" + empresa + "\"\n}")
                .put("headers", "{\"User-agent\":\"SMS Forwarder App\"}").put("retries_number", 10)
                .put("ignore_ssl", false).put("chunked_mode", false).put("store_failed", true).put("local_mode", false)
                .put("is_sms_enabled", true).put("sign_hmac_sha256", true).put("secreto", "claveDePruebaLarga123");
        JSONObject latido = new JSONObject().put("enabled", true).put("url", "https://pagos.dmalabomba.com/latido").put("intervalo_min", 15);
        return new JSONObject().put("ok", true).put("empresa", empresa).put("regla", regla).put("latido", latido);
    }

    private static String motivo(JSONObject o) {
        String[] m = new String[]{""};
        assertNull(AprovisionarPolitica.validar(o.toString(), m));
        return m[0];
    }

    @Test
    public void aceptaLaConfiguracionBuena() throws Exception {
        for (String e : new String[]{"soda", "pollos"}) {
            AprovisionarPolitica.Plan p = AprovisionarPolitica.validar(buena(e).toString(), null);
            assertNotNull(p);
            assertEquals(e, p.empresa);
            assertEquals("4066", p.sender);
            assertTrue(p.latidoActivo);
            assertEquals(15, p.latidoIntervaloMin);
            assertEquals(e, SigningRule.empresaDePlantilla(p.template));
        }
    }

    @Test
    public void rechazaDireccionesAjenas() throws Exception {
        JSONObject o = buena("soda");
        o.getJSONObject("regla").put("url", "https://malo.example.com/sms");
        assertEquals("url_sms", motivo(o));
        o = buena("soda");
        o.getJSONObject("regla").put("url", "http://pagos.dmalabomba.com/sms");
        assertEquals("url_sms", motivo(o));
        o = buena("soda");
        o.getJSONObject("latido").put("url", "https://pagos.dmalabomba.com.malo.com/latido");
        assertEquals("url_latido", motivo(o));
    }

    @Test
    public void rechazaEmpresaPlantillaOClaveIncoherentes() throws Exception {
        JSONObject o = buena("soda");
        o.put("empresa", "otra");
        assertEquals("empresa", motivo(o));
        o = buena("soda");
        o.put("empresa", "pollos");   // la plantilla dice soda
        assertEquals("plantilla", motivo(o));
        o = buena("soda");
        o.getJSONObject("regla").put("secreto", "corta");
        assertEquals("clave", motivo(o));
        o = buena("soda");
        o.getJSONObject("regla").put("secreto", "con espacios en la clave larga");
        assertEquals("clave", motivo(o));
    }

    @Test
    public void rechazaAjustesPeligrosos() throws Exception {
        JSONObject o = buena("soda");
        o.getJSONObject("regla").put("ignore_ssl", true);
        assertEquals("ssl", motivo(o));
        o = buena("soda");
        o.getJSONObject("regla").put("sign_hmac_sha256", false);
        assertEquals("sin_firma", motivo(o));
        o = buena("soda");
        o.getJSONObject("regla").put("sender", "*");
        assertEquals("remitente", motivo(o));
        o = buena("soda");
        o.getJSONObject("regla").put("is_sender_regex", true);
        assertEquals("remitente", motivo(o));
        o = buena("soda");
        o.getJSONObject("latido").put("intervalo_min", 1);
        assertEquals("intervalo", motivo(o));
        o = buena("soda");
        o.put("ok", false);
        assertEquals("respuesta_no_ok", motivo(o));
    }

    @Test
    public void jsonRotoNoLanza() {
        String[] m = new String[]{""};
        assertNull(AprovisionarPolitica.validar("no es json", m));
        assertEquals("json", m[0]);
        assertNull(AprovisionarPolitica.validar(null, null));
    }

    @Test
    public void codigoYCuerpo() {
        assertTrue(AprovisionarPolitica.codigoValido("E0123456789abcdef0123456789abcdef"));
        assertFalse(AprovisionarPolitica.codigoValido("E0123"));
        assertFalse(AprovisionarPolitica.codigoValido("e0123456789abcdef0123456789abcdef"));
        assertFalse(AprovisionarPolitica.codigoValido(null));
        String c = AprovisionarPolitica.cuerpoEnrolar("E0123456789abcdef0123456789abcdef", "2.13.0", "HONOR NIC-LX3\"", "15");
        assertTrue(c.contains("\"tipo\":\"enrolar\""));
        assertFalse(c.contains("NIC-LX3\\\""));
    }
}
