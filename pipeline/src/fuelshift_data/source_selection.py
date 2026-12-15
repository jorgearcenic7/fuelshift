"""Selección sin efectos: los llamantes aportan generaciones ya verificadas.

Este módulo no escribe datos ni lo invoca el publicador de producción. Una
observación válida de transporte no es una generación apta para publicación.
"""

from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from enum import StrEnum

from fuelshift_data.exceptions import DownloadError, QualityGateError, SourceContractError


class Source(StrEnum):
    MITECO = "miteco"
    GEOPORTAL = "geoportal"
    RIPREE = "ripree"
    DGT = "dgt"


class DecisionStatus(StrEnum):
    PRIMARY = "principal"
    ALTERNATIVE = "respaldo_oficial"
    UNCHANGED = "sin_datos_nuevos"
    RETAINED = "ultimo_snapshot_valido"
    UNAVAILABLE = "sin_snapshot_valido"


@dataclass(frozen=True, slots=True)
class VerifiedCandidate:
    source: Source
    fingerprint: str
    effective_at: datetime | None
    issues: tuple[str, ...] = ()
    latest_possible_at: datetime | None = None


@dataclass(frozen=True, slots=True)
class Assessment:
    source: Source
    candidate: VerifiedCandidate | None = None
    issues: tuple[str, ...] = ()


@dataclass(frozen=True, slots=True)
class Decision:
    status: DecisionStatus
    selected: VerifiedCandidate | None
    assessments: tuple[Assessment, ...]

    def as_dict(self) -> dict[str, object]:
        selected = self.selected
        return {
            "status": self.status.value,
            "source": selected.source.value if selected else None,
            "fingerprint": selected.fingerprint if selected else None,
            "effective_at": (
                selected.effective_at.isoformat()
                if selected and selected.effective_at is not None
                else None
            ),
            "attempts": {item.source.value: list(item.issues) for item in self.assessments},
        }


def has_timezone(value: datetime | None) -> bool:
    return value is not None and value.utcoffset() is not None


def select_source(
    primary: Callable[[], Assessment],
    alternative: Callable[[], Assessment],
    *,
    sources: tuple[Source, Source],
    previous: VerifiedCandidate | None,
    now: datetime,
    primary_max_age: timedelta,
    alternative_max_age: timedelta,
    enable_alternative: bool = False,
) -> Decision:
    """Prueba la principal una vez; solo evalúa el respaldo si se ha habilitado."""
    if sources not in {(Source.MITECO, Source.GEOPORTAL), (Source.RIPREE, Source.DGT)}:
        raise ValueError("Orden de fuentes no admitido")
    if not has_timezone(now) or min(primary_max_age, alternative_max_age) <= timedelta():
        raise ValueError("Reloj o política de frescura inválidos")
    if previous is not None and (previous.issues or previous.source not in sources):
        raise ValueError("La generación conservada no es una referencia verificada")

    attempts = []
    for source, acquire, age in zip(
        sources, (primary, alternative), (primary_max_age, alternative_max_age), strict=True
    ):
        if source is sources[1] and not enable_alternative:
            attempts.append(Assessment(source, issues=("respaldo_desactivado",)))
            break
        try:
            result = acquire()
        except DownloadError:
            result = Assessment(source, issues=("descarga_no_disponible",))
        except SourceContractError:
            result = Assessment(source, issues=("contrato_invalido",))
        except QualityGateError:
            result = Assessment(source, issues=("calidad_insuficiente",))
        candidate = result.candidate
        if result.source is not source or (candidate and candidate.source is not source):
            raise ValueError("Procedencia del candidato distinta de la esperada")
        issues = (*result.issues, *(candidate.issues if candidate else ()))
        if not issues:
            if candidate is None:
                issues = ("sin_candidato",)
            elif not has_timezone(candidate.effective_at):
                issues = ("fecha_oficial_no_comparable",)
            else:
                assert candidate.effective_at is not None
                instant = candidate.effective_at.astimezone(UTC)
                reported_age = now.astimezone(UTC) - instant
                if not -timedelta(minutes=5) <= reported_age <= age:
                    issues = ("fecha_oficial_caducada_o_futura",)
                elif previous is not None:
                    if (
                        previous.source is candidate.source
                        and previous.fingerprint == candidate.fingerprint
                    ):
                        attempts.append(Assessment(source))
                        return Decision(DecisionStatus.UNCHANGED, previous, tuple(attempts))
                    if not has_timezone(previous.effective_at):
                        bound = previous.latest_possible_at
                        if not has_timezone(bound) or bound is None or instant <= bound:
                            issues = ("fecha_anterior_no_comparable",)
                    else:
                        assert previous.effective_at is not None
                        previous_instant = previous.effective_at.astimezone(UTC)
                        if instant < previous_instant:
                            issues = ("retroceso_de_fecha_oficial",)
                        elif instant == previous_instant:
                            issues = ("contenido_distinto_con_igual_fecha_oficial",)
        attempts.append(Assessment(source, issues=issues))
        if not issues and candidate is not None:
            status = DecisionStatus.PRIMARY if source is sources[0] else DecisionStatus.ALTERNATIVE
            return Decision(status, candidate, tuple(attempts))
    status = DecisionStatus.RETAINED if previous is not None else DecisionStatus.UNAVAILABLE
    return Decision(status, previous, tuple(attempts))
