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
    # Esta fuente solo se alcanza con el navegador: `requests` no conecta.
    # Lo apunta el sondeo cuando tuvo que recurrir a Chromium, y así la corrida
    # va directa a él en vez de esperar un minuto a que `requests` se rinda.
    # No es `js`: aquí el navegador solo trae los bytes y el extractor es el
    # de siempre; `js` es para páginas que no sirven nada sin ejecutar su JS.
    via_navegador: bool = False
    # Si no está vacío, una persona afinó esta fuente a mano y el sondeo no la
    # toca. El texto dice POR QUÉ, y vive aquí y no en un comentario del YAML
    # porque este archivo se regenera entero y los comentarios no sobreviven.
    # Sin esto, `fuentes-init --sondear --resondear` volvía a sondear todas las
    # fuentes vigilables y pisaba cada corrección con el feed general que el
    # sondeo había elegido, que es justo lo que la corrección estaba arreglando.
    curada: str = ""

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
    def usa_sitemap(self) -> bool:
        """¿Lo que se lee es el sitemap, y no la página o el feed?

        Es el caso de las fuentes `sitemap`, y también el de las `html` SIN
        selectores: `html.extraer` devuelve `[]` sin un selector `item`, así
        que un listado HTML no declarado no da nada por sí solo. El sondeo
        prefiere `html` sobre `sitemap` cuando encuentra las dos cosas y
        conserva `url_sitemap`, y por eso había fuentes con un sitemap sin
        usar dando cero (aucegypt, campusfrance, daad, oas, rmit).

        Si la fuente SÍ declara selectores, manda la página: es más precisa.
        """
        if not self.url_sitemap:
            return False
        return self.acceso == "sitemap" or (
            self.acceso in ("html", "playwright") and not self.selectores
        )

    @property
    def objetivo(self) -> str:
        """La URL que se consulta en la corrida, en orden de preferencia."""
        if self.usa_sitemap:
            # Antes se descargaba la portada del sitio y se le pasaba un
            # extractor HTML sin selectores: las fuentes de sitemap daban
            # cero items. Lo que hay que leer es el sitemap.
            return self.url_sitemap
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
