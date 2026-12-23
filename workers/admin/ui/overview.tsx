import { useState } from "react";
import {
  statuses,
  type Analytics,
  type Inbox,
  type Status,
  type System,
} from "../contract";
import { activityTotals, Ranking } from "./analytics";
import { useResource } from "./api";
import {
  Available,
  Badge,
  Empty,
  Heading,
  Icon,
  Loaded,
  More,
  number,
  Panel,
  Refresh,
  SuggestionLink,
  Time,
} from "./view";

const countsLabel: Record<Status, string> = {
  nueva: "Nuevas",
  en_revision: "En revisión",
  corregida: "Corregidas",
  denegada: "Denegadas",
};

export function Overview() {
  const [generation, setGeneration] = useState(0);
  const inbox = useResource<Inbox>("/api/inbox", generation);
  const analytics = useResource<Analytics>(
    "/api/analytics?period=7d",
    generation,
  );
  const system = useResource<System>("/api/system", generation);
  const refresh = () => setGeneration((n) => n + 1);
  return (
    <>
      <Heading title="Resumen">
        <Refresh action={refresh} />
      </Heading>
      <section className="summary-stats" aria-label="Sugerencias por estado">
        <div className="section-heading">
          <h2>Sugerencias por estado</h2>
          <More href="#sugerencias">Abrir bandeja</More>
        </div>
        <Loaded load={inbox} retry={refresh}>
          {({ counts }) => (
            <div className="count-grid">
              {statuses.map((status) => (
                <a
                  key={status}
                  className={`count-card count-${status}`}
                  href={`#sugerencias?estado=${status}`}
                >
                  <span>
                    <i aria-hidden="true" />
                    {countsLabel[status]}
                  </span>
                  <strong>{number(counts[status])}</strong>
                </a>
              ))}
            </div>
          )}
        </Loaded>
      </section>
      <div className="overview-grid">
        <Panel title="Sugerencias recientes" className="recent-panel">
          <Loaded load={inbox}>
            {({ recent }) =>
              recent.length ? (
                <ul className="recent-list">
                  {recent.map((item) => (
                    <li key={item.id}>
                      <SuggestionLink item={item} />
                    </li>
                  ))}
                </ul>
              ) : (
                <Empty>La bandeja todavía no contiene sugerencias.</Empty>
              )
            }
          </Loaded>
        </Panel>
        <div className="panel-stack">
          <Panel
            title="Tráfico web"
            action={<More href="#analitica">Ver analítica</More>}
          >
            <p className="source">Web Analytics · Últimos 7 días</p>
            <Loaded load={analytics}>
              {(data) => (
                <Available source={data.traffic}>
                  {(traffic) => (
                    <dl className="key-metrics compact">
                      <div>
                        <dt>Visitas</dt>
                        <dd>{number(traffic.visits)}</dd>
                      </div>
                      <div>
                        <dt>Páginas vistas</dt>
                        <dd>{number(traffic.views)}</dd>
                      </div>
                    </dl>
                  )}
                </Available>
              )}
            </Loaded>
          </Panel>
          <Panel title="Actividad de funcionalidades">
            <p className="source">
              Analytics Engine · Eventos estimados en 7 días
            </p>
            <Loaded load={analytics}>
              {(data) => (
                <Available source={data.events}>
                  {(rows) => (
                    <Ranking
                      rows={activityTotals(rows).slice(0, 4)}
                      empty="Sin actividad de funcionalidades registrada en este periodo."
                    />
                  )}
                </Available>
              )}
            </Loaded>
          </Panel>
        </div>
      </div>
      <Panel
        title="Datos publicados"
        action={<More href="#sistema">Ver sistema</More>}
      >
        <Loaded load={system} retry={refresh}>
          {(data) => (
            <>
              <div className="summary-datasets">
                {[data.fuels, data.charging].map((dataset, i) => (
                  <div key={dataset.name}>
                    <span className="dataset-icon">
                      <Icon name={i === 0 ? "fuel" : "charge"} />
                    </span>
                    <div className="min-w-0">
                      <strong>{dataset.name}</strong>
                      <p className="metadata">
                        Última obtención · <Time value={dataset.retrievedAt} />
                      </p>
                    </div>
                    <Badge value={dataset.state} />
                  </div>
                ))}
              </div>
              <h3 className="inner-title">Estado de los servicios</h3>
              {data.services.length ? (
                <ul className="service-summary">
                  {data.services.map((service) => (
                    <li key={service.name}>
                      <span>{service.name}</span>
                      <Badge value={service.state} />
                    </li>
                  ))}
                </ul>
              ) : (
                <Empty>Sin comprobaciones de servicios disponibles.</Empty>
              )}
            </>
          )}
        </Loaded>
      </Panel>
    </>
  );
}
