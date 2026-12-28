// Política de privacidad. Describe solo el tratamiento real de FuelShift 1.2.0;
// cualquier cambio de proveedores, del Worker de rutas o de los datos enviados
// debe reflejarse aquí (ADR 0007). Fuentes consultadas el 27 de noviembre de 2026.
import type { Metadata } from "next";
import type { ReactNode } from "react";

import { pageMetadata } from "@/app/site-metadata";
import { AnalyticsPreferencesButton } from "@/components/analytics/analytics-preferences-button";
import { SiteFooter } from "@/components/layout/site-footer";
import { SiteHeader } from "@/components/layout/site-header";
import { SkipLink } from "@/components/layout/skip-link";
import {
  analyticsServiceConfig,
  webAnalyticsToken,
} from "@/data/analytics-client";
import { feedbackServiceConfig } from "@/data/feedback-client";
import { PRIVACY_CONTROLLER } from "@/domain/privacy-controller";

export const metadata: Metadata = pageMetadata({
  title: "Privacidad | FuelShift",
  description:
    "Qué datos trata FuelShift, con qué proveedores, durante cuánto tiempo y cómo ejercer tus derechos.",
  path: "/privacidad/",
});

const UPDATED_AT = "28 de diciembre de 2026";

const CONTROLLER = PRIVACY_CONTROLLER;

const LINK =
  "text-accent hover:text-accent-strong font-medium underline underline-offset-2";

function External({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a className={LINK} href={href} target="_blank" rel="noreferrer">
      {children}
    </a>
  );
}

function Section({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="mt-10">
      <h2 id={id} className="text-ink text-xl font-semibold tracking-tight">
        {title}
      </h2>
      <div className="text-ink-2 mt-3 space-y-3 text-[0.9375rem] leading-7">
        {children}
      </div>
    </section>
  );
}

const RETENTION: readonly (readonly [string, string, string])[] = [
  [
    "Seudónimo de tu conexión (hash con secreto de la IP; en IPv6, de su red /64) y clave de cada consulta",
    "Servicio de rutas de FuelShift (Cloudflare Durable Objects)",
    "Unas 48 h. Los borra una alarma automática, que puede retrasarse algo",
  ],
  [
    "Registros contables sin identificador (servicio, créditos y hora)",
    "Servicio de rutas de FuelShift",
    "48 h. Un cobro sin liquidar se conserva, sin identificador, hasta reconciliarlo",
  ],
  [
    "Cuerpo, cabeceras, IP y hora de cada petición de rutas o direcciones",
    "Geoapify",
    "En general, no más de 24 h. Hasta 2 meses ante actividad sospechosa o fraudulenta",
  ],
  [
    "IP y datos técnicos de cada visita y petición",
    "Cloudflare",
    "Según la política de Cloudflare, que no publica un plazo concreto",
  ],
  [
    "Ubicación y rutas calculadas",
    "Tu navegador, en memoria",
    "Hasta cerrar o recargar la página. No se guardan en el dispositivo",
  ],
  [
    "Perfiles de vehículo de Rutas: nombre, combustible, depósito o batería, consumo, reserva, nivel al salir, conectores, curva de carga, tarifas personalizadas y perfil seleccionado",
    "Tu navegador (almacenamiento local, «fuelshift:planificador:vehiculos»)",
    "Hasta que los elimines o borres los datos del sitio. No se envían a ningún servicio",
  ],
  [
    "Hasta seis búsquedas geográficas seleccionadas, sin coordenadas",
    "Tu navegador (almacenamiento local, «fuelshift:lugares:v1»)",
    "Hasta que las borres en el mapa o se sustituyan. Solo al pedir una búsqueda externa se envía el texto al servicio de direcciones",
  ],
  [
    "Favoritos: identificadores públicos de las gasolineras y puntos de recarga que guardas, sin fechas ni identificador tuyo",
    "Tu navegador (almacenamiento local, «fuelshift.favoritos»)",
    "Hasta que los quites o borres los datos del sitio. No se envían a ningún servicio",
  ],
  [
    "Descuentos por marca que apuntas: rótulo, tipo (céntimos o porcentaje) e importe",
    "Tu navegador (almacenamiento local, «fuelshift:descuentos:v1»)",
    "Hasta que los quites o borres los datos del sitio. No se envían a ningún servicio",
  ],
];

export default function PrivacidadPage() {
  const eventsEnabled = analyticsServiceConfig() !== null;
  const webAnalyticsEnabled = webAnalyticsToken() !== null;
  const feedbackEnabled = feedbackServiceConfig() !== null;
  const analyticsEnabled = eventsEnabled || webAnalyticsEnabled;
  const retention = [...RETENTION];
  if (webAnalyticsEnabled)
    retention.push([
      "Visitas a páginas y rendimiento sin identificador de usuario",
      "Cloudflare Web Analytics, consulta privada",
      "Hasta seis meses",
    ]);
  if (eventsEnabled)
    retention.push([
      "Etiquetas de acciones sin texto libre ni identificador",
      "Cloudflare Analytics Engine, consulta privada",
      "Tres meses",
    ]);
  if (analyticsEnabled)
    retention.push([
      "Tu elección sobre la analítica (aceptada o rechazada) y el día en que la tomaste, sin identificador",
      "Tu navegador (almacenamiento local, «fuelshift.analitica»)",
      "24 meses como máximo; después se vuelve a preguntar. Puedes cambiarla cuando quieras",
    ]);
  if (webAnalyticsEnabled)
    retention.push([
      "Que pulsaste «No, gracias» en la invitación a Cloudflare Web Analytics y el día, sin identificador",
      "Tu navegador (almacenamiento local, «fuelshift.analitica.invitacion»)",
      "24 meses como máximo; después puede volver a aparecer",
    ]);
  if (feedbackEnabled)
    retention.push(
      [
        "Tipo, mensaje, contexto y estado de la sugerencia",
        "Cloudflare D1",
        "365 días y hasta una hora adicional para la purga; historial técnico 7 días más",
      ],
      [
        "Correo opcional para responder a una sugerencia",
        "Cloudflare D1",
        "180 días y hasta una hora adicional para la purga; historial técnico 7 días más",
      ],
      [
        "Imágenes opcionales de una sugerencia",
        "Cloudflare D1",
        "90 días y hasta una hora adicional para la purga; historial técnico 7 días más",
      ],
      [
        "Seudónimo de red sin enlace con la sugerencia",
        "Cloudflare D1",
        "24 horas y hasta una hora adicional para la purga; historial técnico 7 días más",
      ],
      [
        "Dato técnico de Turnstile (cf.turnstile.u), solo si envías una sugerencia",
        "Tu navegador (almacenamiento local de challenges.cloudflare.com)",
        "Cloudflare no publica su duración. Puedes borrarlo con los datos de los sitios",
      ],
    );
  return (
    <div className="min-h-screen">
      <SkipLink />
      <SiteHeader active={null} />
      <main id="contenido" className="mx-auto max-w-3xl px-4 py-12 sm:px-6">
        <h1 className="text-ink text-3xl font-semibold tracking-tight sm:text-4xl">
          Privacidad
        </h1>
        <p className="text-muted mt-2 text-sm">
          Última actualización: {UPDATED_AT}.
        </p>
        <p className="text-ink-2 mt-6 text-[0.9375rem] leading-7">
          FuelShift no tiene cuentas de usuario ni publicidad.
          {feedbackEnabled
            ? " No instala cookies propias; el formulario de sugerencias solo carga el servicio antispam de Cloudflare, que guarda datos técnicos en tu navegador, solo al enviar una sugerencia."
            : " No usa cookies."}
          {!analyticsEnabled && " No carga herramientas de analítica."}
          {analyticsEnabled &&
            " La medición descrita más abajo es agregada, no utiliza cookies ni identificadores de usuario y puedes rechazarla."}{" "}
          La mayoría de funciones se ejecutan en tu navegador con datos públicos
          de MITECO. Aquí se explican los pocos datos personales que se tratan y
          quién los recibe.
        </p>

        <Section id="responsable" title="Responsable del tratamiento">
          {CONTROLLER ? (
            <p>
              {CONTROLLER.name}. Contacto: {CONTROLLER.contact}.
            </p>
          ) : (
            <p
              role="note"
              className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-amber-950"
            >
              Pendiente: el titular de FuelShift todavía no ha publicado su
              identidad ni un medio de contacto para cuestiones de privacidad.
            </p>
          )}
        </Section>

        <Section id="visita" title="Al visitar la web">
          <p>
            La web es un sitio estático alojado en Cloudflare Pages. Para
            entregarte las páginas y protegerlas frente a ataques, Cloudflare
            trata tu dirección IP y los datos técnicos de cada petición (página
            pedida, navegador y hora). FuelShift no recibe esos datos de forma
            individual.
          </p>
          <p>
            El mapa descarga su cartografía directamente de{" "}
            <External href="https://openfreemap.org/">OpenFreeMap</External>,
            que recibe tu IP y la zona del mapa que consultas, sin cuenta ni
            clave.
          </p>
        </Section>

        {analyticsEnabled ? (
          <Section id="analitica" title="Analítica privada">
            {webAnalyticsEnabled ? (
              <p>
                Cloudflare Web Analytics mide páginas visitadas y rendimiento.
                Sus visitas no identifican personas únicas. Según su
                documentación, no usa cookies ni almacenamiento del navegador, y
                descarta la IP recibida por el servicio RUM sin guardarla en sus
                bases de datos o logs. Sus gráficos pueden usar muestreo y
                omitir visitas bloqueadas por el navegador. Los datos pueden
                procesarse fuera de la UE.
              </p>
            ) : null}
            {eventsEnabled ? (
              <p>
                El colector de FuelShift registra únicamente tres etiquetas de
                un catálogo cerrado (acción, sección de la web y categoría) y
                cuántas veces se repitió cada combinación en un mismo envío.
                Permite contar filtros, búsquedas sin resultados, planes
                calculados, estrategias y errores funcionales. También cuenta,
                por separado y una vez por visita, el país que deduce
                Cloudflare, el tipo de dispositivo (móvil, tableta u ordenador)
                y la clase de procedencia (directa, buscador, red social u otra
                web), sin la dirección de origen. No envía direcciones,
                coordenadas, texto de búsquedas, importes, mensajes, correos,
                identificadores ni trazas de errores. No lee ni conserva IP,
                agente de usuario o cookies en el código de analítica.
                Cloudflare recibe la IP al transportar la petición, como en
                cualquier servicio web. Estos datos se conservan tres meses en
                Analytics Engine y pueden procesarse fuera de la UE. No permiten
                contar personas únicas ni reconstruir trayectos.
              </p>
            ) : null}
            <p>
              La finalidad es conocer el uso y el funcionamiento de la
              aplicación de forma agregada, sin perfiles individuales. No
              cruzamos estos datos ni los usamos para publicidad.
            </p>
            {eventsEnabled ? (
              <p>
                El recuento de FuelShift está activo sin pedirte permiso. Es
                medición de audiencia limitada a estadísticas agregadas, con
                base en el interés legítimo en conocer y mejorar el servicio
                (art. 6.1.f RGPD). Puedes oponerte en cualquier momento con
                «Rechazar».
              </p>
            ) : null}
            {webAnalyticsEnabled ? (
              <p>
                Cloudflare Web Analytics solo se carga si pulsas «Aceptar», aquí
                o en la invitación que aparece en el mapa y al pie de las
                páginas. Su base jurídica es tu consentimiento (art. 22.2 LSSI y
                art. 6.1.a RGPD) y puedes retirarlo con la misma facilidad.
              </p>
            ) : null}
            <p>
              Si rechazas, se detiene toda la medición, también en las demás
              pestañas abiertas, y la web funciona igual; si Web Analytics
              estaba cargado, la página se recarga. Si tu navegador envía Do Not
              Track o Global Privacy Control, no medimos nada. Tu elección se
              guarda en este navegador, sin identificador, durante 24 meses como
              máximo. Las mediciones están limitadas y pueden ser estimaciones.
            </p>
            <AnalyticsPreferencesButton showStatus />
          </Section>
        ) : null}

        {feedbackEnabled ? (
          <Section id="sugerencias" title="Sugerencias">
            <p>
              El formulario envía el tipo, mensaje y contexto que muestra antes
              de enviar. No incluyas datos personales innecesarios. No enviamos
              tu ubicación ni el texto buscado como contexto. Un reporte desde
              una ficha incluye siempre el motivo y el identificador público de
              esa instalación. La finalidad es revisar tu sugerencia, con base
              en el interés legítimo en mejorar el servicio (art. 6.1.f RGPD).
              El correo es opcional: solo lo guardamos si marcas la casilla que
              autoriza a usarlo para responderte (consentimiento, art. 6.1.a
              RGPD), y puedes enviar la sugerencia sin él. Puedes retirar ese
              consentimiento escribiendo al responsable. El seudónimo de red se
              basa en el interés legítimo en proteger el formulario frente a
              abusos (art. 6.1.f RGPD).
            </p>
            <p>
              Puedes añadir hasta dos imágenes, con la misma finalidad y base
              jurídica que el mensaje. Tu navegador las reduce y las redibuja
              antes de enviarlas, así que no llevan la ubicación, la fecha ni
              los datos de la cámara. Lo que se ve en ellas sí se envía: tapa
              nombres, matrículas o cualquier dato que no quieras compartir. Al
              abrir el formulario se consulta, sin enviar datos tuyos, si el
              servicio admite imágenes.
            </p>
            <p>
              Cloudflare aloja el Worker y D1 como encargado del tratamiento. La
              base de datos D1 está creada con jurisdicción de la Unión Europea:
              según la documentación de Cloudflare, se ejecuta y guarda sus
              datos solo en la UE. Esa garantía se limita a la base de datos: el
              Worker que recibe el envío puede ejecutarse en cualquier centro de
              datos de Cloudflare, y la documentación no detalla aparte dónde se
              guarda el historial técnico de recuperación.
            </p>
            <p>
              Para evitar abusos, Cloudflare Turnstile comprueba que no eres un
              robot. No se descarga al visitar la web ni al abrir el formulario:
              solo si pulsas «Enviar», con la explicación de lo que hace junto
              al botón. Su base jurídica es esa acción expresa e informada (art.
              22.2 LSSI y art. 6.1.a RGPD). Si prefieres no usarlo, puedes
              enviarnos la sugerencia por correo al responsable. Turnstile trata
              señales como tu IP, la huella TLS y el navegador. Cloudflare actúa
              como encargado para esa comprobación y como responsable
              independiente al mejorar su detección de robots (consulta su{" "}
              <External href="https://www.cloudflare.com/turnstile-privacy-policy/">
                anexo de privacidad de Turnstile
              </External>
              ). Estas señales pueden tratarse fuera de la UE, con los
              mecanismos de transferencia descritos más abajo.
            </p>
            <p>
              En nuestras comprobaciones con Chrome (diciembre de 2026), el
              widget guardó un dato técnico, «cf.turnstile.u», en el
              almacenamiento local del dominio challenges.cloudflare.com, tanto
              en una ventana normal como en una de incógnito. En la de incógnito
              no aparecieron cookies de ese dominio; en la normal se vieron
              cuatro cookies de Cloudflare cuyo origen no pudimos determinar.
              Cloudflare no documenta el contenido ni la duración de ese dato, y
              el resultado puede variar con otro navegador o si Cloudflare
              cambia el servicio. Puedes borrarlo desde los datos de los sitios
              de tu navegador.
            </p>
            <p>
              Las sugerencias se conservan 365 días, el correo 180 días, las
              imágenes 90 días y el seudónimo de red 24 horas, con purga en la
              hora siguiente. El seudónimo no se enlaza con la sugerencia. D1
              conserva un historial técnico de recuperación de siete días
              adicionales, también tras una supresión solicitada. Puedes pedir
              acceso, corrección o borrado en el contacto indicado arriba.
            </p>
            <p>
              El responsable puede añadir notas, un estado y un borrador de
              respuesta al tramitar la sugerencia en un panel de acceso privado.
              Ese seguimiento se elimina junto con la sugerencia y guarda su
              fecha original de conservación.
            </p>
          </Section>
        ) : null}

        <Section id="ubicacion" title="Tu ubicación">
          <p>
            Solo se usa si pulsas el botón de ubicación y das permiso en el
            navegador. Sirve para ordenar las gasolineras por distancia y se
            queda en tu navegador durante la visita. Únicamente sale de él si
            calculas un repostaje (siguiente apartado) o si abres «Cómo llegar»
            en una ficha: Google Maps y{" "}
            <External href="https://wiki.osmfoundation.org/wiki/Privacy_Policy">
              OpenStreetMap
            </External>{" "}
            reciben en el enlace tu punto de salida y el destino; Waze y Apple
            Maps, solo el destino. Lo mismo ocurre con un enlace de navegación
            de un itinerario de Rutas (siguiente apartado). A partir de ahí se
            aplica la política de privacidad de ese servicio.
          </p>
        </Section>

        <Section id="favoritos" title="Favoritos y enlaces para compartir">
          <p>
            Si pulsas «Guardar en favoritos» en la ficha de una gasolinera o de
            un punto de recarga, se guarda su identificador público (el de
            MITECO o el del registro RIPREE) en el almacenamiento local de este
            navegador, con la clave «fuelshift.favoritos». No se guardan
            coordenadas, búsquedas, fechas ni ningún identificador tuyo, y no se
            envía a ningún servidor ni se sincroniza con otros dispositivos. Se
            borran al quitarlos de favoritos o al borrar los datos del sitio en
            tu navegador. Si el navegador bloquea ese almacenamiento, los
            favoritos duran solo hasta cerrar la página.
          </p>
          <p>
            No es una cookie, pero sí almacenamiento en tu dispositivo. Se usa
            únicamente para prestar el servicio que pides de forma expresa al
            pulsar el botón, no para medir ni personalizar. Según la
            interpretación habitual del art. 22.2 LSSI, que exceptúa el
            almacenamiento estrictamente necesario para un servicio solicitado
            expresamente, no requiere consentimiento.
          </p>
          <p>
            «Compartir» crea un enlace a FuelShift que solo contiene el
            identificador público de la instalación (por ejemplo,
            «?gasolinera=1234»). No incluye tu ubicación, búsquedas, filtros ni
            favoritos. Si el navegador lo permite, se abre su menú de compartir;
            si no, el enlace se copia al portapapeles. Lo que ocurra después
            depende de la aplicación con la que lo compartas.
          </p>
        </Section>

        <Section id="repostaje" title="Repostar cerca de mí y planificar rutas">
          <p>
            Solo cuando pulsas «Calcular ahorro», «Calcular» en Rutas,
            «Confirmar con la ruta real» o buscas una dirección, tu navegador
            envía al servicio de rutas de FuelShift (un Worker de Cloudflare) el
            punto de salida redondeado a unos 11 m, el destino si lo hay y las
            coordenadas de hasta 15 gasolineras o instalaciones de recarga (al
            confirmar un itinerario, las de sus paradas, hasta 4), o el texto de
            la dirección. El servicio los reenvía a{" "}
            <External href="https://www.geoapify.com/privacy-policy/">
              Geoapify
            </External>{" "}
            para calcular distancias, tiempos y sugerencias de direcciones. No
            reenvía tu IP ni las cabeceras de tu navegador: Geoapify recibe la
            petición desde Cloudflare.
          </p>
          <p>
            En los campos de salida y destino de Rutas, los municipios se
            sugieren con los datos oficiales ya descargados, sin enviar lo que
            escribes, y se sitúan en una de sus gasolineras (punto aproximado).
            Si el texto no coincide con un municipio, tras una breve pausa al
            escribir (o al pulsar Intro o buscar) se envía también como búsqueda
            de dirección, con las mismas condiciones; como mucho unas pocas
            veces por visita sin que lo pidas, y nunca tu ubicación. El buscador
            lo indica antes de la primera consulta.
          </p>
          <p>
            FuelShift no guarda trayectos ni direcciones legibles y no activa
            registros de las peticiones del servicio de rutas. Para limitar
            abusos y no superar la cuota gratuita del proveedor, guarda unas 48
            h un seudónimo de tu conexión y una clave de cada consulta. Ambos se
            calculan con un secreto y no permiten recuperar la consulta ni la
            IP.
          </p>
          <p>
            Los perfiles de vehículo de Rutas (el nombre que les pongas,
            combustible, depósito o batería, consumo, reserva, nivel al salir,
            conectores, curva y tarifas personalizadas) y cuál está seleccionado
            se guardan solo en tu navegador (almacenamiento local) para no tener
            que repetirlos; puedes eliminarlos desde el propio planificador o
            con los datos del sitio. Guardar cambios no envía esos datos a
            ningún servicio. En el perfil eléctrico retira la estimación
            anterior y volver a calcular consulta las rutas con las coordenadas
            indicadas arriba; en el de combustión, el viaje ya calculado se
            actualiza en tu navegador sin nuevas consultas, salvo si cambias de
            combustible, que exige calcularlo de nuevo.
          </p>
          <p>
            Los enlaces de navegación de un itinerario abren otra aplicación con
            coordenadas en el enlace: Google Maps, las de salida, paradas y
            destino; Waze, solo las de la primera parada o el destino. Solo se
            envían si los pulsas, y a partir de ahí se aplica la política de
            privacidad de ese servicio.
          </p>
        </Section>

        <Section id="finalidad" title="Finalidad y base jurídica">
          <p>
            Servir la web, protegerla frente a abusos y calcular las rutas que
            pides se basa en el interés legítimo de ofrecer un servicio público,
            gratuito y seguro (art. 6.1.f del RGPD). Las rutas solo se calculan
            a petición tuya y la ubicación requiere, además, el permiso del
            navegador. No se elaboran perfiles, no se toman decisiones
            automatizadas con efectos sobre ti y no se ceden datos con fines
            comerciales.
          </p>
        </Section>

        <Section id="proveedores" title="Proveedores y transferencias">
          <ul className="list-disc space-y-3 pl-5">
            <li>
              <strong>Cloudflare, Inc.</strong> (EE. UU.): aloja la web y el
              servicio de rutas como encargado del tratamiento, según su{" "}
              <External href="https://www.cloudflare.com/cloudflare-customer-dpa/">
                acuerdo de tratamiento de datos
              </External>
              , que su{" "}
              <External href="https://www.cloudflare.com/terms/">
                contrato de suscripción Self-Serve
              </External>{" "}
              incorpora por referencia (apartado 6.1). Ese contrato rige también
              los servicios gratuitos (apartado 2.6). Las transferencias a EE.
              UU. se amparan en el Marco de Privacidad de Datos UE-EE. UU. y, en
              su defecto, en cláusulas contractuales tipo. Para la seguridad y
              el funcionamiento de su red, Cloudflare actúa como responsable
              según su{" "}
              <External href="https://www.cloudflare.com/privacypolicy/">
                política de privacidad
              </External>
              .
            </li>
            <li>
              <strong>Geoapify (KEPTAGO LTD, Chipre)</strong>: calcula rutas y
              direcciones como encargado del tratamiento. Su{" "}
              <External href="https://www.geoapify.com/data-processing-agreement/">
                acuerdo de tratamiento de datos
              </External>{" "}
              estándar se aplica automáticamente a la cuenta gratuita de
              FuelShift, según confirmó Geoapify por escrito el 27 de noviembre
              de 2026. Según ese acuerdo, el tratamiento se realiza en la UE y
              sus subencargados incluyen Cloudflare (Cloudflare, Inc. y
              Cloudflare Germany GmbH) para las peticiones a api.geoapify.com,
              la dirección que usa FuelShift.
            </li>
            <li>
              <strong>OpenFreeMap</strong>: cartografía del mapa, que tu
              navegador descarga directamente.
            </li>
          </ul>
        </Section>

        <Section id="conservacion" title="Plazos de conservación">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[36rem] border-collapse text-left text-sm leading-6">
              <caption className="sr-only">
                Datos conservados, lugar y plazo
              </caption>
              <thead>
                <tr className="border-line border-b">
                  <th scope="col" className="py-2 pr-4 font-semibold">
                    Datos
                  </th>
                  <th scope="col" className="py-2 pr-4 font-semibold">
                    Dónde
                  </th>
                  <th scope="col" className="py-2 font-semibold">
                    Plazo
                  </th>
                </tr>
              </thead>
              <tbody>
                {retention.map(([data, place, period]) => (
                  <tr key={data} className="border-line border-b align-top">
                    <td className="py-2 pr-4">{data}</td>
                    <td className="py-2 pr-4">{place}</td>
                    <td className="py-2">{period}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>

        <Section id="derechos" title="Tus derechos">
          <p>
            Puedes ejercer los derechos de acceso, rectificación, supresión,
            oposición, limitación y portabilidad ante el responsable
            {CONTROLLER ? ` (${CONTROLLER.contact})` : ""}. Los seudónimos del
            servicio de rutas no permiten identificarte y se borran en unas 48
            h; normalmente no permiten asociar datos a tu persona.{" "}
            {feedbackEnabled
              ? "Si has enviado una sugerencia con correo, el responsable podrá atender tu solicitud sobre ese envío. "
              : ""}
            También puedes reclamar ante la{" "}
            <External href="https://www.aepd.es/">
              Agencia Española de Protección de Datos
            </External>
            .
          </p>
        </Section>
      </main>
      <SiteFooter />
    </div>
  );
}
