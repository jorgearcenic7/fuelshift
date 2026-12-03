// Créditos de la cartografía en una línea, con enlaces. En Rutas, con la hoja
// móvil abierta, sustituyen al control de atribución de MapLibre: la hoja y
// los controles lo tapaban en alguna de sus tres posiciones. Así quedan
// siempre visibles y enfocables.
export function MapCredits({ className = "" }: { className?: string }) {
  return (
    <p className={`map-credits ${className}`} data-map-credits>
      <a href="https://openfreemap.org/" target="_blank" rel="noreferrer">
        OpenFreeMap
      </a>{" "}
      <a href="https://openmaptiles.org/" target="_blank" rel="noreferrer">
        © OpenMapTiles
      </a>{" "}
      Datos de{" "}
      <a
        href="https://www.openstreetmap.org/copyright"
        target="_blank"
        rel="noreferrer"
      >
        © OpenStreetMap
      </a>
    </p>
  );
}
