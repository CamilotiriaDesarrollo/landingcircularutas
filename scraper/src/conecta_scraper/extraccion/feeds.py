"""RSS y Atom.

La vía preferida: las entradas ya vienen separadas, con título, enlace y
fecha de publicación. Lo único que hay que tener cuidado de no hacer es
aceptar un feed sin entradas: responde 200, parece válido y calla para
siempre (es el bug que tenía el sondeo).
"""

from __future__ import annotations

from ..modelo import Candidato, Contexto
from ..normalizar.texto import colapsar
from .comun import completar


def entradas(texto: str) -> list:
    import feedparser

    return list(getattr(feedparser.parse(texto), "entries", []) or [])


def tiene_entradas(texto: str) -> bool:
    """Un feed válido pero vacío no es una fuente: es una fuente muda."""
    return bool(entradas(texto))


def _sin_html(fragmento: str) -> str:
    if not fragmento:
        return ""
    from bs4 import BeautifulSoup

    return colapsar(BeautifulSoup(fragmento, "lxml").get_text(" ", strip=True))


def extraer(texto: str, fuente, ctx: Contexto) -> list[Candidato]:
    salida: list[Candidato] = []

    for entrada in entradas(texto):
        nombre = colapsar(entrada.get("title", ""))
        if not nombre:
            continue

        resumen = _sin_html(
            entrada.get("summary", "") or entrada.get("description", "")
        )
        contenidos = entrada.get("content") or []
        cuerpo = _sin_html(contenidos[0].get("value", "")) if contenidos else ""
        enlace = colapsar(entrada.get("link", ""))

        candidato = Candidato(
            fuente=fuente.id,
            nivel=fuente.nivel,
            url_origen=fuente.objetivo,
            hoja_destino=fuente.hoja,
            nombre=nombre,
            descripcion=resumen or cuerpo,
            url_web=enlace or fuente.objetivo,
            url_inscripcion=enlace,
            idioma=fuente.idioma,
            via="feed",
        )
        salida.append(completar(candidato, ctx, [nombre, resumen, cuerpo]))

    return salida
