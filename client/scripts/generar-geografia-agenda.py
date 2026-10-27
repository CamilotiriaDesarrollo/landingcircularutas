"""Descarga límites MGN del DANE para la Agenda y guarda GeoJSON ligero.

Ejecutar desde la raíz: python client/scripts/generar-geografia-agenda.py
Fuente: https://geoservicios.esri.co/arcgis/rest/services/DatosAbiertos/
La geometría se simplifica en el servicio a 0.003 grados para lectura web.
"""

from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import urlopen


ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "client" / "public" / "data"
BASE = "https://geoservicios.esri.co/arcgis/rest/services/DatosAbiertos"
NOMBRES_CORREGIDOS = {"68327": "GÜEPSA", "52240": "CHACHAGÜÍ", "52427": "MAGÜÍ", "15332": "GÜICÁN", "15816": "TOGÜÍ"}


def fetch_layer(service: str, fields: str, offset: float) -> dict:
    params = {
        "where": "1=1",
        "outFields": fields,
        "outSR": 4326,
        "geometryPrecision": 5,
        "maxAllowableOffset": offset,
        "f": "geojson",
    }
    url = f"{BASE}/{service}/MapServer/0/query?{urlencode(params)}"
    with urlopen(url, timeout=90) as response:
        data = json.load(response)
    if data.get("type") != "FeatureCollection" or not data.get("features"):
        raise ValueError(f"Respuesta inválida para {service}: {data.get('error')}")
    return data


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    sources = [
        ("MGN_Departamentos", "DPTO_CCDGO,DPTO_CNMBR,DEPTO", 0.002, "agenda_departamentos.geojson"),
        ("MGN_Municipios", "DPTO_CCDGO,MPIO_CCDGO,MPIO_CNMBR,MPIO_CCNCT,DEPTO,MUNICIPIO", 0.003, "agenda_municipios.geojson"),
    ]
    for service, fields, offset, filename in sources:
        data = fetch_layer(service, fields, offset)
        features = []
        for f in data["features"]:
            p = f["properties"]
            code = str(p["DPTO_CCDGO"]).zfill(2)
            if service == "MGN_Municipios":
                municipal_code = str(p.get("MPIO_CCNCT") or code + str(p["MPIO_CCDGO"]).zfill(3)).zfill(5)
                properties = {"codigo": municipal_code, "departamentoCodigo": code, "nombre": NOMBRES_CORREGIDOS.get(municipal_code, p.get("MUNICIPIO") or p["MPIO_CNMBR"]), "departamento": p.get("DEPTO")}
            else:
                properties = {"codigo": code, "nombre": p.get("DEPTO") or p["DPTO_CNMBR"]}
            features.append({"type": "Feature", "properties": properties, "geometry": f["geometry"]})
        if len(features) < (30 if service == "MGN_Departamentos" else 1100):
            raise ValueError(f"Cobertura incompleta de {service}: {len(features)}")
        path = OUT / filename
        output = {
            "type": "FeatureCollection",
            "metadata": {
                "fuente": f"{BASE}/{service}/MapServer/0",
                "copyright": "Departamento Administrativo Nacional de Estadística (DANE)",
                "consultaUTC": datetime.now(timezone.utc).isoformat(),
                "simplificacionGrados": offset,
            },
            "features": features,
        }
        path.write_text(json.dumps(output, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        print(f"{filename}: {len(features)} polígonos, {path.stat().st_size // 1024} KiB")


if __name__ == "__main__":
    main()
