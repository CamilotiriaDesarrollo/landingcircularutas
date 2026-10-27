"""Genera el inventario público de Agenda a partir del Excel local.

Requisitos: python -m pip install openpyxl
Ejecutar desde la raíz del repositorio:
  python client/scripts/generar-agenda-festivales.py

Las coordenadas representan el municipio (mediana de puntos culturales), nunca
la sede del evento. Los registros sin correspondencia quedan sin coordenadas.
"""

from __future__ import annotations

import json
import re
import statistics
import unicodedata
from collections import defaultdict
from datetime import date, datetime
from pathlib import Path

from openpyxl import load_workbook


ROOT = Path(__file__).resolve().parents[2]
EXCEL = ROOT / "Datos de mapa" / "festivales_colombia_2026_base (1).xlsx"
GEO = ROOT / "Datos de mapa" / "Espacios_de_las_Artes,_las_Culturas_y_los_Saberes_20261007.geojson"
GEO_FALLBACK = ROOT / "client" / "public" / "data" / "circuitos.geojson"
OUT = ROOT / "client" / "public" / "data" / "festivales2026.json"
DEPARTMENTS = ROOT / "client" / "public" / "data" / "agenda_departamentos.geojson"
MUNICIPALITIES = ROOT / "client" / "public" / "data" / "agenda_municipios.geojson"


def norm(value: object) -> str:
    text = unicodedata.normalize("NFKD", str(value or "").lower())
    text = "".join(c for c in text if not unicodedata.combining(c))
    return re.sub(r"[^a-z0-9]+", " ", text).strip()


def dept_key(dept: object) -> str:
    d = norm(dept)
    if d.startswith("bogota"):
        return "bogota"
    if "san andres" in d and "providencia" in d:
        return "san andres"
    return d


def place_key(dept: object, city: object) -> tuple[str, str]:
    d, c = dept_key(dept), norm(city)
    if d == "bogota":
        d, c = "bogota", "bogota"
    elif d == "san andres":
        if c.startswith("san andres"):
            c = "san andres"
    elif d == "bolivar" and c in {"cartagena", "cartagena de indias"}:
        c = "cartagena"
    elif d == "bolivar" and c in {"mompox", "santa cruz de mompox"}:
        c = "mompos"
    elif d == "valle del cauca" and c in {"cali", "santiago de cali"}:
        c = "cali"
    elif d == "narino" and c in {"tumaco", "san andres de tumaco"}:
        c = "tumaco"
    aliases = {
        ("meta", "calvario"): "el calvario",
        ("meta", "dorado"): "el dorado",
        ("meta", "vista hermosa"): "vistahermosa",
        ("meta", "macarena"): "la macarena",
        ("meta", "san martin de los llanos"): "san martin",
        ("tolima", "el espinal"): "espinal",
        ("tolima", "el guamo"): "guamo",
        ("tolima", "mariquita"): "san sebastian de mariquita",
        ("antioquia", "el retiro"): "retiro",
        ("antioquia", "carolina del principe"): "carolina",
        ("antioquia", "el penol"): "penol",
        ("antioquia", "donmatias"): "don matias",
        ("antioquia", "santa fe de antioquia"): "santafe de antioquia",
        ("boyaca", "villa de leyva"): "villa de leiva",
        ("cundinamarca", "san juan de rioseco"): "san juan de rio seco",
        ("meta", "fuentedeoro"): "fuente de oro",
        ("cordoba", "santa cruz de lorica"): "lorica",
        ("valle del cauca", "buga"): "guadalajara de buga",
        ("norte de santander", "cucuta"): "san jose de cucuta",
        ("norte de santander", "salazar de las palmas"): "salazar",
        ("cundinamarca", "ubate"): "villa de san diego de ubate",
    }
    c = aliases.get((d, c), c)
    return d, c


def rows(sheet):
    iterator = sheet.values
    columns = next(iterator)
    for values in iterator:
        yield dict(zip(columns, values))


def clean(value):
    if isinstance(value, (date, datetime)):
        return value.date().isoformat() if isinstance(value, datetime) else value.isoformat()
    return value.strip() if isinstance(value, str) else value


def main() -> None:
    workbook = load_workbook(EXCEL, read_only=True, data_only=True)
    with DEPARTMENTS.open(encoding="utf-8") as source:
        department_shapes = json.load(source)
    with MUNICIPALITIES.open(encoding="utf-8") as source:
        municipality_shapes = json.load(source)
    department_codes = {dept_key(f["properties"]["nombre"]): f["properties"]["codigo"] for f in department_shapes["features"]}
    municipality_codes = {place_key(f["properties"]["departamento"], f["properties"]["nombre"]): f["properties"]["codigo"] for f in municipality_shapes["features"]}
    festival_rows = list(rows(workbook["Festivales"]))
    agenda_rows = list(rows(workbook["Agenda 2026"]))
    festivals = {row["id_evento"]: row for row in festival_rows}
    agenda = {row["id_evento"]: row for row in agenda_rows}
    if len(festivals) != len(festival_rows) or len(agenda) != len(agenda_rows):
        raise ValueError("Hay IDs de evento duplicados en alguna de las hojas")
    if festivals.keys() != agenda.keys():
        raise ValueError("Las hojas Festivales y Agenda 2026 no tienen los mismos IDs")

    places: dict[tuple[str, str], list[tuple[float, float]]] = defaultdict(list)
    primary_keys: set[tuple[str, str]] = set()
    for path in (GEO, GEO_FALLBACK):
        with path.open(encoding="utf-8") as source:
            geo = json.load(source)
        for feature in geo["features"]:
            if (feature.get("geometry") or {}).get("type") != "Point":
                continue
            props = feature.get("properties") or {}
            key = place_key(props.get("departamento"), props.get("municipio"))
            if not all(key) or (path == GEO_FALLBACK and key in primary_keys):
                continue
            coordinates = feature["geometry"].get("coordinates") or []
            if len(coordinates) >= 2:
                lon, lat = coordinates[:2]
                if isinstance(lat, (float, int)) and isinstance(lon, (float, int)) and -5 <= lat <= 14 and -82 <= lon <= -66:
                    places[key].append((lat, lon))
        if path == GEO:
            primary_keys = set(places)

    result = []
    missing = []
    for event_id, base in festivals.items():
        calendar = agenda[event_id]
        key = place_key(base["departamento"], base["municipio"])
        points = places.get(key, [])
        position = [round(statistics.median(v), 5) for v in zip(*points)] if points else None
        if not position:
            missing.append((base["departamento"], base["municipio"]))
        mes_referencia = calendar["mes_referencia"]
        if not mes_referencia and calendar["precision_temporal"] == "Mes estimado":
            # Treinta y un filas conservan el mes solo en la ventana sintética.
            # Recuperamos únicamente el mes, nunca los días 1/último como fechas.
            synthetic = calendar["fecha_calendario_inicio"]
            if isinstance(synthetic, (date, datetime)):
                mes_referencia = synthetic.month
        record = {
            "id": event_id,
            "nombre": clean(base["nombre_evento"]),
            "descripcion": clean(base["descripcion"]),
            "categoria": clean(base["categoria_principal"]),
            "subcategoria": clean(base["subcategoria"]),
            "departamento": clean(base["departamento"]),
            "municipio": clean(base["municipio"]),
            "departamentoCodigo": department_codes.get(dept_key(base["departamento"])),
            "municipioCodigo": municipality_codes.get(key),
            "region": clean(base["region_natural"]),
            "fechaInicio": clean(calendar["fecha_publicada_inicio"]),
            "fechaFin": clean(calendar["fecha_publicada_fin"]),
            "mesReferencia": clean(mes_referencia),
            "precision": clean(calendar["precision_temporal"]),
            "etiquetaFecha": clean(calendar["etiqueta_fecha"]),
            "estadoVerificacion": clean(base["estado_verificacion_2026"]),
            "periodicidad": clean(base["periodicidad"]),
            "sede": clean(base["sede_o_espacio"]),
            "organizador": clean(base["organizador"]),
            "acceso": clean(base["tipo_acceso"]),
            "sitio": clean(base["sitio_evento"]),
            "fuente": clean(base["nombre_fuente"]),
            "urlFuente": clean(base["url_fuente_principal"]),
            "notas": clean(base["notas_de_verificacion"]),
            "alertaAcceso": clean(calendar["alerta_acceso_cultural"]),
            "coordenadas": position,
        }
        result.append(record)

    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps({"anio": 2026, "total": len(result), "eventos": result}, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"Generados {len(result)} festivales en {OUT.relative_to(ROOT)}")
    print(f"Municipios aproximados: {len(result) - len(missing)}; sin ubicación: {len(missing)}")
    print(f"Polígonos municipales asociados: {sum(bool(e['municipioCodigo']) for e in result)}; sin polígono: {sum(not e['municipioCodigo'] for e in result)}")
    print("Sin ubicación más frecuentes:")
    from collections import Counter
    for place, count in Counter(missing).most_common(15):
        print(f"  {place}: {count}")


if __name__ == "__main__":
    main()
