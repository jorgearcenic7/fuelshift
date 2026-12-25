"""Acciones y ZIP sintéticos. Ninguna prueba usa credenciales ni red."""

import hashlib
import stat
from io import BytesIO
from urllib.error import HTTPError
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

import pytest

from fuelshift_data import github_artifacts as gh
from fuelshift_data import monthly_delivery as delivery
from test_monthly_delivery import DAY, FEB, published, site

REPO = {"id": 11, "full_name": gh.REPOSITORY}
RUN = {
    "id": 23,
    "workflow_id": 5,
    "path": ".github/workflows/update-miteco-history.yml",
    "repository": REPO,
    "head_repository": REPO,
    "head_branch": "main",
    "head_sha": "b" * 40,
    "event": "schedule",
    "status": "completed",
    "conclusion": "success",
}
LINK = {
    "id": 23,
    "repository_id": 11,
    "head_repository_id": 11,
    "head_branch": "main",
    "head_sha": "b" * 40,
}
ARTIFACT = {
    "name": gh.MONTHLY,
    "id": 47,
    "expired": False,
    "expires_at": "2099-01-01T00:00:00Z",
    "size_in_bytes": 1000,
    "digest": "sha256:" + "a" * 64,
    "workflow_run": LINK,
}


def archive(entries):
    buffer = BytesIO()
    with ZipFile(buffer, "w", compression=ZIP_DEFLATED) as zip_file:
        for path, data in entries:
            zip_file.writestr(path, data)
    return buffer.getvalue()


def digest(content):
    return "sha256:" + hashlib.sha256(content).hexdigest()


@pytest.mark.parametrize(
    "change",
    [
        {"id": -1},
        {"workflow_id": 4},
        {"path": ".github/workflows/other.yml"},
        {"repository": {"id": 11, "full_name": "other/repo"}},
        {"head_repository": {"id": 12, "full_name": gh.REPOSITORY}},
        {"head_branch": "feature"},
        {"head_sha": "invalid"},
        {"event": "pull_request"},
        {"status": "in_progress"},
        {"conclusion": "cancelled"},
        {"conclusion": "failure"},
    ],
)
def test_rechaza_ejecucion_incorrecta(change):
    assert not gh._trusted_run({**RUN, **change}, 5)


@pytest.mark.parametrize(
    "change",
    [
        {"name": "other"},
        {"expired": True},
        {"expires_at": "2007-01-01T00:00:00Z"},
        {"size_in_bytes": 0},
        {"size_in_bytes": 100 << 20},
        *(
            {"workflow_run": {**LINK, key: value}}
            for key, value in [
                ("id", 1),
                ("repository_id", 9),
                ("head_repository_id", 9),
                ("head_branch", "other"),
                ("head_sha", "a" * 40),
            ]
        ),
    ],
)
def test_rechaza_artefacto_ajeno_o_caducado(change):
    assert not gh._trusted_artifact({**ARTIFACT, **change}, RUN)


def test_seleccion_por_workflow_y_ejecucion(monkeypatch):
    api = {
        "/workflows/update-miteco-history.yml": {"id": 5, "path": RUN["path"]},
        "/workflows/update-miteco-history.yml/runs?branch=main&status=success&per_page=20": {
            "workflow_runs": [
                {**RUN, "conclusion": "failure", "id": 24},
                {**RUN, "event": "workflow_dispatch"},
            ]
        },
        "/runs/23/artifacts?name=miteco-monthly": {"total_count": 1, "artifacts": [ARTIFACT]},
    }
    monkeypatch.setattr(gh, "_metadata", api.__getitem__)
    assert list(gh.monthly_candidates()) == [(47, ARTIFACT["digest"])]
    api["/runs/23/artifacts?name=miteco-monthly"]["total_count"] = 2
    assert list(gh.monthly_candidates()) == []


def test_descarga_por_id_sin_reenviar_token(monkeypatch):
    monkeypatch.setenv("GITHUB_REPOSITORY", gh.REPOSITORY)
    monkeypatch.setenv("GH_TOKEN", "synthetic")
    signed = "https://storage.blob.core.windows.net/zip?sig=synthetic"
    calls = []

    def read(request, limit):
        calls.append(request)
        if len(calls) == 1:
            raise HTTPError(request.full_url, 302, "", {"Location": signed}, BytesIO())
        return b"data"

    monkeypatch.setattr(gh, "_read", read)
    assert gh._archive(47, 100) == b"data"
    assert calls[0].full_url == gh.API + "/artifacts/47/zip"
    assert calls[0].get_header("Authorization") == "Bearer synthetic"
    assert calls[1].full_url == signed
    assert calls[1].get_header("Authorization") is None
    monkeypatch.setenv("GITHUB_REPOSITORY", "other/repo")
    with pytest.raises(ValueError):
        gh._archive(47, 100)


@pytest.mark.parametrize(
    "path",
    ["../a.json", "/manifest.json", "C:/manifest.json", "..\\a.json", "script.py", "other.json"],
)
def test_rechaza_rutas_antes_de_escribir(tmp_path, path):
    content = archive([("manifest.json", b"{}"), (path, b"{}")])
    with pytest.raises(ValueError):
        gh._extract(content, gh.MONTHLY, tmp_path / "output")
    assert not (tmp_path / "output").exists()


def test_rechaza_enlaces_y_tamanos(tmp_path, monkeypatch):
    link = ZipInfo("manifest.json")
    link.external_attr = (stat.S_IFLNK | 0o777) << 16
    with pytest.raises(ValueError):
        gh._extract(archive([(link, b"target")]), gh.MONTHLY, tmp_path / "output")
    monkeypatch.setitem(gh.LIMITS, gh.MONTHLY, 1)
    with pytest.raises(ValueError):
        gh._extract(archive([("manifest.json", b"{}")]), gh.MONTHLY, tmp_path / "output")


def test_huella_incorrecta_impide_abrir_zip(tmp_path, monkeypatch):
    content = archive([("manifest.json", b"{}")])
    monkeypatch.setattr(gh, "_archive", lambda *_: content)
    with pytest.raises(ValueError, match="Huella"):
        gh.download(gh.MONTHLY, 47, digest(content + b"extra"), tmp_path / "output")
    assert not (tmp_path / "output").exists()


def test_recupera_artefacto_anterior_y_conserva_pages(tmp_path, monkeypatch):
    root, backup, cache = (tmp_path / name for name in ("root", "backup", "cache"))
    public, samples = published(root, [DAY])
    published(backup, [DAY, FEB])
    content = archive(
        (p.relative_to(backup).as_posix(), p.read_bytes()) for p in backup.rglob("*.json")
    )
    monkeypatch.setenv("RUNNER_TEMP", str(tmp_path))
    monkeypatch.setattr(gh, "_archive", lambda *_: content)
    monkeypatch.setattr(
        gh, "monthly_candidates", lambda: [(48, digest(b"bad")), (47, digest(content))]
    )
    assert delivery.recover_from_actions(
        root, cache, "https://fuelshift.pages.dev", fetch=site(public, samples)
    )
    assert delivery.check(root)[0]["sample_count"] == 2
    assert sorted(p.stem for p in cache.glob("*.json")) == [str(DAY), str(FEB)]


def test_caida_de_actions_conserva_la_publicacion(tmp_path, monkeypatch):
    root = tmp_path / "root"
    published(root, [DAY])
    public, samples = published(tmp_path / "public", [DAY, FEB])
    monkeypatch.setenv("RUNNER_TEMP", str(tmp_path))

    def unavailable():
        raise TimeoutError("sin conexión")

    monkeypatch.setattr(gh, "monthly_candidates", unavailable)
    assert not delivery.recover_from_actions(
        root, tmp_path / "cache", "https://fuelshift.pages.dev", fetch=site(public, samples)
    )
    assert delivery.check(root)[0] == public
