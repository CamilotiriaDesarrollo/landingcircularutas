"""Registro append-only de qué se propuso y qué decidió cada persona.

Cumple dos funciones que no se pueden mezclar con la caché:

1. **Memoria.** Lo rechazado no se vuelve a proponer. Sin esto, cada corrida
   semanal repite el mismo ruido y el revisor abandona la herramienta.
2. **Trazabilidad (DI-GSI-010).** Queda escrito quién autorizó publicar cada
   convocatoria y cuándo. La IP no se registra porque todavía no hay un
   endpoint autenticado: el disparador es una tarea programada local.

Es JSONL y append-only para que dos corridas no se pisen y para que el
historial sea auditable línea a línea.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path

from . import config

PROPUESTA = "propuesta"
APROBADA = "aprobada"
RECHAZADA = "rechazada"


@dataclass
class Decision:
    hash: str
    decision: str
    nombre: str = ""
    fuente: str = ""
    url: str = ""
    hoja_destino: str = ""
    corrida: str = ""
    revisor: str = ""
    fecha: str = ""
    usuario_so: str = ""

    def como_linea(self) -> str:
        return json.dumps(self.__dict__, ensure_ascii=False)


def _ahora() -> str:
    return datetime.now(config.ZONA).isoformat(timespec="seconds")


def _usuario_so() -> str:
    import getpass

    try:
        return getpass.getuser()
    except Exception:  # noqa: BLE001 — en un servicio puede no haber usuario
        return ""


def anotar(decisiones: list[Decision], ruta: Path | None = None) -> int:
    """Añade líneas al final. Nunca reescribe lo ya escrito."""
    ruta = ruta or config.ARCHIVO_DECISIONES
    if not decisiones:
        return 0
    ruta.parent.mkdir(parents=True, exist_ok=True)
    with ruta.open("a", encoding="utf-8", newline="\n") as f:
        for d in decisiones:
            d.fecha = d.fecha or _ahora()
            d.usuario_so = d.usuario_so or _usuario_so()
            f.write(d.como_linea() + "\n")
    return len(decisiones)


def leer(ruta: Path | None = None) -> list[Decision]:
    ruta = ruta or config.ARCHIVO_DECISIONES
    if not ruta.exists():
        return []
    salida: list[Decision] = []
    for linea in ruta.read_text(encoding="utf-8").splitlines():
        linea = linea.strip()
        if not linea:
            continue
        try:
            datos = json.loads(linea)
        except json.JSONDecodeError:
            continue  # una línea corrupta no invalida el historial
        salida.append(Decision(**{k: datos.get(k, "") for k in Decision.__annotations__}))
    return salida


def hashes_vistos(ruta: Path | None = None) -> set[str]:
    """Todo lo que ya pasó por la cola alguna vez, con cualquier resultado."""
    return {d.hash for d in leer(ruta)}


def por_hash(ruta: Path | None = None) -> dict[str, Decision]:
    """La última decisión de cada hash (el archivo es append-only: gana la última)."""
    ultima: dict[str, Decision] = {}
    for d in leer(ruta):
        ultima[d.hash] = d
    return ultima


def registrar_propuestas(candidatos, corrida: str, ruta: Path | None = None) -> int:
    return anotar(
        [
            Decision(
                hash=c.hash,
                decision=PROPUESTA,
                nombre=c.nombre,
                fuente=c.fuente,
                url=c.url_web or c.url_origen,
                hoja_destino=c.hoja_destino,
                corrida=corrida,
            )
            for c in candidatos
        ],
        ruta,
    )
