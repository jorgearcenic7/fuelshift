import { useState, type FormEvent } from "react";
import {
  statuses,
  type Category,
  type List,
  type Search,
  type Status,
} from "../contract";
import { useResource } from "./api";
import { Detail } from "./suggestion";
import {
  Badge,
  categoryLabels,
  Empty,
  Heading,
  Icon,
  Loaded,
  number,
  Refresh,
  statusLabels,
  Time,
} from "./view";

function SearchBox({
  value,
  apply,
}: {
  value: Search;
  apply: (next: Search) => void;
}) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const q = String(fields.get("q") ?? "").trim();
    const status = String(fields.get("status"));
    const category = String(fields.get("category"));
    apply({
      ...(q ? { q } : {}),
      ...(status ? { status: status as Status } : {}),
      ...(category ? { category: category as Category } : {}),
      sort: String(fields.get("sort")) as Search["sort"],
      page: 1,
    });
  }
  return (
    <form
      className="search-box"
      onSubmit={submit}
      role="search"
      aria-label="Buscar sugerencias"
      autoComplete="off"
    >
      <label className="query">
        <span>Buscar</span>
        <span className="input-icon">
          <Icon name="search" />
          <input
            name="q"
            maxLength={120}
            defaultValue={value.q}
            placeholder="Texto del mensaje"
            type="search"
          />
        </span>
      </label>
      <label>
        <span>Estado</span>
        <select name="status" defaultValue={value.status ?? ""}>
          <option value="">Todos los estados</option>
          {statuses.map((status) => (
            <option key={status} value={status}>
              {statusLabels[status]}
            </option>
          ))}
        </select>
      </label>
      <label>
        <span>Categoría</span>
        <select name="category" defaultValue={value.category ?? ""}>
          <option value="">Todas las categorías</option>
          {Object.entries(categoryLabels).map(([v, label]) => (
            <option key={v} value={v}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label>
        <span>Orden</span>
        <select name="sort" defaultValue={value.sort ?? "newest"}>
          <option value="newest">Más recientes</option>
          <option value="oldest">Más antiguas</option>
          <option value="updated">Última modificación</option>
        </select>
      </label>
      <button className="button primary" type="submit">
        Aplicar filtros
      </button>
    </form>
  );
}

function Results({
  search,
  setSearch,
  generation,
  refresh,
  suffix,
}: {
  search: Search;
  setSearch: (q: Search) => void;
  generation: number;
  refresh: () => void;
  suffix: string;
}) {
  const load = useResource<List>(
    "/api/suggestions/search",
    generation,
    JSON.stringify(search),
  );
  return (
    <section className="panel results" aria-label="Resultados de la bandeja">
      <Loaded load={load} retry={refresh}>
        {(data) => {
          const pages = Math.max(1, Math.ceil(data.total / data.pageSize));
          return (
            <>
              <div className="panel-heading">
                <h2>Bandeja de entrada</h2>
                <span className="metadata" role="status">
                  {number(data.total)}{" "}
                  {data.total === 1 ? "sugerencia" : "sugerencias"}
                </span>
              </div>
              {data.items.length ? (
                <ul className="results-list">
                  {data.items.map((row) => (
                    <li key={row.id}>
                      <a
                        className="result"
                        href={`#sugerencias/${encodeURIComponent(row.id)}${suffix}`}
                      >
                        <div className="result-main">
                          <strong>{categoryLabels[row.category]}</strong>
                          <span className="excerpt">{row.excerpt}</span>
                        </div>
                        <div className="result-meta">
                          <Badge value={row.status} />
                          <span className="metadata">
                            <Time value={row.createdAt} />
                          </span>
                        </div>
                        <span className="result-arrow">
                          <Icon name="arrow" />
                        </span>
                      </a>
                    </li>
                  ))}
                </ul>
              ) : (
                <Empty>
                  {data.total
                    ? "Esta página ya no contiene sugerencias."
                    : "No hay sugerencias que coincidan con estos filtros."}
                </Empty>
              )}
              {(pages > 1 || data.page > 1) && (
                <nav
                  className="pagination"
                  aria-label="Paginación de sugerencias"
                >
                  <button
                    className="button secondary"
                    onClick={() =>
                      setSearch({ ...search, page: data.page - 1 })
                    }
                    disabled={data.page <= 1}
                    type="button"
                  >
                    Anterior
                  </button>
                  <span>
                    Página {data.page} de {pages}
                  </span>
                  <button
                    className="button secondary"
                    onClick={() =>
                      setSearch({ ...search, page: data.page + 1 })
                    }
                    disabled={data.page >= pages}
                    type="button"
                  >
                    Siguiente
                  </button>
                </nav>
              )}
            </>
          );
        }}
      </Loaded>
    </section>
  );
}

export function InboxPage({
  selected,
  initialStatus,
}: {
  selected?: string;
  initialStatus?: Status;
}) {
  const [search, setSearch] = useState<Search>(() => ({
    ...(initialStatus ? { status: initialStatus } : {}),
    sort: "newest",
    page: 1,
  }));
  const [generation, setGeneration] = useState(0);
  const refresh = () => setGeneration((n) => n + 1);
  const suffix = initialStatus ? `?estado=${initialStatus}` : "";
  if (selected)
    return (
      <Detail key={selected} id={selected} back={`#sugerencias${suffix}`} />
    );
  return (
    <>
      <Heading title="Sugerencias">
        <Refresh action={refresh} />
      </Heading>
      <SearchBox
        value={search}
        apply={(q) => {
          setSearch(q);
          refresh();
        }}
      />
      <Results
        search={search}
        setSearch={setSearch}
        generation={generation}
        refresh={refresh}
        suffix={suffix}
      />
    </>
  );
}
