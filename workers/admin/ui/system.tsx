import { useState } from "react";
import type { Dataset, System } from "../contract";
import { useResource } from "./api";
import {
  Available,
  Badge,
  Empty,
  External,
  Heading,
  Icon,
  Loaded,
  number,
  Panel,
  Refresh,
  Time,
} from "./view";

function age(value: string | null, checkedAt: string) {
  if (value === null) return "Sin fecha disponible";
  const elapsed = new Date(checkedAt).getTime() - new Date(value).getTime();
  if (!Number.isFinite(elapsed) || elapsed < 0) return "Fecha no verificable";
  const hours = Math.floor(elapsed / 3_600_000);
  if (!hours) return "Menos de 1 h";
  const days = Math.floor(hours / 24);
  return days ? `${number(days)} d · ${hours % 24} h` : `${hours} h`;
}

function Publication({
  item,
  kind,
  checkedAt,
}: {
  item: Dataset;
  kind: "fuel" | "charge";
  checkedAt: string;
}) {
  return (
    <section className="panel publication" aria-label={item.name}>
      <div className="dataset-heading">
        <span className="dataset-icon">
          <Icon name={kind} />
        </span>
        <h2>{item.name}</h2>
        <Badge value={item.state} />
      </div>
      <dl className="facts">
        <div>
          <dt>
            {kind === "fuel"
              ? "Estaciones publicadas"
              : "Instalaciones publicadas"}
          </dt>
          <dd>{item.count === null ? "Sin agregado" : number(item.count)}</dd>
        </div>
        <div>
          <dt>Última publicación</dt>
          <dd>
            <Time value={item.publishedAt} />
          </dd>
        </div>
        <div>
          <dt>Obtención de datos</dt>
          <dd>
            <Time value={item.retrievedAt} />
          </dd>
        </div>
        <div>
          <dt>Antigüedad de los datos</dt>
          <dd>{age(item.retrievedAt, checkedAt)}</dd>
        </div>
      </dl>
      <p className="source">{item.detail}</p>
      <External url={item.url}>Consultar fuente</External>
    </section>
  );
}
export function SystemPage() {
  const [generation, setGeneration] = useState(0);
  const load = useResource<System>("/api/system", generation);
  const refresh = () => setGeneration((n) => n + 1);
  return (
    <>
      <Heading title="Sistema">
        <Refresh action={refresh} />
      </Heading>
      <Loaded load={load} retry={refresh}>
        {(data) => {
          const checks = [data.fuels, data.charging, ...data.services];
          const incidents = checks.filter(
            (check) => check.state === "degradado" || check.state === "error",
          );
          const unknown = checks
            .filter((check) => check.state === "desconocido")
            .map((check) => check.name);
          if (!data.release.ok || !data.release.data.version)
            unknown.push("Versión publicada");
          const partial = checks
            .filter((check) => check.state === "preflight")
            .map((check) => check.name);
          return (
            <>
              <div className="panel-grid">
                <Publication
                  item={data.fuels}
                  kind="fuel"
                  checkedAt={data.checkedAt}
                />
                <Publication
                  item={data.charging}
                  kind="charge"
                  checkedAt={data.checkedAt}
                />
              </div>
              <Panel title="Versión publicada">
                <Available source={data.release}>
                  {(release) => (
                    <dl className="release-facts">
                      <div>
                        <dt>Versión</dt>
                        <dd>{release.version ?? "Desconocida"}</dd>
                      </div>
                      <div>
                        <dt>Commit</dt>
                        <dd>
                          {/^[a-f0-9]{40}$/i.test(release.commit) ? (
                            <External
                              url={`https://github.com/jorgearcenic7/fuelshift/commit/${release.commit}`}
                            >
                              <code>{release.commit.slice(0, 12)}</code>
                            </External>
                          ) : (
                            "Desconocido"
                          )}
                        </dd>
                      </div>
                      <div>
                        <dt>Fecha del recibo</dt>
                        <dd>
                          <Time value={release.publishedAt} />
                        </dd>
                      </div>
                    </dl>
                  )}
                </Available>
              </Panel>
              <Panel title="Ingestas y servicios">
                {data.services.length ? (
                  <ul className="service-list">
                    {data.services.map((service) => (
                      <li key={service.name}>
                        <div className="service-title">
                          <h3>{service.name}</h3>
                          <Badge value={service.state} />
                        </div>
                        <p>{service.detail}</p>
                        <External url={service.url}>
                          Ver recurso operativo
                        </External>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <Empty>Sin comprobaciones de servicios disponibles.</Empty>
                )}
              </Panel>
              <Panel title="Incidencias y comprobaciones pendientes">
                {incidents.length > 0 && (
                  <ul className="incidents">
                    {incidents.map((item) => (
                      <li key={item.name}>
                        <strong>{item.name}</strong>
                        <p>{item.detail}</p>
                      </li>
                    ))}
                  </ul>
                )}
                {unknown.length > 0 && (
                  <p className="source">
                    <strong>Sin evidencia concluyente</strong> ·{" "}
                    {unknown.join(", ")}
                  </p>
                )}
                {partial.length > 0 && (
                  <p className="source">
                    <strong>Funcionamiento sin verificar</strong> ·{" "}
                    {partial.join(", ")}
                  </p>
                )}
                {!incidents.length && !unknown.length && !partial.length && (
                  <Empty>
                    Las comprobaciones disponibles no comunican incidencias.
                  </Empty>
                )}
              </Panel>
              <p className="section-note">
                Comprobado el <Time value={data.checkedAt} /> · Horario de
                Madrid.
              </p>
            </>
          );
        }}
      </Loaded>
    </>
  );
}
