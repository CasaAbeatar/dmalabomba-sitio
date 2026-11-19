// sinpe-hoy v2 (19 nov 2026): lista de los SINPE de hoy para cajeras y mensajeros, protegida con PIN.
// POST {pin} -> {ok, token} (el PIN se compara en la base, con tope de intentos por IP y global); GET con cabecera x-sinpe-token -> pagos de hoy.
// Si el token falta o no vale responde 401 {ok:false, motivo:'pin'}. CORS limitado a la pagina propia. Datos desde public.sinpe_hoy_datos (solo service_role).
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';
const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
const ORIGENES = ['https://sinpe.dmalabomba.com', 'https://sinpe-hoy-pagina.pages.dev'];
const cabDe = (req: Request) => {
  const o = req.headers.get('origin') ?? '';
  return { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': ORIGENES.includes(o) ? o : ORIGENES[0], Vary: 'Origin', 'Cache-Control': 'no-store' };
};
const resp = (b: unknown, s: number, cab: Record<string, string>) => new Response(JSON.stringify(b), { status: s, headers: cab });
Deno.serve(async (req) => {
  const cab = cabDe(req);
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...cab, 'Access-Control-Allow-Methods': 'GET, POST', 'Access-Control-Allow-Headers': 'content-type, x-sinpe-token', 'Access-Control-Max-Age': '86400' } });
  if (req.method === 'POST') {
    let pin = '';
    try { const t = await req.text(); if (t.length > 200) return resp({ ok: false }, 413, cab); pin = String(JSON.parse(t)?.pin ?? ''); } catch { return resp({ ok: false, motivo: 'pin' }, 400, cab); }
    const ip = req.headers.get('cf-connecting-ip') ?? req.headers.get('x-real-ip') ?? '';
    const { data, error } = await db.rpc('sinpe_hoy_entrar', { p_pin: pin, p_ip: ip });
    if (error) { console.error(JSON.stringify({ ev: 'sinpe_hoy_entrar', detalle: String(error.message).slice(0, 200) })); return resp({ ok: false }, 500, cab); }
    const d = data as { ok: boolean; motivo?: string; token?: string };
    return resp(d, d.ok ? 200 : d.motivo === 'espera' ? 429 : 401, cab);
  }
  if (req.method !== 'GET') return resp({ ok: false }, 405, cab);
  const token = (req.headers.get('x-sinpe-token') ?? '').slice(0, 100);
  const { data, error } = await db.rpc('sinpe_hoy_datos', { p_token: token });
  if (error) { console.error(JSON.stringify({ ev: 'sinpe_hoy', detalle: String(error.message).slice(0, 200) })); return resp({ ok: false }, 500, cab); }
  const d = data as { ok: boolean };
  return resp(d, d.ok ? 200 : 401, cab);
});
