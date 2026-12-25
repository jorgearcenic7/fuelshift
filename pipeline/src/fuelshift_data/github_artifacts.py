"""Transferencia de artefactos de datos de Actions, sin ejecutar ni extraer código."""

import argparse
import hashlib
import json
import os
import re
import stat
import sys
import zlib
from datetime import UTC, datetime
from io import BytesIO
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
from zipfile import ZIP_DEFLATED, ZIP_STORED, BadZipFile, ZipFile

REPOSITORY = "jorgearcenic7/fuelshift"
API = f"https://api.github.com/repos/{REPOSITORY}/actions"
MONTHLY = "miteco-monthly"
WORKFLOW = "update-miteco-history.yml"
LIMITS = {MONTHLY: 64 << 20, "ripree-dataset": 64 << 20, "energy-snapshot": 96 << 20}
MONTHLY_PATH = (
    r"manifest\.json|sets/[a-f0-9]{20}/(?:provenance|"
    r"(?:ES|0[1-9]|[1-4][0-9]|5[0-2])/(?:diesel_a|gasoline_9[58]_e5))\.json"
)
RIPREE_PATH = r"(?:index|manifest|provinces/[0-9]{2})\.json"
PATHS = {
    MONTHLY: MONTHLY_PATH,
    "ripree-dataset": RIPREE_PATH,
    "energy-snapshot": (
        rf"(?:publication|estadisticas)\.json|recarga/(?:{RIPREE_PATH})|"
        rf"historico-miteco/(?:{MONTHLY_PATH})|"
        r"miteco/(?:manifest|provinces/[0-9]{2})\.json|"
        r"historico/(?:nacional|(?:estaciones|provincias)/[0-9]{2}|"
        r"diario/[0-9]{4}-[0-9]{2}-[0-9]{2})\.json"
    ),
}


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def _read(request: Request, limit: int) -> bytes:
    with build_opener(NoRedirect).open(request, timeout=30) as response:
        if response.status != 200:
            raise ValueError("Respuesta inesperada de Actions")
        content = response.read(limit + 1)
        if not content or len(content) > limit:
            raise ValueError("Tamaño de descarga inválido")
        return content


def _request(path: str) -> Request:
    if os.environ.get("GITHUB_REPOSITORY") != REPOSITORY:
        raise ValueError("Repositorio no autorizado")
    return Request(
        API + path,
        headers={
            "Authorization": "Bearer " + os.environ["GH_TOKEN"],
            "Accept": "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
            "User-Agent": "FuelShift",
        },
    )


def _metadata(path: str) -> dict:
    return json.loads(_read(_request(path), 4 << 20))


def _archive(artifact_id: int, limit: int) -> bytes:
    # La URL firmada es efímera. Se hace otra petición sin GH_TOKEN ni redirecciones.
    try:
        return _read(_request(f"/artifacts/{artifact_id}/zip"), limit)
    except HTTPError as error:
        if error.code != 302:
            raise
        location = error.headers["Location"]
        error.close()
    url = urlsplit(location)
    if (
        url.scheme != "https"
        or not url.hostname
        or not url.hostname.endswith((".blob.core.windows.net", ".actions.githubusercontent.com"))
        or url.username
        or url.password
        or url.port
        or url.fragment
    ):
        raise ValueError("Destino de artefacto no admitido")
    return _read(Request(location), limit)


def _extract(content: bytes, name: str, root: Path) -> None:
    with ZipFile(BytesIO(content)) as archive:
        entries = archive.infolist()
        if not 0 < len(entries) <= 20_000:
            raise ValueError("Número de entradas no permitido")
        paths = set()
        size = 0
        for entry in entries:
            path = entry.filename
            size += entry.file_size
            if (
                path != entry.orig_filename
                or not re.fullmatch(PATHS[name], path)
                or "//" in path
                or path in paths
                or stat.S_IFMT(entry.external_attr >> 16) not in (0, stat.S_IFREG)
                or entry.flag_bits & 1
                or entry.compress_type not in (ZIP_STORED, ZIP_DEFLATED)
                or not 0 < entry.file_size <= 25 << 20
                or size > LIMITS[name]
            ):
                raise ValueError("Entrada de artefacto no permitida")
            paths.add(path)
        # Directorio nuevo y exclusivo. Nunca se aplican permisos ni rutas del ZIP.
        root.mkdir()
        for entry in entries:
            target = root / entry.filename
            target.parent.mkdir(parents=True, exist_ok=True)
            with target.open("xb") as file:
                file.write(archive.read(entry))


def download(name: str, artifact_id: int, digest: str, root: Path) -> None:
    if (
        type(artifact_id) is not int
        or artifact_id <= 0
        or not re.fullmatch(r"sha256:[a-f0-9]{64}", digest)
    ):
        raise ValueError("Identidad o huella de artefacto inválida")
    content = _archive(artifact_id, LIMITS[name])
    if "sha256:" + hashlib.sha256(content).hexdigest() != digest:
        raise ValueError("Huella del ZIP incorrecta")
    _extract(content, name, root)


def _trusted_run(run: dict, workflow_id: int) -> bool:
    return (
        type(run["id"]) is int
        and run["id"] > 0
        and run["workflow_id"] == workflow_id
        and run["path"] == f".github/workflows/{WORKFLOW}"
        and run["repository"]["full_name"] == run["head_repository"]["full_name"] == REPOSITORY
        and run["repository"]["id"] == run["head_repository"]["id"]
        and run["head_branch"] == "main"
        and re.fullmatch(r"[a-f0-9]{40}", run["head_sha"]) is not None
        and run["event"] in ("schedule", "workflow_dispatch")
        and run["status"] == "completed"
        and run["conclusion"] == "success"
    )


def _trusted_artifact(artifact: dict, run: dict) -> bool:
    link = artifact["workflow_run"]
    return (
        artifact["name"] == MONTHLY
        and artifact["expired"] is False
        and datetime.fromisoformat(artifact["expires_at"]) > datetime.now(UTC)
        and 0 < artifact["size_in_bytes"] <= LIMITS[MONTHLY]
        and link["id"] == run["id"]
        and link["repository_id"] == link["head_repository_id"] == run["repository"]["id"]
        and link["head_branch"] == "main"
        and link["head_sha"] == run["head_sha"]
    )


def monthly_candidates():
    workflow = _metadata(f"/workflows/{WORKFLOW}")
    if workflow["path"] != f".github/workflows/{WORKFLOW}" or type(workflow["id"]) is not int:
        raise ValueError("Workflow mensual incorrecto")
    runs = _metadata(f"/workflows/{WORKFLOW}/runs?branch=main&status=success&per_page=20")
    for run in runs["workflow_runs"][:20]:
        if not _trusted_run(run, workflow["id"]):
            continue
        result = _metadata(f"/runs/{run['id']}/artifacts?name={MONTHLY}")
        if result["total_count"] != 1 or len(result["artifacts"]) != 1:
            continue
        artifact = result["artifacts"][0]
        if _trusted_artifact(artifact, run):
            yield artifact["id"], artifact["digest"]


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("name", choices=["energy-snapshot", "ripree-dataset"])
    parser.add_argument("artifact_id", type=int)
    parser.add_argument("digest")
    parser.add_argument("root", type=Path)
    args = parser.parse_args()
    try:
        download(args.name, args.artifact_id, args.digest, args.root)
    except (OSError, ValueError, KeyError, TypeError, BadZipFile, RuntimeError, zlib.error):
        print("No se pudo verificar el artefacto de datos.", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
