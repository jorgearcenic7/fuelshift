/**
 * Reglas de especulación: al apuntar o empezar a tocar un enlace del menú, el
 * navegador prepara esa pantalla y el cambio es casi inmediato. Solo secciones
 * propias; ni el acceso privado ni otros sitios. Los navegadores sin soporte
 * (Safari, Firefox) las ignoran y navegan como siempre, y Chrome no las aplica
 * con ahorro de datos o de batería.
 */
const RULES = JSON.stringify({
  prerender: [
    {
      where: {
        and: [
          { selector_matches: "nav a, .site-header a" },
          { href_matches: ["/", "/rutas/", "/comparador/", "/estadisticas/"] },
        ],
      },
      eagerness: "moderate",
    },
  ],
});

export function NavigationHints() {
  return (
    <script
      type="speculationrules"
      // Texto fijo del propio código, sin datos externos.
      dangerouslySetInnerHTML={{ __html: RULES }}
    />
  );
}
