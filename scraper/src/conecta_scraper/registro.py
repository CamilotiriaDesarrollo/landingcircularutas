"""Registro de fuentes: el YAML que dice qué vigilar y cómo.

Nivel B (vigilancia) se GENERA desde el Excel maestro — los dominios que el
equipo ya registró. No se escribe a mano: `fuentes-init` lo produce y lo
vuelve a producir cuando el Excel crece, conservando lo que se haya ajustado.
"""

from __future__ import annotations

from pathlib import Path
from typing import Literal

import yaml
from pydantic import BaseModel, Field

from . import config

TipoAcceso = Literal["feed", "wpjson", "sitemap", "html", "desconocido", "no_vigilable"]


class Fuente(BaseModel):
    id: str
    dominio: str
    url: str
    acceso: TipoAcceso = "desconocido"
    # URL concreta del feed o de la API, cuando el sondeo la encontró.
    url_feed: str = ""
    url_api: str = ""
    # Solo para sitios que no sirven nada sin ejecutar JS.
    js: bool = False
    hojas: list[str] = Field(default_factory=list)
    # Nombres de registros del maestro que salieron de este dominio: sirven
    # para reconocer la nueva edición y para depurar el reporte.
    ejemplos: list[str] = Field(default_factory=list)
    motivo: str = ""
    activa: bool = True

    @property
    def vigilable(self) -> bool:
        return self.activa and self.acceso != "no_vigilable"


class RegistroFuentes(BaseModel):
    version: int = 1
    nivel: str = "B"
    fuentes: list[Fuente] = Field(default_factory=list)

    def por_dominio(self) -> dict[str, Fuente]:
        return {f.dominio: f for f in self.fuentes}


def ruta_vigilancia() -> Path:
    return config.DIR_FUENTES / "vigilancia.yaml"


def ruta_agregadores() -> Path:
    return config.DIR_FUENTES / "agregadores.yaml"


def cargar(ruta: Path) -> RegistroFuentes:
    if not ruta.exists():
        return RegistroFuentes()
    datos = yaml.safe_load(ruta.read_text(encoding="utf-8")) or {}
    return RegistroFuentes.model_validate(datos)


def guardar(registro: RegistroFuentes, ruta: Path) -> None:
    ruta.parent.mkdir(parents=True, exist_ok=True)
    datos = registro.model_dump(mode="json")
    ruta.write_text(
        yaml.safe_dump(datos, allow_unicode=True, sort_keys=False, width=100),
        encoding="utf-8",
    )
