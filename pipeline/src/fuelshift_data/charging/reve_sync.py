"""Sincronización reanudable de REVE con estado persistente, cerrojo y bloqueos explícitos.

Cada recurso guarda su avance tras cada página. Un recurso queda **bloqueado** (no se vuelve a
pedir hasta que el propietario lo desbloquee) cuando un error se repite en la misma página o
cuando un recorrido completo parece incompleto: vacío, por debajo del mínimo esperado, con
demasiados rechazos o con una caída brusca frente al anterior. Así ninguna automatización
reintenta indefinidamente ni sustituye datos buenos por un recorrido truncado.
"""

import json
import logging
import os
import socket
import time
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from enum import IntEnum, StrEnum
from pathlib import Path
from typing import Any, Literal
from uuid import uuid4

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from fuelshift_data.charging.reve import (
    REVE_PAGE_LIMIT,
    RequestLedger,
    ReveAuthError,
    ReveContractError,
    ReveError,
    ReveHttpClient,
    ReveQuota,
    ReveQuotaError,
    ReveResource,
    ReveTemporaryError,
    atomic_write_json,
    canonical_query,
    iso_utc,
    parse_utc,
)
from fuelshift_data.charging.reve_records import RECORD_MODELS, parse_records

STATE_VERSION = 1
LOCK_NAME = ".sync.lock"
LEDGER_NAME = "ledger.json"
LOGGER = logging.getLogger(__name__)


class ExitCode(IntEnum):
    """Códigos de salida para automatizaciones (75 = EX_TEMPFAIL de sysexits)."""

    OK = 0
    ERROR = 1
    REVIEW = 3
    TEMPORARY = 75


class Outcome(StrEnum):
    COMPLETED = "completed"  # todos los recursos pedidos terminaron su recorrido
    IN_PROGRESS = "in_progress"  # pausa normal por el presupuesto de la ejecución
    TEMPORARY = "temporary"  # 429, cuota local, red o 5xx: reintentar más tarde
    REVIEW = "review"  # bloqueo o clave rechazada: requiere al propietario


EXIT_CODES = {
    Outcome.COMPLETED: ExitCode.OK,
    Outcome.IN_PROGRESS: ExitCode.OK,
    Outcome.TEMPORARY: ExitCode.TEMPORARY,
    Outcome.REVIEW: ExitCode.REVIEW,
}


class ReveLockedError(ReveTemporaryError):
    """Otra sincronización sigue en curso sobre el mismo estado."""


@dataclass(frozen=True, slots=True)
class SyncPolicy:
    full_resync_every: timedelta = timedelta(days=7)
    # Solape para no perder cambios ocurridos mientras se recorrían las páginas.
    incremental_overlap: timedelta = timedelta(minutes=30)
    maximum_pages: int = 2_000
    # Errores de contrato seguidos en la misma página antes de bloquear el recurso.
    maximum_contract_failures: int = 3
    # Errores transitorios (red, 5xx) seguidos en la misma página antes de bloquearlo.
    maximum_temporary_failures: int = 10
    # Registros mínimos del primer recorrido completo. Provisional hasta conocer el volumen
    # real de REVE; RIPREE tiene unos 36 000 EVSE y 43 000 conectores.
    minimum_first_full_records: int = 1_000
    maximum_full_drop_ratio: float = 0.20
    maximum_full_rejection_ratio: float = 0.05
    # Una caída aceptada expresamente por el propietario en esta ejecución.
    accept_drop: bool = False
    # Un cerrojo más antiguo se considera abandonado (proceso interrumpido).
    lock_ttl: timedelta = timedelta(hours=2)
    maximum_run_seconds: int | None = None


# --- Estado persistente validado ---------------------------------------------------------


class _State(BaseModel):
    model_config = ConfigDict(extra="forbid")


class PendingSync(_State):
    mode: Literal["full", "incremental"]
    date_from: str | None
    started_at: str
    next_page: int = Field(ge=1)
    records: dict[str, dict[str, Any]] = {}
    rejected: dict[str, int] = {}
    contract_failures: int = Field(default=0, ge=0)
    temporary_failures: int = Field(default=0, ge=0)


class Blocked(_State):
    reason: str
    at: str
    details: dict[str, Any] = {}


class ResourceState(_State):
    version: Literal[1] = STATE_VERSION
    records: dict[str, dict[str, Any]] = {}
    pending: PendingSync | None = None
    blocked: Blocked | None = None
    last_full_sync_started_at: str | None = None
    last_sync_started_at: str | None = None
    last_rejected: dict[str, int] = {}


def state_path(directory: Path, resource: ReveResource) -> Path:
    return directory / f"{resource.value.replace('/', '-')}.json"


def load_resource_state(directory: Path, resource: ReveResource) -> ResourceState:
    path = state_path(directory, resource)
    if not path.exists():
        return ResourceState()
    try:
        return ResourceState.model_validate(json.loads(path.read_text(encoding="utf-8")))
    except (OSError, ValueError, ValidationError) as error:
        raise ReveError(
            f"El estado {path.name} no es válido; revíselo o elimínelo para empezar de cero"
        ) from error


def save_resource_state(directory: Path, resource: ReveResource, state: ResourceState) -> None:
    atomic_write_json(state_path(directory, resource), state.model_dump(mode="json"))


def completed_records(directory: Path, resource: ReveResource) -> tuple[list[Any], str | None]:
    """Registros de la última sincronización terminada y su fecha de inicio.

    Solo hay registros si existe al menos un recorrido completo aceptado.
    """

    state = load_resource_state(directory, resource)
    if not state.last_full_sync_started_at:
        return [], None
    model = RECORD_MODELS[resource]
    try:
        records = [model.model_validate(value) for value in state.records.values()]
    except ValidationError as error:
        raise ReveError(f"El estado de {resource.value} contiene registros no válidos") from error
    return records, state.last_sync_started_at


def unblock_resource(directory: Path, resource: ReveResource, *, discard_progress: bool) -> bool:
    """Desbloquear tras una revisión manual. Devuelve si había algo que desbloquear."""

    state = load_resource_state(directory, resource)
    changed = state.blocked is not None
    state.blocked = None
    if state.pending is not None:
        if discard_progress:
            state.pending = None
            changed = True
        elif state.pending.contract_failures or state.pending.temporary_failures:
            state.pending.contract_failures = 0
            state.pending.temporary_failures = 0
            changed = True
    if changed:
        save_resource_state(directory, resource, state)
    return changed


# --- Cerrojo ---------------------------------------------------------------------------------


class SyncLock:
    """Cerrojo de archivo exclusivo. Uno más antiguo que `ttl` se considera abandonado."""

    def __init__(self, directory: Path, ttl: timedelta, now: Callable[[], datetime]) -> None:
        self._path = directory / LOCK_NAME
        self._ttl = ttl
        self._now = now
        self._token = uuid4().hex

    def __enter__(self) -> "SyncLock":
        if not self._try_create():
            if not self._is_abandoned():
                raise ReveLockedError("Otra sincronización de REVE está en curso")
            # Se aparta el cerrojo abandonado con un rename atómico: si dos procesos lo
            # intentan a la vez, solo uno lo consigue y el otro vuelve a fallar al crear.
            try:
                os.replace(
                    self._path, self._path.with_name(f"{LOCK_NAME}.abandonado-{uuid4().hex}")
                )
            except FileNotFoundError:
                pass
            LOGGER.warning("Se recupera un cerrojo de REVE abandonado")
            if not self._try_create():
                raise ReveLockedError("Otra sincronización de REVE está en curso")
        return self

    def __exit__(self, *args: object) -> None:
        try:
            if json.loads(self._path.read_text(encoding="utf-8")).get("token") == self._token:
                self._path.unlink()
        except (OSError, ValueError):
            LOGGER.warning("No se pudo liberar el cerrojo de REVE")

    def _try_create(self) -> bool:
        try:
            descriptor = os.open(self._path, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
        except FileExistsError:
            return False
        content = {
            "created_at": iso_utc(self._now()),
            "host": socket.gethostname(),
            "pid": os.getpid(),
            "token": self._token,
        }
        with os.fdopen(descriptor, "w", encoding="utf-8") as handle:
            json.dump(content, handle)
        return True

    def _is_abandoned(self) -> bool:
        try:
            created = parse_utc(json.loads(self._path.read_text(encoding="utf-8"))["created_at"])
        except FileNotFoundError:
            return True
        except (OSError, ValueError, KeyError, TypeError):
            # Ilegible: se juzga por la fecha de modificación del archivo.
            try:
                created = datetime.fromtimestamp(self._path.stat().st_mtime, UTC)
            except FileNotFoundError:
                return True
        return self._now() - created > self._ttl


# --- Sincronización --------------------------------------------------------------------------


@dataclass(slots=True)
class ResourceReport:
    resource: str
    mode: str | None = None
    pages: int = 0
    completed: bool = False
    record_count: int = 0
    rejected: dict[str, int] = field(default_factory=dict)
    blocked: str | None = None

    def as_dict(self) -> dict[str, object]:
        return {
            "blocked": self.blocked,
            "completed": self.completed,
            "mode": self.mode,
            "pages": self.pages,
            "record_count": self.record_count,
            "rejected": self.rejected,
            "resource": self.resource,
        }


@dataclass(frozen=True, slots=True)
class SyncReport:
    requests: int
    outcome: Outcome
    stopped_reason: str | None
    resources: tuple[ResourceReport, ...]

    @property
    def exit_code(self) -> ExitCode:
        return EXIT_CODES[self.outcome]

    def as_dict(self) -> dict[str, object]:
        return {
            "exit_code": int(self.exit_code),
            "outcome": self.outcome.value,
            "requests": self.requests,
            "resources": [report.as_dict() for report in self.resources],
            "stopped_reason": self.stopped_reason,
        }


class _Stop(Exception):
    def __init__(self, outcome: Outcome, reason: str) -> None:
        super().__init__(reason)
        self.outcome = outcome
        self.reason = reason


class ReveSync:
    """Recorre listados completos o incrementales y guarda el avance tras cada página."""

    def __init__(
        self,
        client: ReveHttpClient,
        state_directory: Path,
        *,
        quota: ReveQuota | None = None,
        policy: SyncPolicy | None = None,
        now: Callable[[], datetime] | None = None,
        monotonic: Callable[[], float] = time.monotonic,
    ) -> None:
        self._client = client
        self._directory = state_directory
        self._quota = quota or ReveQuota()
        self._policy = policy or SyncPolicy()
        self._now = now or (lambda: datetime.now(UTC))
        self._monotonic = monotonic

    def run(self, resources: tuple[ReveResource, ...] = tuple(ReveResource)) -> SyncReport:
        self._directory.mkdir(parents=True, exist_ok=True)
        try:
            with SyncLock(self._directory, self._policy.lock_ttl, self._now):
                return self._run_locked(resources)
        except ReveLockedError as error:
            return SyncReport(0, Outcome.TEMPORARY, str(error), ())

    def _run_locked(self, resources: tuple[ReveResource, ...]) -> SyncReport:
        ledger_path = self._directory / LEDGER_NAME
        ledger = RequestLedger.load(ledger_path)
        requests = [0]
        seconds = self._policy.maximum_run_seconds
        deadline = self._monotonic() + seconds if seconds is not None else None
        reports: list[ResourceReport] = []
        review_reasons: list[str] = []
        stop: _Stop | None = None
        all_completed = True
        for resource in resources:
            report = ResourceReport(resource=resource.value)
            reports.append(report)
            state = load_resource_state(self._directory, resource)
            if state.blocked is not None:
                # Un recurso bloqueado no consume cuota; los demás siguen.
                report.blocked = state.blocked.reason
                review_reasons.append(f"{resource.value}: {state.blocked.reason}")
                all_completed = False
                continue
            try:
                self._sync_resource(
                    resource, state, report, ledger, ledger_path, requests, deadline
                )
            except _Stop as stopped:
                all_completed = False
                if stopped.outcome is Outcome.REVIEW and report.blocked:
                    review_reasons.append(f"{resource.value}: {stopped.reason}")
                    continue
                stop = stopped
                break
            finally:
                report.record_count = len(state.records)
            all_completed = all_completed and report.completed

        if stop is not None and stop.outcome is not Outcome.REVIEW and review_reasons:
            outcome, reason = Outcome.REVIEW, "; ".join([*review_reasons, stop.reason])
        elif stop is not None:
            outcome, reason = stop.outcome, "; ".join([*review_reasons, stop.reason])
        elif review_reasons:
            outcome, reason = Outcome.REVIEW, "; ".join(review_reasons)
        else:
            outcome = Outcome.COMPLETED if all_completed else Outcome.IN_PROGRESS
            reason = None
        if reason:
            LOGGER.warning("Sincronización REVE detenida (%s): %s", outcome.value, reason)
        return SyncReport(requests[0], outcome, reason, tuple(reports))

    def _sync_resource(
        self,
        resource: ReveResource,
        state: ResourceState,
        report: ResourceReport,
        ledger: RequestLedger,
        ledger_path: Path,
        requests: list[int],
        deadline: float | None,
    ) -> None:
        if state.pending is None:
            state.pending = self._start(state)
        pending = state.pending
        report.mode = pending.mode
        LOGGER.info(
            "REVE %s: %s desde página %d; %d registros acumulados",
            resource.value,
            pending.mode,
            pending.next_page,
            len(pending.records),
        )
        while True:
            if deadline is not None and self._monotonic() >= deadline:
                save_resource_state(self._directory, resource, state)
                LOGGER.info(
                    "REVE %s: pausa en página %d; %d registros acumulados",
                    resource.value,
                    pending.next_page,
                    len(pending.records),
                )
                raise _Stop(Outcome.IN_PROGRESS, "presupuesto de tiempo agotado")
            if requests[0] >= self._quota.per_run:
                raise _Stop(Outcome.IN_PROGRESS, "presupuesto de la ejecución agotado")
            if pending.next_page > self._policy.maximum_pages:
                self._block(state, resource, report, "la paginación no termina")
            date_from = parse_utc(pending.date_from) if pending.date_from else None
            query = canonical_query(resource, pending.next_page, date_from)
            now = self._now()
            try:
                ledger.check(query, now, self._quota)
            except ReveQuotaError as error:
                ledger.save(ledger_path, now)
                raise _Stop(Outcome.TEMPORARY, str(error)) from None
            # Se anota antes de enviar: una petición fallida también consume cuota.
            ledger.record(query, now)
            ledger.save(ledger_path, now)
            requests[0] += 1
            try:
                items = self._client.fetch(query)
            except ReveQuotaError as error:
                ledger.block(now + (error.retry_after or timedelta(hours=1)))
                ledger.save(ledger_path, now)
                raise _Stop(Outcome.TEMPORARY, str(error)) from None
            except ReveAuthError as error:
                raise _Stop(Outcome.REVIEW, str(error)) from None
            except ReveContractError as error:
                pending.contract_failures += 1
                self._after_failure(
                    state,
                    resource,
                    report,
                    error,
                    pending.contract_failures,
                    self._policy.maximum_contract_failures,
                )
            except ReveTemporaryError as error:
                pending.temporary_failures += 1
                self._after_failure(
                    state,
                    resource,
                    report,
                    error,
                    pending.temporary_failures,
                    self._policy.maximum_temporary_failures,
                )

            pending.contract_failures = 0
            pending.temporary_failures = 0
            records, page_rejected = parse_records(resource, items)
            for reason, count in page_rejected.items():
                report.rejected[reason] = report.rejected.get(reason, 0) + count
                pending.rejected[reason] = pending.rejected.get(reason, 0) + count
            _merge(pending.records, {key: r.model_dump(mode="json") for key, r in records.items()})
            pending.next_page += 1
            report.pages += 1
            if len(items) < REVE_PAGE_LIMIT:
                refusal = self._refusal(state, pending)
                if refusal is not None:
                    self._block(state, resource, report, refusal[0], refusal[1])
                _complete(state, pending)
                report.completed = True
                save_resource_state(self._directory, resource, state)
                LOGGER.info(
                    "REVE %s: recorrido completo; %d registros publicados en el estado",
                    resource.value,
                    len(state.records),
                )
                return
            save_resource_state(self._directory, resource, state)
            if report.pages == 1 or report.pages % 10 == 0:
                LOGGER.info(
                    "REVE %s: página %d guardada; %d registros válidos acumulados; "
                    "%d peticiones en esta ejecución",
                    resource.value,
                    pending.next_page - 1,
                    len(pending.records),
                    requests[0],
                )

    def _after_failure(
        self,
        state: ResourceState,
        resource: ReveResource,
        report: ResourceReport,
        error: ReveError,
        failures: int,
        limit: int,
    ) -> None:
        if failures >= limit:
            self._block(
                state,
                resource,
                report,
                f"la página {state.pending.next_page} falló {failures} veces: {error}",
            )
        save_resource_state(self._directory, resource, state)
        outcome = Outcome.TEMPORARY if isinstance(error, ReveTemporaryError) else Outcome.REVIEW
        raise _Stop(outcome, str(error))

    def _block(
        self,
        state: ResourceState,
        resource: ReveResource,
        report: ResourceReport,
        reason: str,
        details: dict[str, Any] | None = None,
    ) -> None:
        state.blocked = Blocked(reason=reason, at=iso_utc(self._now()), details=details or {})
        if details is not None:
            # Un completo rechazado se descarta: se conserva el conjunto anterior.
            state.pending = None
        save_resource_state(self._directory, resource, state)
        report.blocked = reason
        raise _Stop(Outcome.REVIEW, reason)

    def _refusal(
        self, state: ResourceState, pending: PendingSync
    ) -> tuple[str, dict[str, Any]] | None:
        if pending.mode != "full":
            return None
        policy = self._policy
        received = len(pending.records)
        rejected = sum(pending.rejected.values())
        previous = len(state.records) if state.last_full_sync_started_at else 0
        details = {
            "previous": previous,
            "received": received,
            "rejected": rejected,
            "started_at": pending.started_at,
        }
        if received == 0:
            return "recorrido completo vacío; se conserva el conjunto anterior", details
        if received + rejected and rejected / (received + rejected) > (
            policy.maximum_full_rejection_ratio
        ):
            return f"recorrido completo con {rejected} rechazos de {received + rejected}", details
        if not previous and received < policy.minimum_first_full_records:
            return (
                f"primer recorrido completo con {received} registros; mínimo "
                f"{policy.minimum_first_full_records}"
            ), details
        if (
            previous
            and not policy.accept_drop
            and received < previous * (1 - policy.maximum_full_drop_ratio)
        ):
            return (
                f"recorrido completo con {received} registros frente a {previous}; "
                "se conserva el conjunto anterior"
            ), details
        return None

    def _start(self, state: ResourceState) -> PendingSync:
        now = self._now()
        last_full = state.last_full_sync_started_at
        last_sync = state.last_sync_started_at
        full = (
            last_full is None
            or last_sync is None
            or now - parse_utc(last_full) >= self._policy.full_resync_every
        )
        date_from = (
            None if full else iso_utc(parse_utc(last_sync) - self._policy.incremental_overlap)
        )
        return PendingSync(
            mode="full" if full else "incremental",
            date_from=date_from,
            started_at=iso_utc(now),
            next_page=1,
        )


def _complete(state: ResourceState, pending: PendingSync) -> None:
    if pending.mode == "full":
        # Solo un recorrido completo detecta bajas: sustituye el conjunto anterior.
        state.records = pending.records
        state.last_full_sync_started_at = pending.started_at
    else:
        _merge(state.records, pending.records)
    state.last_sync_started_at = pending.started_at
    state.last_rejected = pending.rejected
    state.pending = None


def _merge(target: dict[str, Any], incoming: Mapping[str, Any]) -> None:
    for key, candidate in incoming.items():
        current = target.get(key)
        if current is None or _updated(current) <= _updated(candidate):
            target[key] = candidate


def _updated(record: Mapping[str, Any]) -> datetime:
    # Se comparan fechas, no textos: «…:00.5Z» es posterior a «…:00Z» aunque ordene antes.
    value = record.get("updated_at")
    return parse_utc(value) if value else datetime.min.replace(tzinfo=UTC)
