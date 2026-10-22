"""HTML con selectores declarados en YAML.

Obligatorios por fuente: `item` (el contenedor de cada convocatoria) y
`titulo` (que además suele traer el enlace). `fecha`, `pais` y `descripcion`
son opcionales y solo valen la pena cuando el sitio los expone en un elemento
propio; si no, se derivan del texto del item.
"""

from __future__ import annotations

from datetime import date

from bs4 import BeautifulSoup

from ..modelo import Candidato, Contexto
from ..normalizar import fechas
from ..normalizar.texto import colapsar
from .comun import absoluta, completar


def _texto(elemento) -> str:
    if elemento is None:
        return ""
    return colapsar(elemento.get_text(" ", strip=True))


def _primero(contenedor, selector: str):
    return contenedor.select_one(selector) if selector else None


def _fecha_del_item(item, ctx: Contexto) -> date | None:
    """`<time datetime>` primero: es el único dato de fecha inequívoco del HTML."""
    for etiqueta in item.select("time[datetime]"):
        valor = fechas.iso(etiqueta.get("datetime") or "")
        if fechas.futura(valor, ctx.hoy):
            return valor
    return None


def extraer(html: str, fuente, ctx: Contexto) -> list[Candidato]:
    sel = dict(fuente.selectores or {})
    sel_item = sel.get("item")
    if not sel_item:
        return []

    sopa = BeautifulSoup(html, "lxml")
    salida: list[Candidato] = []

    for item in sopa.select(sel_item):
        nodo_titulo = _primero(item, sel.get("titulo", "")) or item
        nombre = _texto(nodo_titulo)
        if not nombre:
            continue

        nodo_enlace = _primero(item, sel.get("enlace", "")) or (
            nodo_titulo if nodo_titulo.name == "a" else nodo_titulo.find("a")
        )
        href = absoluta(fuente.url_listado, (nodo_enlace or {}).get("href", "") if nodo_enlace else "")

        texto_item = _texto(item)
        descripcion = _texto(_primero(item, sel.get("descripcion", "")))

        candidato = Candidato(
            fuente=fuente.id,
            nivel=fuente.nivel,
            url_origen=fuente.url_listado,
            # `fuente.hoja`, no `fuente.hoja_destino`: las fuentes del Nivel B
            # se generan con `hoja_destino` vacío y la hoja sale de `hojas`.
            # Con el campo crudo, 58 dominios que solo alimentan
            # `CirculaciónInt.` terminaban en la hoja de Movilidad y nunca
            # llegaban al mapa.
            hoja_destino=fuente.hoja,
            nombre=nombre,
            descripcion=descripcion or texto_item[:600],
            url_web=href or fuente.url_listado,
            url_inscripcion=href,
            idioma=fuente.idioma,
            via="html",
            # `<time datetime>` o un selector de fecha declarado por la
            # fuente: en ambos casos la fecha es un dato, no una deducción.
            fecha_explicita=bool(
                _fecha_del_item(item, ctx)
                or (sel.get("fecha") and _primero(item, sel["fecha"]))
            ),
            fecha_limite=_fecha_del_item(item, ctx)
            or fechas.una(_texto(_primero(item, sel.get("fecha", "")))),
            pais=_texto(_primero(item, sel.get("pais", ""))),
            tipo=_texto(_primero(item, sel.get("tipo", ""))),
        )
        salida.append(completar(candidato, ctx, [texto_item, descripcion]))

    return salida
