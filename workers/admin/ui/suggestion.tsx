import { useEffect, useRef, useState, type FormEvent } from "react";
import { statuses, type Changes, type SuggestionDetail } from "../contract";
import { ApiError, messageOf, request, useResource } from "./api";
import {
  Badge,
  categoryLabels,
  Empty,
  Heading,
  Icon,
  Loaded,
  Panel,
  Problem,
  statusLabels,
  Time,
} from "./view";

function ContextValue({ text }: { text: string }) {
  let c: { view?: unknown; filters?: unknown; stationId?: unknown } | null;
  try {
    c = JSON.parse(text);
  } catch {
    c = null;
  }
  if (
    c &&
    typeof c.view === "string" &&
    Array.isArray(c.filters) &&
    c.filters.every((f: unknown) => typeof f === "string") &&
    (c.stationId === null || typeof c.stationId === "string")
  ) {
    return (
      <dl className="facts">
        <div>
          <dt>Vista</dt>
          <dd>{c.view}</dd>
        </div>
        <div>
          <dt>
            {c.filters.some((f: string) => f.startsWith("Incidencia: "))
              ? "Reporte"
              : "Filtros"}
          </dt>
          <dd>{c.filters.length ? c.filters.join(" · ") : "Sin filtros"}</dd>
        </div>
        {c.stationId && (
          <div>
            <dt>Instalación</dt>
            <dd>{c.stationId}</dd>
          </div>
        )}
      </dl>
    );
  }
  return <p className="private-value">{text}</p>;
}
function PrivateValue({
  url,
  kind,
}: {
  url: string;
  kind: "email" | "context";
}) {
  const [generation, setGeneration] = useState(0);
  const load = useResource<{ value: string | null }>(url, generation);
  return (
    <Loaded load={load} retry={() => setGeneration((n) => n + 1)}>
      {({ value }) =>
        value === null ? (
          <Empty>Este dato ya no está disponible.</Empty>
        ) : kind === "email" ? (
          <p className="private-value">{value}</p>
        ) : (
          <ContextValue text={value} />
        )
      }
    </Loaded>
  );
}

function PrivateField({
  url,
  kind,
  present,
}: {
  url: string;
  kind: "email" | "context";
  present: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const name = kind === "email" ? "correo" : "contexto";
  if (!present) return <p className="metadata">Sin {name} disponible.</p>;
  return (
    <div>
      <button
        className="button secondary"
        aria-expanded={expanded}
        type="button"
        onClick={() => setExpanded(!expanded)}
      >
        {expanded ? "Ocultar" : "Consultar"} {name}
      </button>
      {expanded && <PrivateValue url={`${url}/${kind}`} kind={kind} />}
    </div>
  );
}

function Images({ url, count }: { url: string; count: number }) {
  const [expanded, setExpanded] = useState(false);
  if (!count) return <p className="metadata">Sin imágenes.</p>;
  return (
    <div>
      <button
        className="button secondary"
        aria-expanded={expanded}
        type="button"
        onClick={() => setExpanded(!expanded)}
      >
        {expanded ? "Ocultar" : "Consultar"}{" "}
        {count === 1 ? "imagen" : `${count} imágenes`}
      </button>
      {expanded && (
        <div className="suggestion-images">
          {Array.from({ length: count }, (_, index) => (
            <a
              key={index}
              href={`${url}/images/${index}`}
              target="_blank"
              rel="noreferrer"
            >
              <img
                src={`${url}/images/${index}`}
                alt={`Imagen ${index + 1} de la sugerencia`}
              />
            </a>
          ))}
        </div>
      )}
    </div>
  );
}

function DeleteDialog({
  busy,
  close,
  confirm,
  error,
}: {
  busy: boolean;
  close: () => void;
  confirm: () => void;
  error: string | null;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    cancel.current?.focus();
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      role="alertdialog"
      aria-labelledby="delete-title"
      aria-describedby="delete-description"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) close();
      }}
    >
      <h2 id="delete-title">¿Eliminar esta sugerencia?</h2>
      <p id="delete-description">
        Se eliminarán de la bandeja el mensaje, sus datos de contacto y el
        seguimiento privado.
      </p>
      {error && <Problem>{error}</Problem>}
      <div className="dialog-actions">
        <button
          ref={cancel}
          type="button"
          disabled={busy}
          className="button secondary"
          onClick={close}
        >
          Cancelar
        </button>
        <button
          type="button"
          disabled={busy}
          className="button danger"
          onClick={confirm}
        >
          {busy ? "Eliminando…" : "Confirmar eliminación"}
        </button>
      </div>
    </dialog>
  );
}

function changesOf(item: SuggestionDetail): Changes {
  return {
    status: item.status,
    notes: item.notes,
    draft: item.draft,
    reason: item.reason,
    version: item.version,
  };
}

function Editor({
  initial,
  url,
  back,
  reload,
}: {
  initial: SuggestionDetail;
  url: string;
  back: string;
  reload: () => void;
}) {
  const [item, setItem] = useState(initial);
  const [form, setForm] = useState(() => changesOf(initial));
  const [busy, setBusy] = useState<"save" | "delete" | null>(null);
  const [showDelete, setShowDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [notice, setNotice] = useState("");
  const unlock = useRef(false);
  useEffect(() => {
    unlock.current = true;
    return () => {
      unlock.current = false;
    };
  }, []);
  function failed(cause: unknown) {
    if (!unlock.current) return;
    if (cause instanceof ApiError && cause.status === 409) {
      setConflict(true);
      setShowDelete(false);
    }
    setError(messageOf(cause));
  }
  function change<K extends keyof Changes>(key: K, value: Changes[K]) {
    setNotice("");
    setForm((current) => ({ ...current, [key]: value }));
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || conflict) return;
    setError(null);
    setNotice("");
    setBusy("save");
    try {
      const updated = await request<SuggestionDetail>(url, {
        method: "PATCH",
        json: JSON.stringify({
          ...form,
          reason: form.status === "denegada" ? form.reason.trim() : "",
        }),
      });
      if (unlock.current) {
        setItem(updated);
        setForm(changesOf(updated));
        setNotice("Cambios guardados.");
      }
    } catch (cause) {
      failed(cause);
    } finally {
      if (unlock.current) setBusy(null);
    }
  }
  async function remove() {
    if (busy || conflict) return;
    setError(null);
    setNotice("");
    setBusy("delete");
    try {
      await request<void>(url, {
        method: "DELETE",
        json: JSON.stringify({ version: item.version, confirm: item.id }),
      });
      if (unlock.current) window.location.hash = back;
    } catch (cause) {
      failed(cause);
    } finally {
      if (unlock.current) setBusy(null);
    }
  }
  const dirty =
    form.status !== item.status ||
    form.notes !== item.notes ||
    form.draft !== item.draft ||
    (form.status === "denegada" && form.reason !== item.reason);
  return (
    <>
      <Panel title="Mensaje recibido" action={<Badge value={item.status} />}>
        <p className="message-text">{item.message}</p>
        <dl className="release-facts">
          <div>
            <dt>Categoría</dt>
            <dd>{categoryLabels[item.category]}</dd>
          </div>
          <div>
            <dt>Creación</dt>
            <dd>
              <Time value={item.createdAt} />
            </dd>
          </div>
          <div>
            <dt>Última modificación</dt>
            <dd>
              <Time value={item.updatedAt} />
            </dd>
          </div>
        </dl>
      </Panel>
      <Panel title="Datos adjuntos">
        <div className="private-grid">
          <PrivateField url={url} kind="email" present={item.hasEmail} />
          <PrivateField url={url} kind="context" present={item.hasContext} />
          <Images url={url} count={item.images} />
        </div>
      </Panel>
      <Panel title="Seguimiento privado">
        <form className="edit-form" onSubmit={save} autoComplete="off">
          <fieldset disabled={busy !== null || conflict}>
            <div className="edit-status">
              <label>
                <span>Estado</span>
                <select
                  value={form.status}
                  onChange={(e) =>
                    change("status", e.target.value as Changes["status"])
                  }
                >
                  {statuses.map((status) => (
                    <option key={status} value={status}>
                      {statusLabels[status]}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            {form.status === "denegada" && (
              <label>
                <span>Motivo de denegación</span>
                <textarea
                  required
                  maxLength={500}
                  rows={2}
                  value={form.reason}
                  onChange={(e) => change("reason", e.target.value)}
                />
              </label>
            )}
            <label>
              <span>Notas privadas</span>
              <textarea
                maxLength={2000}
                rows={3}
                value={form.notes}
                onChange={(e) => change("notes", e.target.value)}
                aria-describedby="note-hint"
              />
            </label>
            <p id="note-hint" className="field-note">
              Conserva el correo en su campo de contacto. Evita copiarlo a las
              notas, al motivo o al borrador.
            </p>
            <label>
              <span>Respuesta preparada</span>
              <textarea
                maxLength={2000}
                rows={3}
                value={form.draft}
                onChange={(e) => change("draft", e.target.value)}
                aria-describedby="draft-hint"
              />
            </label>
            <p id="draft-hint" className="field-note">
              Borrador de uso interno.
            </p>
            <button
              type="submit"
              className="button primary"
              disabled={
                !dirty || (form.status === "denegada" && !form.reason.trim())
              }
            >
              {busy === "save" ? "Guardando…" : "Guardar cambios"}
            </button>
          </fieldset>
          {notice && (
            <p className="success-note" role="status">
              {notice}
            </p>
          )}
          {error && !showDelete && <Problem>{error}</Problem>}
          {conflict && (
            <button className="button secondary" type="button" onClick={reload}>
              Recargar sugerencia
            </button>
          )}
        </form>
      </Panel>
      <div className="delete-row">
        <button
          type="button"
          className="button danger-outline"
          disabled={busy !== null || conflict}
          onClick={() => {
            setError(null);
            setShowDelete(true);
          }}
        >
          Eliminar sugerencia
        </button>
      </div>
      {showDelete && (
        <DeleteDialog
          busy={busy === "delete"}
          close={() => {
            setShowDelete(false);
            setError(null);
          }}
          confirm={remove}
          error={error}
        />
      )}
    </>
  );
}

export function Detail({ id, back }: { id: string; back: string }) {
  const [generation, setGeneration] = useState(0);
  const url = `/api/suggestions/${encodeURIComponent(id)}`;
  const load = useResource<SuggestionDetail>(url, generation);
  const reload = () => setGeneration((n) => n + 1);
  return (
    <>
      <a className="back" href={back}>
        <Icon name="back" />
        Volver a la bandeja
      </a>
      <Heading title="Detalle de la sugerencia" />
      <Loaded load={load} retry={reload}>
        {(item) => (
          <Editor
            key={generation}
            initial={item}
            url={url}
            reload={reload}
            back={back}
          />
        )}
      </Loaded>
    </>
  );
}
