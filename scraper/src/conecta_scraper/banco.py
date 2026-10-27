"""Qué se le cuenta a una persona de cada sitio del banco de conocimiento.

El banco es la cara pública de las fuentes. No habla de cómo las lee el
scraper, sino de qué es cada sitio y qué se puede consultar en él, dicho para
alguien que crea y quiere saber a dónde ir. Eso lo escribe una persona, a mano,
en `fuentes/banco.yaml`: una descripción no se deriva de un dominio, y una
inventada mandaría a alguien a un sitio que no es lo que se le dijo.

Lo que SÍ trae la máquina —logo, color, si el sitio abre— vive aparte, en
`fuentes/identidad.json`, que escribe `identidad.py`. Son dos archivos porque
el primero lo edita una persona y el segundo se regenera: mezclados, una
regeneración pisaba una frase, o una frase escrita a mano quedaba atrapada en
un archivo que se reescribe entero.

La clave de los dos es el DOMINIO y no el id de la fuente: `aerowaves` (nivel A)
y `aerowaves-org` (nivel B) son el mismo sitio y deben dar una sola tarjeta.
"""

from __future__ import annotations

import json
import re

import yaml
from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator

from . import config, registro
from .normalizar import enlaces

# Dominios cuya «página» es de otro: no hay un sitio detrás con cara propia.
# Las redes sociales y los formularios ya los cubre `enlaces.NO_VIGILABLES`.
PAGINAS_AJENAS = ("mailchi.mp",)

# ── Vocabulario ─────────────────────────────────────────────────────────────
# (id, etiqueta). El orden es el de los chips del filtro en la página, y la
# etiqueta es lo que lee la persona, así que va en su idioma y sin jerga.
TIPOS: tuple[tuple[str, str], ...] = (
    ("portales", "Portales de convocatorias"),
    ("becas", "Becas y estudios"),
    ("residencias", "Residencias"),
    ("fondos", "Fondos y premios"),
    ("festivales", "Festivales y mercados"),
    ("congresos", "Congresos y encuentros"),
    ("redes", "Redes e instituciones"),
)

# Un sitio multidisciplinar se deja SIN disciplina, no con todas: filtrar por
# «Danza» tiene que devolver los sitios de danza, no medio catálogo.
DISCIPLINAS: tuple[tuple[str, str], ...] = (
    ("danza", "Danza"),
    ("teatro", "Teatro y circo"),
    ("musica", "Música"),
    ("cine", "Cine y audiovisual"),
    ("artes-visuales", "Artes visuales"),
    ("literatura", "Literatura y libro"),
    ("diseno", "Diseño y cultura digital"),
    ("patrimonio", "Museos y patrimonio"),
)

# Lo que se escribe en `pais` cuando el sitio no es de un solo país. La página
# los agrupa aparte en la lista de países («Alcance»): «Internacional» e
# «Iberoamérica» no son un lugar donde vivir, y mezclados con «Irlanda» y
# «Italia» en orden alfabético quedaban perdidos en medio de la lista. Un valor
# de `pais` que no esté aquí sale en «Países», que es el fallo menos dañino.
ALCANCES: tuple[str, ...] = (
    "Internacional", "Iberoamérica", "Latinoamérica", "Américas", "Europa", "Asia y Europa",
)

# Códigos de idioma que se reconocen, con su nombre en español. Un código que
# no esté aquí no se enseña: es mejor no decir el idioma que decirlo mal.
IDIOMAS: dict[str, str] = {
    "es": "Español", "en": "Inglés", "fr": "Francés", "de": "Alemán",
    "pt": "Portugués", "it": "Italiano", "ca": "Catalán", "eu": "Euskera",
    "gl": "Gallego", "nl": "Neerlandés", "sv": "Sueco", "da": "Danés",
    "no": "Noruego", "fi": "Finés", "ga": "Irlandés", "cs": "Checo",
    "sk": "Eslovaco", "hu": "Húngaro", "et": "Estonio", "pl": "Polaco",
    "tr": "Turco", "ja": "Japonés", "zh": "Chino", "ko": "Coreano",
    "ru": "Ruso", "ar": "Árabe", "el": "Griego", "ro": "Rumano",
}

# «Muy corta» fue lo que se pidió: una frase que se lee de un vistazo. En la
# tarjeta caben unos 36 caracteres por línea y se muestran tres, así que a más
# de ~105 el final se corta con puntos suspensivos (le pasó a Ibermuseos y a
# SEGIB con 120 y 116).
MAX_DESCRIPCION = 105
MIN_DESCRIPCION = 30

_COLOR = re.compile(r"^#[0-9a-f]{6}$")


class Ficha(BaseModel):
    """Lo que se cuenta de un sitio. Una clave desconocida es un error."""

    model_config = ConfigDict(extra="forbid")

    nombre: str
    descripcion: str
    tipo: str
    disciplinas: list[str] = Field(default_factory=list)
    # Dónde está la organización, en español: «Irlanda», «Europa», «Internacional».
    pais: str = ""

    # Lo siguiente es opcional y sirve para corregir lo que la máquina no acierta.
    # El enlace al que lleva la tarjeta, si no es el que sale del registro.
    url: str = ""
    # De dónde traer el logo, si no es el que elige `identidad`.
    logo_url: str = ""
    # Un logo ya puesto a mano en client/public/logos/fuentes/ (sin tocar).
    logo_archivo: str = ""
    # El logo que trae la máquina no es el del sitio (es el de un patrocinador,
    # un icono genérico, un logo de dos tonos que se rompe sobre blanco): la
    # tarjeta usa la inicial. Mejor un monograma honesto que un logo equivocado.
    sin_logo: bool = False
    # Color de la tarjeta, `#rrggbb`, si el que sale del logo no es el de la marca.
    color: str = ""
    # Fondo del logo puesto a mano: `oscuro` para un logo blanco.
    plato: str = ""
    # Código de idioma, si el que detecta la máquina está mal.
    idioma: str = ""
    # ¿Hay versión en español? Solo se escribe para corregir la detección.
    en_espanol: bool | None = None

    @field_validator("nombre", "descripcion")
    @classmethod
    def _sin_espacios_raros(cls, v: str) -> str:
        v = " ".join(v.split())
        if not v:
            raise ValueError("no puede estar vacío")
        return v

    @field_validator("descripcion")
    @classmethod
    def _largo(cls, v: str) -> str:
        if not MIN_DESCRIPCION <= len(v) <= MAX_DESCRIPCION:
            raise ValueError(
                f"debe tener entre {MIN_DESCRIPCION} y {MAX_DESCRIPCION} caracteres "
                f"(tiene {len(v)}): {v!r}"
            )
        return v

    @field_validator("tipo")
    @classmethod
    def _tipo(cls, v: str) -> str:
        if v not in {t for t, _ in TIPOS}:
            raise ValueError(f"tipo desconocido {v!r}; vale uno de {[t for t, _ in TIPOS]}")
        return v

    @field_validator("disciplinas")
    @classmethod
    def _disciplinas(cls, v: list[str]) -> list[str]:
        validas = {d for d, _ in DISCIPLINAS}
        for d in v:
            if d not in validas:
                raise ValueError(f"disciplina desconocida {d!r}; vale una de {sorted(validas)}")
        if len(set(v)) != len(v):
            raise ValueError("disciplinas repetidas")
        return v

    @field_validator("color")
    @classmethod
    def _color(cls, v: str) -> str:
        v = v.strip().lower()
        if v and not _COLOR.match(v):
            raise ValueError(f"color debe ser #rrggbb, no {v!r}")
        return v

    @field_validator("idioma")
    @classmethod
    def _idioma(cls, v: str) -> str:
        if v and v not in IDIOMAS:
            raise ValueError(f"idioma desconocido {v!r}; vale uno de {sorted(IDIOMAS)}")
        return v

    @field_validator("plato")
    @classmethod
    def _plato(cls, v: str) -> str:
        if v not in ("", "claro", "oscuro"):
            raise ValueError(f"plato debe ser claro u oscuro, no {v!r}")
        return v


# ── Quién es quién ──────────────────────────────────────────────────────────
def slug_de(host: str) -> str:
    """Nombre estable para un dominio: `ace.iafor.org` -> `ace-iafor-org`.

    Es el id de la tarjeta y el nombre del archivo del logo.
    """
    return re.sub(r"[^a-z0-9]+", "-", host.lower()).strip("-")


def sitios_por_dominio() -> dict[str, registro.Fuente]:
    """Un representante por dominio: el de nivel A si lo hay, que es el curado.

    El catálogo tiene 210 fuentes sobre 203 sitios: `aerowaves` (A) y
    `aerowaves-org` (B), o las dos secciones de ArteInformado, son el mismo
    sitio. El banco enseña sitios, así que cuenta cada uno una vez.
    """
    por_host: dict[str, registro.Fuente] = {}
    for f in registro.cargar_todas():  # nivel A primero
        por_host.setdefault(f.dominio, f)
    return por_host


def es_pagina_ajena(f: registro.Fuente) -> bool:
    """¿Lo que se vigila es una página de otro, y no un sitio con cara propia?

    Un formulario de Typeform o un perfil de Instagram darían, como logo, el de
    Typeform o el de Instagram, y quien pulsara la tarjeta creería que ese es el
    sitio que se le describió.
    """
    url = f.url or f.dominio
    return enlaces.es_no_vigilable(url) or any(
        enlaces.dominio_de(url).endswith(d) for d in PAGINAS_AJENAS
    )


def _leer_banco() -> dict:
    ruta = config.RUTA_BANCO
    if not ruta.exists():
        return {}
    return yaml.safe_load(ruta.read_text(encoding="utf-8")) or {}


def cargar_excluidos() -> dict[str, str]:
    """Sitios que NO entran al banco aunque abran, con el porqué.

    Sin esta lista, «no tiene ficha» significaba dos cosas distintas —«falta
    escribirla» y «se decidió que no entra»— y el comando las mezclaba. Un
    sitio con el hosting suspendido, o que ya no es lo que el maestro creyó, se
    anota aquí y deja de contar como pendiente.
    """
    return {d: " ".join(str(m).split()) for d, m in (_leer_banco().get("excluidos") or {}).items()}


def cargar_banco() -> dict[str, Ficha]:
    """Las fichas escritas a mano, por dominio. Vacío si el archivo no existe."""
    sitios = _leer_banco().get("sitios") or {}
    # Se valida ficha a ficha para decir CUÁL está mal: un error de pydantic
    # sobre el archivo entero no dice qué sitio hay que corregir.
    fichas: dict[str, Ficha] = {}
    errores: list[str] = []
    for dominio, crudo in sitios.items():
        try:
            fichas[dominio] = Ficha.model_validate(crudo)
        except ValidationError as e:
            motivo = "; ".join(
                f"{'.'.join(str(p) for p in d['loc'])}: {d['msg'].removeprefix('Value error, ')}"
                for d in e.errors()
            )
            errores.append(f"  {dominio}: {motivo}")
    if errores:
        raise ValueError("banco.yaml tiene fichas inválidas:\n" + "\n".join(errores))
    return fichas


def cargar_identidad() -> dict[str, dict]:
    """Lo que trajo la máquina de cada sitio, por dominio. Vacío si no se ha corrido."""
    ruta = config.RUTA_IDENTIDAD
    if not ruta.exists():
        return {}
    return json.loads(ruta.read_text(encoding="utf-8"))
