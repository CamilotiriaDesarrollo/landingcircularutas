"""Deja la corrida que acaba de terminar en la rama `corridas`.

Lo llama el workflow `.github/workflows/corrida-scraper.yml` después del
scraper. La rama tiene esta forma, y es lo que lee la función de Vercel
(`client/api/internacional/`) para ofrecer el Excel en la página:

    ultima.json                  la corrida más reciente: carpeta, fecha, totales, excel
    indice.json                  las últimas corridas, de la más nueva a la más vieja
    salidas/<carpeta>/           el Excel de cola, reporte.json y reporte.md
    estado/estado.json           la caché del scraper (ETag, salud de cada fuente)
    decisiones.jsonl             copia de la memoria de propuestas, por si no llegó a main
    client/vercel.json           le dice a Vercel que no despliegue esta rama

Solo usa la biblioteca estándar: no tiene por qué depender del paquete del scraper.
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import sys
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

ZONA = ZoneInfo("America/Bogota")

# Cuántas corridas se conservan en la rama. Cada una pesa ~150 KB: 60 son
# unos 9 MB y más de un año de corridas semanales.
MAX_CORRIDAS = 60

# Vercel despliega cada rama que recibe un push, y busca su configuración en
# `client/` (el Root Directory del proyecto). Esta rama no tiene front: sin
# este archivo, cada corrida dejaba un despliegue fallido en el panel.
VERCEL_SIN_DESPLIEGUE = {"git": {"deploymentEnabled": False}, "ignoreCommand": "exit 0"}


def _escribir_json(ruta: Path, datos: object) -> None:
    ruta.parent.mkdir(parents=True, exist_ok=True)
    ruta.write_text(json.dumps(datos, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def carpeta_nueva(salidas: Path, antes: set[str]) -> Path:
    """La carpeta que dejó esta corrida: la que no estaba antes y tiene reporte.

    No se deduce de la hora: el scraper se pone su propio sello al arrancar,
    y el del workflow nunca coincide con él.
    """
    nuevas = sorted(
        p for p in salidas.iterdir()
        if p.is_dir() and p.name not in antes and (p / "reporte.json").exists()
    )
    if not nuevas:
        raise SystemExit(f"El scraper no dejó ninguna carpeta nueva con reporte en {salidas}")
    return nuevas[-1]


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    p.add_argument("--salidas", type=Path, required=True)
    p.add_argument("--antes", type=Path, required=True,
                   help="Lista de las carpetas que había en salidas/ antes de correr")
    p.add_argument("--estado", type=Path, required=True)
    p.add_argument("--decisiones", type=Path, help="decisiones.jsonl, para dejar una copia")
    p.add_argument("--rama", type=Path, required=True, help="Copia de trabajo de la rama corridas")
    p.add_argument("--run-id", required=True)
    p.add_argument("--run-url", default="")
    p.add_argument("--origen", default="manual")
    args = p.parse_args(argv)

    antes = set(args.antes.read_text(encoding="utf-8").split()) if args.antes.exists() else set()
    origen = carpeta_nueva(args.salidas, antes)
    carpeta = origen.name

    destino = args.rama / "salidas" / carpeta
    if destino.exists():
        shutil.rmtree(destino)
    destino.mkdir(parents=True)
    for archivo in origen.iterdir():
        if archivo.is_file():
            shutil.copy2(archivo, destino / archivo.name)

    reporte = json.loads((origen / "reporte.json").read_text(encoding="utf-8"))
    excels = sorted(destino.glob("Convocatorias_nuevas_*.xlsx"))
    corrida = {
        "run_id": str(args.run_id),
        "run_url": args.run_url,
        "carpeta": carpeta,
        "fecha": datetime.now(ZONA).isoformat(timespec="seconds"),
        "origen": args.origen,
        "totales": reporte.get("totales") or {},
        # Ruta dentro de la rama; vacía si la corrida no dejó Excel.
        "excel": f"salidas/{carpeta}/{excels[-1].name}" if excels else "",
    }

    indice_ruta = args.rama / "indice.json"
    try:
        indice = json.loads(indice_ruta.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        indice = []
    indice = [c for c in indice if c.get("run_id") != corrida["run_id"]]
    indice.insert(0, corrida)
    sobrantes, indice = indice[MAX_CORRIDAS:], indice[:MAX_CORRIDAS]
    vigentes = {c["carpeta"] for c in indice}
    for vieja in sobrantes:
        if vieja.get("carpeta") and vieja["carpeta"] not in vigentes:
            shutil.rmtree(args.rama / "salidas" / vieja["carpeta"], ignore_errors=True)

    _escribir_json(indice_ruta, indice)
    _escribir_json(args.rama / "ultima.json", corrida)
    if args.estado.exists():
        (args.rama / "estado").mkdir(exist_ok=True)
        shutil.copy2(args.estado, args.rama / "estado" / "estado.json")
    if args.decisiones and args.decisiones.exists():
        shutil.copy2(args.decisiones, args.rama / "decisiones.jsonl")
    _escribir_json(args.rama / "client" / "vercel.json", VERCEL_SIN_DESPLIEGUE)

    # El paso siguiente del workflow usa la carpeta en el mensaje del commit.
    salida_gh = os.environ.get("GITHUB_OUTPUT")
    if salida_gh:
        with open(salida_gh, "a", encoding="utf-8") as f:
            f.write(f"carpeta={carpeta}\n")
    print(f"Corrida {carpeta} publicada en la rama: {corrida['excel'] or '(sin Excel)'}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
