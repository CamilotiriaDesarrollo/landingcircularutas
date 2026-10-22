"""Candado de corrida: que dos ejecuciones no se pisen.

Pasa de verdad: el botón de la página y la tarea semanal pueden coincidir, y
dos corridas simultáneas escribirían el mismo `estado.json` y propondrían dos
veces lo mismo. El candado guarda el PID para poder distinguir un proceso vivo
de un candado huérfano de una corrida que murió.
"""

from __future__ import annotations

import csv
import json
import os
from contextlib import contextmanager
from datetime import datetime, timedelta

from . import config

ARCHIVO = config.DIR_DATOS / "corrida.lock"

# Un candado más viejo que esto se considera huérfano aunque su PID parezca
# vivo. Cubre la reutilización de PID: si la corrida muere de golpe y Windows
# le asigna ese número a otro proceso, el candado quedaría respetado por error
# y la tarea semanal dejaría de correr en silencio. El tope de una corrida son
# 2 h (ver ScraperService), así que 3 h es margen de sobra.
MAX_EDAD = timedelta(hours=3)


class CorridaEnCurso(RuntimeError):
    pass


def _proceso_vivo(pid: int) -> bool:
    if pid <= 0:
        return False
    if os.name == "nt":
        import subprocess

        try:
            salida = subprocess.run(
                ["tasklist", "/FI", f"PID eq {pid}", "/NH", "/FO", "CSV"],
                capture_output=True, text=True, timeout=10,
            ).stdout
        except Exception:  # noqa: BLE001
            return True  # ante la duda, se respeta el candado
        # Comparación EXACTA del campo PID, no substring contra toda la línea:
        # la columna de memoria trae números con separador de miles y un PID
        # corto podría aparecer ahí dentro.
        for fila in csv.reader(salida.splitlines()):
            if len(fila) >= 2 and fila[1].strip().strip('"') == str(pid):
                return True
        return False
    try:
        os.kill(pid, 0)
    except OSError:
        return False
    return True


def _demasiado_viejo(inicio: str) -> bool:
    if not inicio:
        return False
    try:
        comenzado = datetime.fromisoformat(inicio)
    except ValueError:
        return True  # sello ilegible: no se puede confiar en el candado
    if comenzado.tzinfo is None:
        comenzado = comenzado.replace(tzinfo=config.ZONA)
    return datetime.now(config.ZONA) - comenzado > MAX_EDAD


@contextmanager
def tomar():
    ARCHIVO.parent.mkdir(parents=True, exist_ok=True)

    if ARCHIVO.exists():
        try:
            datos = json.loads(ARCHIVO.read_text(encoding="utf-8"))
        except (json.JSONDecodeError, OSError):
            datos = {}
        pid = int(datos.get("pid", 0) or 0)
        inicio = str(datos.get("inicio", ""))
        if _proceso_vivo(pid) and not _demasiado_viejo(inicio):
            raise CorridaEnCurso(
                f"Ya hay una corrida en curso (PID {pid}, desde "
                f"{inicio or '?'}). Si estás seguro de que no, "
                f"borra {ARCHIVO}"
            )
        # Candado huérfano: el proceso murió, o lleva más de MAX_EDAD y su PID
        # fue reutilizado. Se pisa, porque lo contrario deja la tarea semanal
        # muerta en silencio hasta que alguien entre al servidor a borrarlo.
        ARCHIVO.unlink(missing_ok=True)

    ARCHIVO.write_text(
        json.dumps(
            {
                "pid": os.getpid(),
                "inicio": datetime.now(config.ZONA).isoformat(timespec="seconds"),
            }
        ),
        encoding="utf-8",
    )
    try:
        yield
    finally:
        ARCHIVO.unlink(missing_ok=True)
