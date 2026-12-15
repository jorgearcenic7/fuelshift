import hashlib
import json
import runpy
from dataclasses import replace
from datetime import UTC, datetime
from decimal import Decimal
from io import BytesIO
from pathlib import Path

import pytest

from fuelshift_data.charging.datex_dgt import (
    DgtDatexError,
    compare_dgt_site,
    diagnose_connector_differences,
    parse_datex_dgt,
)
from fuelshift_data.charging.models import ChargingSite

SITE = """
<egi:energyInfrastructureSite id="site-12">
  <fac:name><com:values><com:value>Área &amp; Estación</com:value></com:values></fac:name>
  <fac:lastUpdated>2026-12-11T21:16:00+01:00</fac:lastUpdated>
  <fac:accessibility xsi:nil="true"/>
  <fac:operatingHours id="24/7"><fac:label>Abierto siempre</fac:label></fac:operatingHours>
  <fac:operator id="ES*ZZZ">
    <fac:name><com:values><com:value>Operador</com:value></com:values></fac:name>
  </fac:operator>
  <egi:typeOfSite>openSpace</egi:typeOfSite>
  <fac:supplementalFacility><fac:serviceFacilityType>cafe</fac:serviceFacilityType>
  </fac:supplementalFacility>
  <fac:locationReference>
    <loc:_locationReferenceExtension><loc:facilityLocation><locx:address>
      <locx:postcode>33001</locx:postcode>
      <locx:addressLine><locx:text><com:values><com:value>Municipio: Oviedo</com:value>
      </com:values></locx:text></locx:addressLine>
      <locx:addressLine><locx:text><com:values><com:value>Dirección: Calle 1</com:value>
      </com:values></locx:text></locx:addressLine>
      <locx:addressLine><locx:text><com:values><com:value>Provincia: Asturias</com:value>
      </com:values></locx:text></locx:addressLine>
    </locx:address></loc:facilityLocation></loc:_locationReferenceExtension>
    <loc:coordinatesForDisplay><loc:latitude>43.36</loc:latitude><loc:longitude>-5.85</loc:longitude>
    </loc:coordinatesForDisplay>
  </fac:locationReference>
  <egi:energyInfrastructureStation id="station-12">
    <egi:authenticationAndIdentificationMethods>rfid</egi:authenticationAndIdentificationMethods>
    <egi:refillPoint xsi:type="egi:ElectricChargingPoint" id="point-12">
      <fac:name><com:values><com:value>ES*ZZZ*E12</com:value></com:values></fac:name>
      <egi:connector>
        <egi:connectorType>iec62196T2COMBO</egi:connectorType>
        <egi:chargingMode>mode4DC</egi:chargingMode>
        <egi:connectorFormat>cableMode3</egi:connectorFormat>
        <egi:maxPowerAtSocket>350000</egi:maxPowerAtSocket>
      </egi:connector>
    </egi:refillPoint>
  </egi:energyInfrastructureStation>
</egi:energyInfrastructureSite>
"""


def document(sites=SITE):
    return f"""
<d2:payload xmlns:d2="http://datex2.eu/schema/3/d2Payload"
 xmlns:egi="http://datex2.eu/schema/3/energyInfrastructure"
 xmlns:com="http://datex2.eu/schema/3/common"
 xmlns:fac="http://datex2.eu/schema/3/facilities"
 xmlns:loc="http://datex2.eu/schema/3/locationReferencing"
 xmlns:locx="http://datex2.eu/schema/3/locationExtension"
 xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
 xsi:type="egi:EnergyInfrastructureTablePublication">
 <com:publicationTime>2026-12-15T10:16:49.570+01:00</com:publicationTime>
 <com:publicationCreator>
  <com:country>ES</com:country><com:nationalIdentifier>dgt</com:nationalIdentifier>
 </com:publicationCreator>
 <egi:headerInformation><com:informationStatus>real</com:informationStatus></egi:headerInformation>
 <egi:energyInfrastructureTable id="ELECTROLINERAS">{sites}</egi:energyInfrastructureTable>
</d2:payload>""".strip()


def test_preserves_official_ids_timestamp_and_units():
    publication = parse_datex_dgt(BytesIO(document().encode()))
    assert publication.publication_time == datetime(2026, 12, 15, 9, 16, 49, 570_000, tzinfo=UTC)
    (site,) = publication.sites
    assert (site.site_id, site.name, site.province) == ("site-12", "Área & Estación", "Asturias")
    assert (site.latitude, site.longitude) == (Decimal("43.36"), Decimal("-5.85"))
    (point,) = site.points
    assert (point.point_id, point.published_name) == ("point-12", "ES*ZZZ*E12")
    (connector,) = point.connectors
    assert connector.max_power_w == 350_000
    assert connector.voltage_v is None
    assert connector.current_a is None
    assert point.registry_candidate == "point-12"
    assert point.ocpi_candidate == "ES*ZZZ*E12"
    assert point.auth_methods == ("rfid",)
    assert (site.operator_code, site.operator_name) == ("ES*ZZZ", "Operador")
    assert (site.address, site.municipality, site.postal_code) == ("Calle 1", "Oviedo", "33001")
    assert (site.hours_code, site.hours_label) == ("24/7", "Abierto siempre")
    assert site.accessible is None and site.accessibility_raw is None
    assert site.declared_updated_at == datetime(2026, 12, 11, 20, 16, tzinfo=UTC)
    assert (site.site_type, site.facilities) == ("openSpace", ("cafe",))


@pytest.mark.parametrize(
    ("payload", "message"),
    [
        (document()[:-7], "malformado"),
        (document(SITE.replace("point-12", "point-13") + SITE), "duplicados"),
        (document(SITE + SITE.replace("site-12", "site-13")), "duplicados entre"),
        (document(""), "vacío"),
        (document().replace('id="point-12"', ""), "Identificador"),
        (document().replace("Provincia: Asturias", "Población: Asturias"), "provincia"),
        (document().replace(">43.36<", ">91<"), "fuera de rango"),
        (document().replace(">350000<", ">NaN<"), "fuera de rango"),
        (document().replace("+01:00", ""), "zona horaria"),
        (document().replace(">real<", ">test<"), "catálogo real"),
    ],
)
def test_rejects_malformed_or_incomplete_publications(payload, message):
    with pytest.raises(DgtDatexError, match=message):
        parse_datex_dgt(BytesIO(payload.encode()))


@pytest.mark.parametrize("encoding", ["utf-8", "utf-16"])
def test_blocks_entities_before_expansion(encoding):
    xml = '<!DOCTYPE payload [<!ENTITY x "no expandir">]>' + document().replace(
        "Área &amp; Estación", "&x;"
    )
    with pytest.raises(DgtDatexError, match="DTD"):
        parse_datex_dgt(BytesIO(xml.encode(encoding)))


def test_rejects_large_payload():
    with pytest.raises(DgtDatexError, match="límite de bytes"):
        parse_datex_dgt(BytesIO(document().encode()), max_bytes=20)


def baseline(*, connector_count=1, power_kw=350, evse_id="ESZZZE12", registry="point-12"):
    return ChargingSite.model_validate(
        {
            "site_id": "site-12",
            "name": "Área & Estación",
            "address": "Calle 1",
            "municipality": "Oviedo",
            "province_id": "33",
            "province": "Asturias",
            "coordinates": {"latitude": "43.36", "longitude": "-5.85"},
            "operator": {"code": "ES*ZZZ", "name": "Operador"},
            "opening_hours": {"kind": "unknown"},
            "evses": [
                {
                    "evse_id": evse_id,
                    "registry_code": registry,
                    "updated_at_local": "2026-12-11T21:16:00",
                    "connectors": [
                        {
                            "connector_id": f"ripree-connector-{i}",
                            "standard": "IEC_62196_T2_COMBO",
                            "format": "CABLE",
                            "power_type": "DC",
                            "max_power_kw": power_kw,
                        }
                        for i in range(connector_count)
                    ],
                }
            ],
        }
    )


def test_nil_accessibility_is_distinct_from_explicit_boolean():
    payload = document().replace(
        '<fac:accessibility xsi:nil="true"/>', "<fac:accessibility>true</fac:accessibility>"
    )
    assert parse_datex_dgt(BytesIO(payload.encode())).sites[0].accessible is True


def test_comparison_preserves_both_baseline_keys_and_exact_connector_id():
    site = parse_datex_dgt(BytesIO(document().encode())).sites[0]
    result = compare_dgt_site(site, baseline())
    (point,) = result.points
    assert point.ripree_evse_id == "ESZZZE12"
    assert point.ripree_registry_code == "point-12"
    assert point.ripree_connector_ids == ("ripree-connector-0",)


@pytest.mark.parametrize(
    ("kwargs", "message"),
    [
        ({"power_kw": 349}, "Firma"),
        ({"connector_count": 2}, "uno a uno"),
        ({"evse_id": "ESZZZE123"}, "Identidad"),
        ({"registry": "other"}, "Identidad"),
    ],
)
def test_comparison_refuses_missing_or_conflicting_identities(kwargs, message):
    site = parse_datex_dgt(BytesIO(document().encode())).sites[0]
    with pytest.raises(DgtDatexError, match=message):
        compare_dgt_site(site, baseline(**kwargs))


def test_comparison_does_not_assign_equal_connector_signatures_by_array_position():
    site = parse_datex_dgt(BytesIO(document().encode())).sites[0]
    (point,) = site.points
    ambiguous = replace(site, points=(replace(point, connectors=point.connectors * 2),))
    with pytest.raises(DgtDatexError, match=r"Firma.*ambigua"):
        compare_dgt_site(ambiguous, baseline(connector_count=2))


def test_publication_rejects_duplicate_dates_and_foreign_type():
    duplicate = document().replace(
        "</com:publicationTime>",
        "</com:publicationTime><com:publicationTime>2000-01-01T10:00:00Z</com:publicationTime>",
    )
    with pytest.raises(DgtDatexError, match="repetidos"):
        parse_datex_dgt(BytesIO(duplicate.encode()))
    wrong_type = document().replace(
        "egi:EnergyInfrastructureTablePublication", "com:EnergyInfrastructureTablePublication"
    )
    with pytest.raises(DgtDatexError, match="catálogo real"):
        parse_datex_dgt(BytesIO(wrong_type.encode()))
    rebound_type = document().replace(
        'xsi:type="egi:ElectricChargingPoint"',
        'xmlns:fake="urn:other" xsi:type="fake:ElectricChargingPoint"',
    )
    with pytest.raises(DgtDatexError, match="recarga eléctrica"):
        parse_datex_dgt(BytesIO(rebound_type.encode()))


def test_audit_rejects_a_modified_or_different_generation_index(tmp_path):
    api = runpy.run_path(str(Path(__file__).resolve().parents[2] / "scripts/audit-dgt-datex.py"))
    path = tmp_path / "index.json"
    good = json.dumps(
        {
            "generation": "A",
            "schema_version": "1.2.0",
            "site_count": 8_000,
            "sites": [[str(index)] for index in range(8_000)],
        }
    ).encode()
    path.write_bytes(good)
    manifest = {
        "index": {
            "file": "index.json",
            "sha256": hashlib.sha256(good).hexdigest(),
            "bytes": len(good),
        },
        "generation": "A",
        "schema_version": "1.2.0",
        "site_count": 8_000,
    }
    assert len(api["load_index"](path, manifest)) == 8_000
    with pytest.raises(ValueError, match="inconsistente"):
        api["load_index"](path, {**manifest, "generation": "B"})
    path.write_bytes(good.replace(b'"123"', b'"abc"'))
    with pytest.raises(ValueError, match="manifiesto"):
        api["load_index"](path, manifest)


def test_explains_connector_differences_without_rebinding():
    site = parse_datex_dgt(BytesIO(document().encode())).sites[0]
    assert diagnose_connector_differences(site, baseline(power_kw=321)) == {
        "ningun_conector_compatible",
        "potencia_distinta",
    }
    point = site.points[0]
    unknown = replace(point.connectors[0], connector_format="unmapped")
    modified = replace(site, points=(replace(point, connectors=(unknown,)),))
    assert diagnose_connector_differences(modified, baseline()) == {
        "ningun_conector_compatible",
        "formato_datex_sin_mapeo",
    }
    with pytest.raises(DgtDatexError, match="Firma"):
        compare_dgt_site(modified, baseline())


def test_explains_ambiguity_and_keeps_registry_matching_strict():
    site = parse_datex_dgt(BytesIO(document().encode())).sites[0]
    assert diagnose_connector_differences(site, baseline(connector_count=2)) == {
        "recuento_de_conectores_distinto",
        "varios_conectores_compatibles",
    }
    assert diagnose_connector_differences(site, baseline(registry="other")) == {
        "identidad_registral_no_verificada"
    }
