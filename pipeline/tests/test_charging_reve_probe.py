import json

from fuelshift_data.charging.reve_probe import summarize


def test_resumen_de_la_sonda_sin_red(tmp_path):
    (tmp_path / "connectors-tariffs.json").write_text(
        json.dumps(
            {
                "version": 1,
                "pending": {
                    "mode": "full",
                    "date_from": None,
                    "started_at": "2026-12-22T17:00:00Z",
                    "next_page": 2,
                    "records": {
                        "a": {"connector_id": "1", "evse_id": "ES*X*E1"},
                        "b": {"connector_id": "ES*X*E1*1"},
                    },
                    "rejected": {"contrato": 1},
                },
            }
        ),
        encoding="utf-8",
    )
    text = summarize(tmp_path)
    assert "Registros válidos: **2**" in text
    assert "Con `evse_id`: 1 de 2" in text
    assert "1 de 2 parecen locales" in text
    assert "### `locations`" in text and "Sin estado" in text
