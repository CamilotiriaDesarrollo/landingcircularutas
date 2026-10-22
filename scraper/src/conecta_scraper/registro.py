"""Registro de fuentes: el YAML que dice qué vigilar y cómo.

Dos archivos, dos propósitos:

- `fuentes/agregadores.yaml` (**Nivel A**) se escribe a mano. Son los portales
  que publican convocatorias nuevas de forma continua, y de ahí sale lo que el
  equipo todavía no conoce.
- `fuentes/vigilancia.yaml` (**Nivel B**) se GENERA desde el Excel maestro con
  `fuentes-init`, y se regenera cuando el Excel crece, conservando lo ya
  sondeado.

`url_listado` es el campo que decide si el Nivel B sirve. Vigilar la URL
registrada en el Excel no encuentra ediciones nuevas: 105 de las 218 URLs del
maestro son enlaces profundos a UNA convocatoria concreta, y la edición
siguiente se publica en otra URL (de 24 muestreadas, 6 ya dan 404). Lo que hay
que vigilar es la página que LISTA las convocatorias de ese sitio.
"""

from __future__ import annotations

from pathlib import Path
from typing import Literal

import yaml
from pydantic import BaseModel, Field

from . import config

TipoAcceso = Literal[
    "feed",
    "wpjson",
    "api",
    "jsonld",
    "sitemap",
    "html",
    "playwright",
    # Responde, pero no entrega nada: una fuente muda es peor que una caída,
    # porque calla para siempre sin que nadie se entere.
    "feed_vacio",
    "wpjson_vacio",
    "desconocido",
    "no_vigilable",
]

VIAS_UTILES = ("feed", "wpjson", "api", "jsonld", "sitemap", "html", "playwright")


class Fuente(BaseModel):
    id: str
    dominio: str = ""
    nombre: str = ""
    nivel: str = "B"

    # La URL registrada en el Excel (Nivel B) o la semilla declarada (Nivel A).
    url: str = ""
    # La página que LISTA convocatorias: la unidad de vigilancia real.
    url_listado: str = ""

    acceso: TipoAcceso = "desconocido"
    url_feed: str = ""
    url_api: str = ""
    url_sitemap: str = ""
    js: bool = False

    hoja_destino: str = ""
    idioma: str = ""

    # Solo Nivel A: dónde está cada item y su título. Lo demás se deriva.
    selectores: dict[str, str] = Field(default_factory=dict)
    # Plantilla de paginación, p. ej. "?page={n}". Sin ella, una sola página.
    paginacion: str = ""
    max_paginas: int = 1

    hojas: list[str] = Field(default_factory=list)
    ejemplos: list[str] = Field(default_factory=list)
    motivo: str = ""
    activa: bool = True

    @property
    def vigilable(self) -> bool:
        return self.activa and self.acceso not in ("no_vigilable",)

    @property
    def extraible(self) -> bool:
        """¿Hay por dónde sacar items, o solo sabemos que el sitio responde?"""
        return self.activa and self.acceso in VIAS_UTILES

    @property
    def objetivo(self) -> str:
        """La URL que se consulta en la corrida, en orden de preferencia."""
        return (
            self.url_feed
            or self.url_api
            or self.url_listado
            or self.url
            or (f"https://{self.dominio}" if self.dominio else "")
        )

    @property
    def hoja(self) -> str:
        if self.hoja_destino:
            return self.hoja_destino
        if len(self.hojas) == 1:
            return self.hojas[0]
        # Un dominio que alimenta las dos hojas se manda a Movilidad, que es
        # la grande y la que admite becas, residencias y eventos por igual.
        return config.HOJA_MOVILIDAD

    def urls_a_consultar(self) -> list[str]:
        base = self.objetivo
        if not base or not self.paginacion or self.max_paginas <= 1:
            return [base] if base else []
        return [
            base + self.paginacion.format(n=n)
            for n in range(1, self.max_paginas + 1)
        ]


class RegistroFuentes(BaseModel):
    version: int = 1
    nivel: str = "B"
    fuentes: list[Fuente] = Field(default_factory=list)

    def por_dominio(self) -> dict[str, Fuente]:
        return {f.dominio: f for f in self.fuentes if f.dominio}

    def por_id(self) -> dict[str, Fuente]:
        return {f.id: f for f in self.fuentes}


def ruta_vigilancia() -> Path:
    return config.DIR_FUENTES / "vigilancia.yaml"


def ruta_agregadores() -> Path:
    return config.DIR_FUENTES / "agregadores.yaml"


def cargar(ruta: Path) -> RegistroFuentes:
    if not ruta.exists():
        return RegistroFuentes()
    datos = yaml.safe_load(ruta.read_text(encoding="utf-8")) or {}
    return RegistroFuentes.model_validate(datos)


def cargar_todas() -> list[Fuente]:
    """Nivel A primero: descubre, y lo que descubre deduplica lo del Nivel B."""
    agregadores = cargar(ruta_agregadores())
    vigilancia = cargar(ruta_vigilancia())
    for f in agregadores.fuentes:
        f.nivel = "A"
    for f in vigilancia.fuentes:
        f.nivel = "B"
    return agregadores.fuentes + vigilancia.fuentes


def guardar(registro: RegistroFuentes, ruta: Path) -> None:
    ruta.parent.mkdir(parents=True, exist_ok=True)
    datos = registro.model_dump(mode="json", exclude_defaults=False)
    ruta.write_text(
        yaml.safe_dump(datos, allow_unicode=True, sort_keys=False, width=100),
        encoding="utf-8",
    )
