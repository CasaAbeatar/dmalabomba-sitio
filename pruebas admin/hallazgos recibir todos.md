# Por recibir para todos los productos (16 dic 2026)

Datos: 78 líneas pendientes reales de producción (solo select: fact.inv_lineas_desde + fact.inv_sug_conjunto, lo mismo que arma fx_inv_pendientes).
Clasificación por la sugerencia de cada línea (la regla de «segura» del código no cambió):
- 36 líneas por valor (comida, carnes, empaques, limpieza, verduras, snacks) con rubro por CABYS o memoria: ya eran «lista», pero las ámbar abrían el formulario debajo.
- 24 líneas con «No es de inventario» sugerido (utensilios, tinta, TV, USB): formulario abierto con alerta roja.
- 7 sin ninguna pista (llantas, papel higiénico Charmin, escamador): «Falta escoger el rubro», formulario abierto.
- 7 bebidas o lácteos (unitarios) sin artículo: formulario abierto.
- 4 unitarios con artículo débil (solo CABYS, nombre): pregunta solo si había 2 conversiones; si no, formulario abierto.
Modo anterior: pregunta con dos respuestas solo para las bebidas con 2 conversiones posibles (máximo ~4 de 78); unas 42 líneas (24+7+7+4) caían en formulario y las ámbar listas lo abrían también.
Modo nuevo: 0 líneas con formulario abierto; 78 = fila lista o una pregunta con un botón.
(Cifras por clasificación de la sugerencia, no por ejecutar la pantalla real: fx_inv_factura exige sesión.)
