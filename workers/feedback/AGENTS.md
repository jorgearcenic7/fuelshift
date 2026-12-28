# Instrucciones del Worker de sugerencias

Complementan [las reglas raíz](../../AGENTS.md). Antes de cambiar comportamiento,
consultar [ADR 0013](../../docs/decisions/0013-sugerencias.md).

- `src/index.ts` es la entrada; límites y conservación viven en `src/policy.ts`.
  El contrato compartido con la web está en `src/domain/feedback.ts`.
- Conservar el orden: interruptor y origen, tamaño, trampa, contrato, Turnstile,
  reserva atómica del límite y guardado. Nada anterior a la reserva puede leer ni
  escribir en D1: los intentos rechazados no deben gastar la cuota de la cuenta.
  Un fallo nunca guarda una sugerencia sin verificar; si falla el guardado, se
  libera la reserva. El límite debe seguir en una sola sentencia: contar y
  guardar por separado permite superarlo con envíos simultáneos.
- Las imágenes ([ADR 0023](../../docs/decisions/0023-imagenes-en-sugerencias.md)) se
  guardan después del mensaje y nunca lo bloquean: sin sitio o sin tabla, se responde
  con cuántas se han guardado. Solo JPEG, redibujado por el navegador.
- No registrar mensajes, correos, IP ni tokens. No guardar el identificador
  seudónimo junto a la sugerencia. No activar Workers Logs.
- Los plazos de `FEEDBACK_POLICY` deben coincidir con la política de privacidad
  publicada y con la ADR. Cambiarlos exige actualizar todas. `purgeEveryHours`
  debe coincidir con `crons` de `wrangler.toml` (lo comprueba una prueba).
- Probar con `npm test -- workers/feedback/test` desde la raíz, con D1 simulado
  sobre SQLite de Node y Turnstile simulado. No usar claves ni recursos reales.
- La base D1 (jurisdicción UE), el widget y los secretos ya existen y los gestiona
  el propietario. No recrearlos, no cambiar `database_id` ni la jurisdicción, no
  leer secretos y no desplegar ni cambiar `FEEDBACK_ENABLED` sin autorización
  expresa del propietario.
