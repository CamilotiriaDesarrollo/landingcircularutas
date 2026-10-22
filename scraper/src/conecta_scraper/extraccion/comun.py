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


import re

# Segmentos donde una fuente dice que esa fecha ES la fecha límite. Solo de
# ahí se puede afirmar que lo es; en la prosa suelta puede ser la fecha de
# publicación o la del evento.
_RE_FECHA_ETIQUETADA = re.compile(
    r"(?:deadline|fecha\s+l[ií]mite|cierre\s+de\s+(?:inscripciones|"
    r"convocatoria)|closes?\s+on|hasta\s+el|applications?\s+due|"
    r"submission\s+deadline)\s*:?\s*([^\n|·;]{4,60})",
    re.IGNORECASE,
)


def fecha_de_texto(textos: list[str], ctx: Contexto) -> date | None:
    """Primera fecha futura entre varios textos. ISO primero, prosa después."""
    return fechas.primera_futura([t for t in textos if t], ctx.hoy)


def _fecha_etiquetada(texto: str, ctx: Contexto) -> date | None:
    """Fecha tomada solo de un segmento que la declara como fecha límite."""
    for encontrado in _RE_FECHA_ETIQUETADA.finditer(texto or ""):
        hallada = fechas.una(encontrado.group(1))
        if fechas.futura(hallada, ctx.hoy):
            return hallada
    return None


def completar(
    c: Candidato, ctx: Contexto, textos: list[str], *, buscar_palabra: bool = True
) -> Candidato:
    """Rellena lo derivable y deja en blanco lo que no se puede afirmar.

    `buscar_palabra=False` respeta una `palabra_disparo` vacía en vez de
    calcularla sobre `textos`. Hace falta porque «vacía» significa a la vez
    «calcúlala» y «ya la busqué y no hay»: un extractor que ya hizo su propia
    búsqueda, más estricta, no podía decir lo segundo, y `completar` la
    rehacía sobre el texto completo, donde casi cualquier página trae «apply»
    o «deadline» en algún rincón.
    """
    bruto = " ".join(t for t in textos if t)

    if buscar_palabra and not c.palabra_disparo:
        c.palabra_disparo = vocabulario.palabra_convocatoria(c.nombre, bruto)

    if not c.pais:
        # Solo de donde la fuente DECLARA el lugar, o del título. Buscarlo en
        # todo el cuerpo saca países citados de pasada: un artículo del
        # Festival de Huelva salía como Estados Unidos porque el texto
        # mencionaba ese país, y el pin aterrizaba en el continente errado.
        c.pais = vocabulario.pais_etiquetado(bruto, ctx.paises) or (
            vocabulario.pais_por_catalogo(c.nombre, ctx.paises)
        )
    c.ambito = vocabulario.ambito(c.pais) if c.pais else c.ambito

    if not c.tipo:
        c.tipo = vocabulario.tipo_por_palabras(c.nombre, bruto)

    if c.region:
        c.region = vocabulario.region(c.region, ctx.regiones) or c.region
    elif c.ambito == "remoto":
        c.region = "Online"
    elif c.ambito in ("multipais", "rotativo"):
        c.region = "Internacional"
    elif c.pais:
        # El catálogo de regiones existe y el país ya está resuelto: dejar la
        # región vacía obligaba al revisor a completarla a mano en cada fila,
        # y el publicador la insertaba vacía sin avisar.
        c.region = vocabulario.region_por_pais(c.pais)
    if c.modalidad:
        c.modalidad = vocabulario.modalidad(c.modalidad, ctx.modalidades) or c.modalidad

    if not c.fecha_limite:
        etiquetada = _fecha_etiquetada(bruto, ctx)
        if etiquetada:
            c.fecha_limite, c.fecha_explicita = etiquetada, True
        else:
            c.fecha_limite = fecha_de_texto(textos, ctx)

    if c.fecha_limite == ctx.hoy and not c.fecha_explicita:
        # Una «fecha límite» que cae justo hoy y que se dedujo de la prosa
        # suele ser la fecha de publicación de la entrada.
        c.nota = (c.nota + " · fecha límite deducida = día de la corrida, "
                  "verificar").strip(" ·")

    c.nombre = colapsar(c.nombre)[:300]
    c.descripcion = colapsar(c.descripcion)[:1200]
    return c


def absoluta(base: str, href: str) -> str:
    from urllib.parse import urljoin

    if not href:
        return ""
    return urljoin(base, href.strip())
