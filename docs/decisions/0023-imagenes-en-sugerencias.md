# 0023. Imágenes en Sugerencias

Estado: **Propuesta** (28 de diciembre de 2026). El propietario ha pedido poder adjuntar
archivos en Sugerencias. Fusionar la PR la acepta; aplicar la migración y desplegar siguen
siendo suyos. Amplía la [ADR 0013](0013-sugerencias.md) y la
[ADR 0015](0015-capacidad-sugerencias.md), que no se reescriben.

## Contexto

Un error se explica antes con una captura que con un texto. D1 solo puede usarse para las
sugerencias, y una imagen adjunta forma parte de una. R2, el almacén de archivos de Cloudflare,
no se usa: añadiría un servicio nuevo que hoy el proyecto no necesita.

## Decisión

- **Solo imágenes**, hasta dos por sugerencia, de 250 KB cada una como máximo. No se admiten PDF
  ni otros archivos: no se pueden limpiar en el navegador y abrirlos en el panel sería un riesgo.
- El navegador las reduce (1600 px de lado mayor) y las redibuja como JPEG. Así desaparecen la
  ubicación, la fecha y el modelo de móvil, y nunca se sube la foto original.
- El Worker acepta únicamente base64 con cabecera JPEG y tamaño dentro del límite, después de
  las mismas comprobaciones de siempre. El cuerpo máximo pasa de 16 KB a unos 683 KB.
- Tabla `suggestion_images` en la misma base (migración 0003), una fila por imagen.
- Techo de **400 imágenes conservadas**: unos 133 MB en base64. Con los 82 MB estimados para
  5000 mensajes quedan por debajo de la mitad de los 500 MB de D1 Free.
- Se borran a los **90 días**, y en la purga siguiente si se elimina la sugerencia.
- El mensaje se guarda primero. Si no caben las imágenes o falla su guardado, la respuesta dice
  cuántas se han guardado y la web lo avisa.
- `GET /sugerencias` devuelve cuántas admite el Worker publicado. La web lo consulta al abrir el
  formulario y no ofrece el campo a un Worker que no las conozca.
- El panel privado muestra las imágenes bajo demanda, desde su propio origen.

## Consecuencias

- Sigue costando 0 €. No cambian los límites de envíos, Turnstile ni la retención del mensaje.
- El Worker lee y valida cuerpos mayores con los 10 ms de CPU del plan Free. Solo se ha probado
  en local: conviene mirar el uso de CPU tras los primeros envíos reales.
- La imagen puede mostrar datos personales que el usuario no haya tapado. El formulario y la
  política de privacidad lo advierten.

Fuente: [límites de D1](https://developers.cloudflare.com/d1/platform/limits/) (500 MB por base en
Free y 2 MB por fila), consultados el 28-12-2026.
