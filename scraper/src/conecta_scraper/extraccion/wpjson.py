"""WordPress REST y APIs JSON.

Tres formas que cubren casi todo lo encontrado en la validación de fuentes:

- `wp/v2/posts` y `wp/v2/pages`: el estándar de WordPress. Dos de los dominios
  sondeados tienen el contenido en `pages`, no en `posts`, así que hay que
  probar los dos antes de dar una fuente por muda.
- `tribe/events/v1/events`: el plugin The Events Calendar, muy extendido en
  sitios culturales, y el que entrega las fechas más limpias de todas.
- Listas JSON genéricas: se buscan las claves habituales de título, enlace y
  fecha antes de rendirse.
"""

from __future__ import annotations

import json

from ..modelo import Candidato, Contexto
from ..normalizar import fechas
from ..normalizar.texto import colapsar
from .comun import completar

_CLAVES_TITULO = ("title", "titulo", "name", "nombre", "post_title", "label")
# Último recurso para APIs que no tienen campo de título: la BDNS del Estado
# español pone el nombre de la convocatoria en `descripcion`.
_CLAVES_TITULO_ALT = ("descripcion", "description", "objeto")
_CLAVES_ENLACE = ("link", "url", "permalink", "enlace", "website")
_CLAVES_FECHA_LIMITE = (
    "deadline", "fecha_limite", "application_deadline", "closing_date",
    "end_date", "fecha_fin", "fechaFinSolicitud", "fecha_cierre",
)
_CLAVES_INICIO = (
    "start_date", "fecha_inicio", "date", "fechaRecepcion", "modified",
    "published",
)
_CLAVES_DESC = ("excerpt", "description", "descripcion", "content", "summary")


def _plano(valor) -> str:
    """WordPress devuelve {'rendered': '<p>…</p>'}; otras APIs, texto pelado."""
    if isinstance(valor, dict):
        valor = valor.get("rendered") or valor.get("value") or ""
    if not isinstance(valor, str):
        return ""
    if "<" in valor:
        from bs4 import BeautifulSoup

        return colapsar(BeautifulSoup(valor, "lxml").get_text(" ", strip=True))
    return colapsar(valor)


def _primera(item: dict, claves: tuple[str, ...]) -> str:
    for k in claves:
        if k in item:
            texto = _plano(item[k])
            if texto:
                return texto
    return ""


def items(texto: str) -> list[dict]:
    """Normaliza las tres formas a una lista de diccionarios."""
    try:
        datos = json.loads(texto)
    except (json.JSONDecodeError, TypeError):
        return []

    if isinstance(datos, list):
        return [d for d in datos if isinstance(d, dict)]
    if isinstance(datos, dict):
        # `content` es la BDNS, `programs` Campus France, `events` The Events
        # Calendar: cada API envuelve su lista con el nombre que le parece.
        for clave in (
            "events", "content", "programs", "data", "results", "items",
            "posts", "convocatorias", "becas",
        ):
            valor = datos.get(clave)
            if isinstance(valor, list):
                return [d for d in valor if isinstance(d, dict)]
    return []


def tiene_items(texto: str) -> bool:
    """Una lista vacía responde 200 y parece una fuente válida. No lo es."""
    return bool(items(texto))


def extraer(texto: str, fuente, ctx: Contexto) -> list[Candidato]:
    salida: list[Candidato] = []

    for item in items(texto):
        nombre = _primera(item, _CLAVES_TITULO) or _primera(item, _CLAVES_TITULO_ALT)
        if not nombre:
            continue

        descripcion = _primera(item, _CLAVES_DESC)
        enlace = _primera(item, _CLAVES_ENLACE)

        lugar = item.get("venue") or item.get("location") or {}
        pais = ""
        ciudad = ""
        if isinstance(lugar, dict):
            pais = colapsar(lugar.get("country") or lugar.get("pais") or "")
            ciudad = colapsar(lugar.get("city") or lugar.get("ciudad") or "")

        candidato = Candidato(
            fuente=fuente.id,
            nivel=fuente.nivel,
            url_origen=fuente.objetivo,
            hoja_destino=fuente.hoja,
            nombre=nombre,
            descripcion=descripcion,
            url_web=enlace or fuente.objetivo,
            url_inscripcion=enlace,
            idioma=fuente.idioma,
            pais=pais,
            ciudad=ciudad,
            via="wpjson" if "wp-json/wp/v2" in fuente.objetivo else "api",
            # Hay un campo de fecha límite de verdad, no una deducción.
            fecha_explicita=bool(_primera(item, _CLAVES_FECHA_LIMITE)),
            fecha_limite=fechas.una(_primera(item, _CLAVES_FECHA_LIMITE)),
            fecha_inicio=fechas.una(_primera(item, _CLAVES_INICIO)),
        )
        salida.append(completar(candidato, ctx, [nombre, descripcion]))

    return salida
