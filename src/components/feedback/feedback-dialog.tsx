// Formulario de sugerencias en un <dialog> modal nativo: el navegador atrapa
// el foco y Esc lo cierra. Reutilizable: lo abre el proveedor desde cualquier
// acceso y podrá usarse también en una página propia (/sugerencias, fase 2).
//
// Privacidad (ADR 0013): Turnstile no se descarga hasta que la persona acepta
// la verificación, informada de lo que trata y guarda Cloudflare; el correo del
// responsable queda como alternativa. El correo opcional exige además una
// casilla de consentimiento propia, sin impedir enviar sin correo.

import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";

import {
  EMAIL_CONSENT_ERROR,
  emailError,
  FEEDBACK_CATEGORIES,
  FEEDBACK_CATEGORY_LABELS,
  FEEDBACK_ERROR_MESSAGES,
  FEEDBACK_LIMITS,
  messageError,
  normalizeMessage,
  prepareFeedback,
  textLength,
  type FeedbackCategory,
  type FeedbackContext,
  type FeedbackSubmission,
} from "@/domain/feedback";
import { PRIVACY_CONTROLLER } from "@/domain/privacy-controller";
import { CloseIcon } from "@/components/map/icons";
import { FeedbackSendError } from "@/data/feedback-client";

import { describeContext } from "./feedback-context";
import { TurnstileWidget, type TurnstileProblem } from "./turnstile-widget";

export type FeedbackSubmit = (
  submission: FeedbackSubmission & { website: string },
) => Promise<void>;

type Status =
  | { kind: "editing" }
  | { kind: "sending" }
  | { kind: "sent" }
  | { kind: "error"; message: string };

const MAX = FEEDBACK_LIMITS.messageMax.toLocaleString("es-ES");

const FOCUSABLE =
  'button:not(:disabled), input:not(:disabled):not([tabindex="-1"]), textarea:not(:disabled), select:not(:disabled), a[href], iframe, [tabindex]:not([tabindex="-1"])';

/**
 * El <dialog> modal deja salir el foco hacia la interfaz del navegador tras
 * el último control; aquí Tab y Mayús+Tab dan la vuelta dentro del diálogo.
 */
function trapFocus(event: KeyboardEvent<HTMLDialogElement>) {
  if (event.key !== "Tab") return;
  const items = [
    ...event.currentTarget.querySelectorAll<HTMLElement>(FOCUSABLE),
  ].filter((item) => item.getClientRects().length > 0);
  const first = items[0];
  const last = items.at(-1);
  if (!first || !last) return;
  const active = document.activeElement;
  if (event.shiftKey && (active === first || active === event.currentTarget)) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && active === last) {
    event.preventDefault();
    first.focus();
  }
}

export function FeedbackForm({
  context,
  initialCategory = "idea",
  turnstileSiteKey,
  submit,
  onDone,
  titleId,
}: {
  context: FeedbackContext;
  initialCategory?: FeedbackCategory;
  turnstileSiteKey: string;
  submit: FeedbackSubmit;
  /** Cerrar o volver tras enviar. */
  onDone: () => void;
  titleId: string;
}) {
  const id = useId();
  const [category, setCategory] = useState<FeedbackCategory>(initialCategory);
  const [message, setMessage] = useState("");
  const [email, setEmail] = useState("");
  const [emailConsent, setEmailConsent] = useState(false);
  const [verificationAccepted, setVerificationAccepted] = useState(false);
  const [includeContext, setIncludeContext] = useState(true);
  const [token, setToken] = useState<string | null>(null);
  const [turnstileKey, setTurnstileKey] = useState(0);
  const [turnstileProblem, setTurnstileProblem] =
    useState<TurnstileProblem | null>(null);
  const [touched, setTouched] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [status, setStatus] = useState<Status>({ kind: "editing" });
  const honeypotRef = useRef<HTMLInputElement>(null);
  const messageRef = useRef<HTMLTextAreaElement>(null);
  const doneRef = useRef<HTMLButtonElement>(null);
  const acceptRef = useRef<HTMLButtonElement>(null);
  const verificationRef = useRef<HTMLDivElement>(null);

  const messageProblem =
    fieldErrors.message ?? (touched ? messageError(message) : null);
  const consentMissing = email.trim() !== "" && !emailConsent;
  const emailProblem =
    fieldErrors.email ??
    (touched
      ? (emailError(email) ?? (consentMissing ? EMAIL_CONSENT_ERROR : null))
      : null);
  // Mismo recuento que la validación y el Worker (texto normalizado).
  const length = textLength(normalizeMessage(message));

  useEffect(() => {
    if (status.kind === "sent") doneRef.current?.focus();
  }, [status.kind]);

  const acceptVerification = () => {
    setVerificationAccepted(true);
    setStatus({ kind: "editing" });
  };
  // El botón desaparece al aceptar: el foco pasa al bloque del widget.
  useEffect(() => {
    if (verificationAccepted) verificationRef.current?.focus();
  }, [verificationAccepted]);

  const handleToken = useCallback((value: string | null) => {
    setToken(value);
    if (value) setTurnstileProblem(null);
  }, []);
  const handleProblem = useCallback(
    (problem: TurnstileProblem) => setTurnstileProblem(problem),
    [],
  );
  // Vuelve a montar el widget: carga de nuevo el script si no llegó y pide un
  // desafío nuevo. Lo escrito en el formulario se conserva.
  const retryTurnstile = useCallback(() => {
    setTurnstileProblem(null);
    setToken(null);
    setTurnstileKey((value) => value + 1);
  }, []);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setTouched(true);
    setFieldErrors({});
    if (messageError(message) || emailError(email) || consentMissing) {
      messageRef.current?.focus();
      return;
    }
    if (!verificationAccepted) {
      setStatus({
        kind: "error",
        message: `Para enviar, acepta la verificación antispam o escríbenos a ${PRIVACY_CONTROLLER.contact}.`,
      });
      acceptRef.current?.focus();
      return;
    }
    if (!token) {
      setStatus({
        kind: "error",
        message: FEEDBACK_ERROR_MESSAGES["verification-failed"],
      });
      return;
    }
    setStatus({ kind: "sending" });
    try {
      await submit({
        ...prepareFeedback({
          category,
          message,
          email,
          emailConsent,
          context: includeContext ? context : null,
          turnstileToken: token,
        }),
        website: honeypotRef.current?.value ?? "",
      });
      setStatus({ kind: "sent" });
    } catch (error) {
      const code =
        error instanceof FeedbackSendError ? error.code : "unavailable";
      if (error instanceof FeedbackSendError) setFieldErrors(error.fields);
      setStatus({ kind: "error", message: FEEDBACK_ERROR_MESSAGES[code] });
    } finally {
      // El token es de un solo uso: otro intento necesita uno nuevo.
      setToken(null);
      setTurnstileKey((value) => value + 1);
    }
  }

  if (status.kind === "sent") {
    return (
      <div className="flex flex-col gap-4" role="status">
        <p className="text-ink text-[1rem] font-bold">Gracias, lo revisamos.</p>
        <p className="text-muted text-[0.875rem] leading-5">
          {email.trim() !== ""
            ? "Si hace falta, te escribiremos al correo que has indicado."
            : "No has dejado correo, así que no podremos responderte."}
        </p>
        <button
          ref={doneRef}
          type="button"
          className="btn btn-primary self-start"
          onClick={onDone}
        >
          Cerrar
        </button>
      </div>
    );
  }

  const sending = status.kind === "sending";
  return (
    <form
      className="flex flex-col gap-4"
      noValidate
      onSubmit={onSubmit}
      aria-labelledby={titleId}
      aria-busy={sending}
    >
      <fieldset className="flex flex-col gap-2">
        <legend className="text-muted mb-1.5 text-[0.75rem] font-bold">
          Tipo
        </legend>
        <div className="flex flex-wrap gap-2">
          {FEEDBACK_CATEGORIES.map((value) => (
            <label key={value} className="chip-option">
              <input
                type="radio"
                name={`${id}-category`}
                value={value}
                checked={category === value}
                onChange={() => setCategory(value)}
                className="sr-only"
              />
              <span>{FEEDBACK_CATEGORY_LABELS[value]}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <div>
        <label
          htmlFor={`${id}-message`}
          className="text-muted mb-1.5 block text-[0.75rem] font-bold"
        >
          Mensaje
        </label>
        <textarea
          ref={messageRef}
          id={`${id}-message`}
          className="control min-h-32 resize-y"
          required
          maxLength={FEEDBACK_LIMITS.messageMax * 2}
          value={message}
          onChange={(event) => setMessage(event.target.value)}
          onBlur={() => message !== "" && setTouched(true)}
          aria-invalid={messageProblem ? true : undefined}
          aria-describedby={`${id}-message-hint`}
        />
        <p
          id={`${id}-message-hint`}
          className={`num mt-1 text-[0.75rem] ${messageProblem ? "text-rose-700" : "text-muted"}`}
        >
          {messageProblem ?? `Entre 10 y ${MAX} caracteres.`}{" "}
          <span aria-hidden="true">
            {length.toLocaleString("es-ES")} / {MAX}
          </span>
        </p>
      </div>

      <div>
        <label
          htmlFor={`${id}-email`}
          className="text-muted mb-1.5 block text-[0.75rem] font-bold"
        >
          Correo (opcional)
        </label>
        <input
          id={`${id}-email`}
          type="email"
          autoComplete="email"
          inputMode="email"
          className="control"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          aria-invalid={emailProblem ? true : undefined}
          aria-describedby={`${id}-email-hint`}
        />
        <p
          id={`${id}-email-hint`}
          className={`mt-1 text-[0.75rem] ${emailProblem ? "text-rose-700" : "text-muted"}`}
        >
          {emailProblem ??
            "Solo para responderte. Consulta la política de privacidad."}
        </p>
        <label className="text-ink-2 mt-2 flex items-start gap-2 text-[0.8125rem] leading-5">
          <input
            type="checkbox"
            className="mt-1"
            checked={emailConsent}
            onChange={(event) => setEmailConsent(event.target.checked)}
            aria-describedby={`${id}-email-hint`}
          />
          <span>
            Si dejo mi correo, acepto que FuelShift lo use solo para responder a
            esta sugerencia. Puedo retirar este consentimiento escribiendo a{" "}
            {PRIVACY_CONTROLLER.contact}.
          </span>
        </label>
      </div>

      <div className="bg-mist rounded-xl px-3.5 py-3">
        <label className="text-ink flex items-center gap-2 text-[0.875rem] font-bold">
          <input
            type="checkbox"
            checked={includeContext}
            onChange={(event) => setIncludeContext(event.target.checked)}
          />
          Incluir el contexto de la página
        </label>
        <dl
          className={`mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[0.8125rem] ${includeContext ? "text-ink-2" : "text-muted line-through"}`}
        >
          {describeContext(context).map(({ label, value }) => (
            <div key={label} className="contents">
              <dt className="font-bold">{label}</dt>
              <dd className="break-words">{value}</dd>
            </div>
          ))}
        </dl>
        <p className="text-muted mt-2 text-[0.75rem]">
          Sin tu ubicación ni lo que hayas buscado.
        </p>
      </div>

      {/* Trampa para robots: oculta a personas y tecnologías de apoyo. */}
      <input
        ref={honeypotRef}
        type="text"
        name="website"
        tabIndex={-1}
        autoComplete="off"
        aria-hidden="true"
        className="absolute -left-[9999px] h-px w-px opacity-0"
      />

      {verificationAccepted ? (
        <div
          ref={verificationRef}
          tabIndex={-1}
          role="group"
          aria-label="Verificación antispam"
          className="outline-none"
        >
          <TurnstileWidget
            key={turnstileKey}
            siteKey={turnstileSiteKey}
            onToken={handleToken}
            onProblem={handleProblem}
          />
        </div>
      ) : (
        <div className="bg-mist rounded-xl px-3.5 py-3">
          <p className="text-ink text-[0.875rem] font-bold">
            Verificación antispam
          </p>
          <p className="text-ink-2 mt-1 text-[0.8125rem] leading-5">
            Para enviar, Cloudflare Turnstile comprueba que no eres un robot. Si
            la aceptas, tu navegador se conecta con Cloudflare, que trata tu IP
            y datos técnicos del navegador y guarda un dato técnico en el
            almacenamiento local de challenges.cloudflare.com.{" "}
            <a
              className="text-accent hover:text-accent-strong font-semibold underline underline-offset-2"
              href="/privacidad/#sugerencias"
              target="_blank"
              rel="noreferrer"
            >
              Más información
            </a>
          </p>
          <p className="text-ink-2 mt-1 text-[0.8125rem] leading-5">
            Si prefieres no usarla, escríbenos a{" "}
            <a
              className="text-accent hover:text-accent-strong font-semibold underline underline-offset-2"
              href={`mailto:${PRIVACY_CONTROLLER.contact}`}
            >
              {PRIVACY_CONTROLLER.contact}
            </a>
            .
          </p>
          <button
            ref={acceptRef}
            type="button"
            className="btn btn-soft mt-2"
            onClick={acceptVerification}
            disabled={sending}
          >
            Aceptar y verificar
          </button>
        </div>
      )}
      {turnstileProblem ? (
        <div className="flex flex-col items-start gap-2" role="alert">
          <p className="text-[0.8125rem] text-rose-700">
            {turnstileProblem === "load"
              ? "No se pudo cargar la verificación antispam. Revisa la conexión o los bloqueadores."
              : "La verificación antispam ha fallado."}
          </p>
          <button
            type="button"
            className="btn btn-soft"
            onClick={retryTurnstile}
            disabled={sending}
          >
            Reintentar la verificación
          </button>
        </div>
      ) : null}

      {status.kind === "error" ? (
        <p
          className="rounded-xl bg-rose-50 px-3.5 py-2.5 text-[0.875rem] text-rose-800"
          role="alert"
        >
          {status.message}
        </p>
      ) : null}

      <div className="flex flex-wrap gap-2">
        <button type="submit" className="btn btn-primary" disabled={sending}>
          {sending ? "Enviando…" : "Enviar"}
        </button>
        <button
          type="button"
          className="btn btn-soft"
          onClick={onDone}
          disabled={sending}
        >
          Cancelar
        </button>
      </div>
    </form>
  );
}

export function FeedbackDialog({
  open,
  onClose,
  ...form
}: {
  open: boolean;
  onClose: () => void;
} & Omit<Parameters<typeof FeedbackForm>[0], "onDone" | "titleId">) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={dialogRef}
      className="feedback-dialog"
      aria-labelledby={titleId}
      // Esc y el botón Cerrar pasan por aquí: el estado sigue al diálogo.
      onClose={onClose}
      onKeyDown={trapFocus}
    >
      {open ? (
        <div className="flex flex-col gap-4 p-5 sm:p-6">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2
                id={titleId}
                className="text-ink text-[1.25rem] font-extrabold tracking-[-0.02em]"
              >
                Sugerencias
              </h2>
              <p className="text-muted mt-0.5 text-[0.875rem]">
                Ideas, errores en los datos o cualquier otra cosa.
              </p>
            </div>
            <button
              type="button"
              className="press text-muted hover-fine:bg-[rgb(15_29_46/6%)] hover-fine:text-ink -mt-1 -mr-2 grid size-11 shrink-0 place-items-center rounded-xl"
              onClick={onClose}
              aria-label="Cerrar sugerencias"
            >
              <CloseIcon className="size-[1.125rem]" />
            </button>
          </div>
          <FeedbackForm {...form} onDone={onClose} titleId={titleId} />
        </div>
      ) : null}
    </dialog>
  );
}
