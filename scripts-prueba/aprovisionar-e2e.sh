#!/bin/bash
# Prueba de la autoconfiguracion (app 2.13.0) en emulador. Se corre desde "app sms android".
# Instala el APK de depuracion, dispara la difusion como lo hara el guion por cable y comprueba que la regla firmada y el latido
# quedaron guardados, que el latido sale firmado, que un codigo malo no guarda nada y que repetir no duplica la regla.
P=tech.bogomolov.incomingsmsgateway
APK=app/build/outputs/apk/debug/app-debug.apk
COD=E0123456789abcdef0123456789abcdef
BASE=http://10.0.2.2:8099
FALLOS=0
nota() { echo "=== $(date +%H:%M:%S) $*"; }
chk() { if [ "$1" = "1" ]; then echo "  OK    $2"; else echo "  FALLA $2"; FALLOS=$((FALLOS+1)); fi; }
sacar() { adb shell "run-as $P cat shared_prefs/$1.xml" 2>/dev/null; }
PREF=$(grep -o 'key_phones_preference">[^<]*' app/src/main/res/values/strings.xml | sed 's/.*>//')
rm -f aprov-recibidos.jsonl
python3 ../scripts-prueba/aprovisionar-mock.py & echo $! > srv.pid
sleep 2

nota "1. instalar y abrir la app (sin regla ni latido)"
adb install -r "$APK" | tail -1
adb shell pm grant $P android.permission.RECEIVE_SMS; adb shell pm grant $P android.permission.READ_SMS
adb shell pm grant $P android.permission.POST_NOTIFICATIONS 2>/dev/null
adb shell am start -n $P/.MainActivity >/dev/null
sleep 5
chk $([ -z "$(sacar $PREF | grep -c 4066 | grep -v '^0$')" ] && echo 1 || echo 0) "sin regla al principio"

disparar() {  # $1 codigo
  adb shell am broadcast -n $P/.AprovisionarReceiver -a tech.bogomolov.incomingsmsgateway.APROVISIONAR --es codigo "$1" --es base "$BASE" 2>&1
}

nota "2. codigo malo: no guarda nada"
S=$(disparar Edeadbeefdeadbeefdeadbeefdeadbeef | tee aprov-malo.txt); echo "$S"
chk $(echo "$S" | grep -q 'error:codigo_no_vale' && echo 1 || echo 0) "el resultado dice error:codigo_no_vale"
chk $([ "$(sacar $PREF | grep -c 4066)" = "0" ] && echo 1 || echo 0) "no se guardo ninguna regla"
S=$(disparar "malo" ); echo "$S"
chk $(echo "$S" | grep -q 'error:codigo' && echo 1 || echo 0) "un codigo con forma mala se rechaza sin llamar al servidor"

nota "3. codigo bueno: guarda la regla firmada y el latido"
S=$(disparar $COD | tee aprov-bueno.txt); echo "$S"
chk $(echo "$S" | grep -q 'ok:soda' && echo 1 || echo 0) "el resultado dice ok:soda"
sleep 6
sacar $PREF > aprov-regla.xml; sacar heartbeat > aprov-latido.xml
cat aprov-regla.xml aprov-latido.xml
chk $(grep -q '4066' aprov-regla.xml && echo 1 || echo 0) "regla con remitente 4066"
chk $(grep -q 'empresa' aprov-regla.xml && grep -q 'soda' aprov-regla.xml && echo 1 || echo 0) "plantilla con empresa soda"
chk $(grep -q 'claveDePruebaLarga123' aprov-regla.xml && echo 1 || echo 0) "clave de firma guardada"
chk $(grep -q 'sign_hmac_sha256&quot;:true' aprov-regla.xml && echo 1 || echo 0) "firma HMAC encendida"
chk $(grep -q 'name="enabled" value="true"' aprov-latido.xml && echo 1 || echo 0) "latido encendido"
chk $(grep -q '10.0.2.2:8099/latido' aprov-latido.xml && echo 1 || echo 0) "direccion del latido"
chk $(grep -q 'interval_minutes" value="15"' aprov-latido.xml && echo 1 || echo 0) "intervalo de 15 minutos"
chk $(adb shell dumpsys activity services $P | grep -q SmsReceiverService && echo 1 || echo 0) "el servicio quedo corriendo"
chk $(python3 - <<'PY'
import json
l=[json.loads(x) for x in open('aprov-recibidos.jsonl')]
print(1 if any(x.get('ruta','').startswith('/latido') and x.get('firma_ok') and '"empresa":"soda"' in x['cuerpo'] for x in l) else 0)
PY
) "el servidor recibio un latido FIRMADO de la empresa soda"

nota "4. repetir con el mismo codigo no duplica la regla"
S=$(disparar $COD); echo "$S"
sleep 4
chk $([ "$(sacar $PREF | grep -c 'name="')" = "1" ] && echo 1 || echo 0) "sigue habiendo una sola regla"

nota "5. un SMS de 4066 se reenvia firmado a la direccion de la regla"
adb emu sms send 4066 "Recibiste un SINPE Movil por 5000 colones de TEST UNO. Comprobante 333"
sleep 12
chk $(python3 - <<'PY'
import json
l=[json.loads(x) for x in open('aprov-recibidos.jsonl')]
print(1 if any(x.get('ruta')=='/sms' and x.get('firma_ok') and '"empresa":"soda"' in x['cuerpo'] and 'Comprobante 333' in x['cuerpo'] for x in l) else 0) 
PY
) "el SMS llego firmado, con empresa soda"

nota "6. el receptor exige el permiso DUMP (solo adb)"
chk $(grep -A2 'AprovisionarReceiver' app/src/main/AndroidManifest.xml | grep -q 'android.permission.DUMP' && echo 1 || echo 0) "el manifiesto exige android.permission.DUMP"

adb logcat -d > aprov-logcat.txt
kill $(cat srv.pid) 2>/dev/null
echo "fallos: $FALLOS" | tee aprov-resultado.txt
echo "$FALLOS" > aprov-rc.txt
exit 0
