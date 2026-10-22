"""Derivaciones compartidas por todos los extractores.

El principio: cada fuente declara lo mínimo (dónde está el item y su título),
y de ahí en adelante los campos se **derivan** del texto con reglas
deterministas. Cada selector que una fuente no tiene que declarar es un
selector que no se rompe cuando el sitio cambia de plantilla.
"""

from __future__ import annotations

from datetime import date

from ..modelo import Candidato, Contexto
from ..normalizar import fechas, vocabulario
from ..normalizar.texto import colapsar


def fecha_de_texto(textos: list[str], ctx: Contexto) -> date | None:
    """Primera fecha futura entre varios textos. ISO primero, prosa después."""
    return fechas.primera_futura([t for t in textos if t], ctx.hoy)


def completar(c: Candidato, ctx: Contexto, textos: list[str]) -> Candidato:
    """Rellena lo derivable y deja en blanco lo que no se puede afirmar."""
    bruto = " ".join(t for t in textos if t)

    if not c.palabra_disparo:
        c.palabra_disparo = vocabulario.palabra_convocatoria(c.nombre, bruto)

    if not c.pais:
        c.pais = vocabulario.pais_por_catalogo(f"{c.nombre} {bruto}", ctx.paises)
    c.ambito = vocabulario.ambito(c.pais) if c.pais else c.ambito

    if not c.tipo:
        c.tipo = vocabulario.tipo_por_palabras(c.nombre, bruto)

    if c.region:
        c.region = vocabulario.region(c.region, ctx.regiones) or c.region
    if c.modalidad:
        c.modalidad = vocabulario.modalidad(c.modalidad, ctx.modalidades) or c.modalidad

    if not c.fecha_limite:
        c.fecha_limite = fecha_de_texto(textos, ctx)

    c.nombre = colapsar(c.nombre)[:300]
    c.descripcion = colapsar(c.descripcion)[:1200]
    return c


def absoluta(base: str, href: str) -> str:
    from urllib.parse import urljoin

    if not href:
        return ""
    return urljoin(base, href.strip())
