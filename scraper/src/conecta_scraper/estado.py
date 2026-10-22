"""Caché entre corridas: ETag, Last-Modified y salud de cada fuente.

Esto es desechable a propósito: si se borra, la corrida siguiente simplemente
vuelve a descargar todo. Lo que NO es desechable —qué se propuso y qué se
decidió— vive en `decisiones.py`, fuera de la carpeta ignorada por git.

La escritura es atómica (temporal + `os.replace`) y conserva la generación
anterior: un corte de luz a mitad de `json.dump` dejaría el archivo truncado,
y un estado corrupto hace que la corrida siguiente vea todo como nuevo.
"""

from __future__ import annotations

import json
import os
from dataclasses import asdict, dataclass, field
from datetime import datetime
from pathlib import Path

from . import config


@dataclass
class SaludFuente:
    etag: str = ""
    last_modified: str = ""
    ultima_corrida: str = ""
    items_ultima_corrida: int = 0
    corridas_sin_resultados: int = 0
    ultimo_error: str = ""
    hash_contenido: str = ""
    # Solo las fuentes `sitemap`: claves de las páginas ya descargadas, para no
    # pedirlas otra vez (ver `extraccion/sitemap.py`). Es desechable como todo
    # el estado: si se borra, la corrida siguiente vuelve a mirarlas, y la
    # deduplicación contra el historial de decisiones evita proponerlas de
    # nuevo.
    urls_vistas: list[str] = field(default_factory=list)

    @property
    def para_revisar(self) -> bool:
        return self.corridas_sin_resultados >= config.FALLOS_PARA_REVISAR


@dataclass
class Estado:
    version: int = 1
    ultima_corrida: str = ""
    fuentes: dict[str, SaludFuente] = field(default_factory=dict)

    def salud(self, fuente_id: str) -> SaludFuente:
        return self.fuentes.setdefault(fuente_id, SaludFuente())

    def registrar(self, fuente_id: str, items: int, error: str = "") -> None:
        s = self.salud(fuente_id)
        s.ultima_corrida = datetime.now(config.ZONA).isoformat(timespec="seconds")
        s.items_ultima_corrida = items
        s.ultimo_error = error
        s.corridas_sin_resultados = 0 if items else s.corridas_sin_resultados + 1


def cargar(ruta: Path | None = None) -> Estado:
    ruta = ruta or config.ARCHIVO_ESTADO
    if not ruta.exists():
        return Estado()
    try:
        datos = json.loads(ruta.read_text(encoding="utf-8"))
    except (json.JSONDecodeError, OSError):
        # Estado ilegible: se empieza de cero antes que fallar la corrida, y
        # el reporte lo dirá al no traer ETags previos.
        return Estado()
    return Estado(
        version=datos.get("version", 1),
        ultima_corrida=datos.get("ultima_corrida", ""),
        fuentes={
            k: SaludFuente(**v) for k, v in (datos.get("fuentes") or {}).items()
        },
    )


def guardar(estado: Estado, ruta: Path | None = None) -> None:
    ruta = ruta or config.ARCHIVO_ESTADO
    ruta.parent.mkdir(parents=True, exist_ok=True)
    estado.ultima_corrida = datetime.now(config.ZONA).isoformat(timespec="seconds")

    serializado = json.dumps(
        {
            "version": estado.version,
            "ultima_corrida": estado.ultima_corrida,
            "fuentes": {k: asdict(v) for k, v in estado.fuentes.items()},
        },
        ensure_ascii=False,
        indent=2,
    )

    if ruta.exists():
        respaldo = ruta.with_suffix(ruta.suffix + ".anterior")
        try:
            respaldo.write_text(ruta.read_text(encoding="utf-8"), encoding="utf-8")
        except OSError:
            pass

    temporal = ruta.with_suffix(ruta.suffix + ".tmp")
    temporal.write_text(serializado, encoding="utf-8")
    os.replace(temporal, ruta)
