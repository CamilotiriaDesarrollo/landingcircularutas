"""Extract the countries used by Ventana Internacional from Natural Earth.

Source: Natural Earth 1:110m Admin 0 map units (public domain).
https://www.naturalearthdata.com/downloads/110m-cultural-vectors/
Run from any directory: python client/scripts/generar-poligonos-paises-ventana.py
"""

import json
from pathlib import Path
from urllib.request import urlopen


ROOT = Path(__file__).resolve().parents[1]
CATALOG = ROOT / "public/data/eventosInternacionales.json"
OUTPUT = ROOT / "public/data/poligonos_paises_ventana.json"
SOURCE = (
    "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/"
    "ne_110m_admin_0_map_units.geojson"
)


def polygons(geometry):
    coordinates = geometry["coordinates"]
    return [coordinates] if geometry["type"] == "Polygon" else coordinates


def rounded(value):
    if isinstance(value, list):
        return [rounded(item) for item in value]
    return round(value, 4)


def main():
    with CATALOG.open(encoding="utf-8") as file:
        countries = {
            event["pais"]
            for event in json.load(file)
            if isinstance(event.get("lat"), (int, float))
            and isinstance(event.get("lng"), (int, float))
        }

    with urlopen(SOURCE) as response:
        features = json.load(response)["features"]

    outlines = {}
    united_kingdom = []
    for feature in features:
        properties = feature["properties"]
        name = properties.get("NAME_ES")
        shape = rounded(polygons(feature["geometry"]))
        if name in countries:
            outlines[name] = shape
        if properties.get("ADMIN") == "United Kingdom":
            united_kingdom.extend(shape)

    if "Reino Unido" in countries:
        outlines["Reino Unido"] = united_kingdom

    missing = countries - outlines.keys()
    if missing:
        raise ValueError(f"Missing outlines: {', '.join(sorted(missing))}")

    payload = {
        "source": "Natural Earth 1:110m Admin 0 map units (public domain)",
        "countries": dict(sorted(outlines.items())),
    }
    OUTPUT.write_text(
        json.dumps(payload, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )
    print(f"Wrote {len(outlines)} outlines to {OUTPUT}")


if __name__ == "__main__":
    main()
