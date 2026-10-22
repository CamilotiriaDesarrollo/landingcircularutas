"""JSON-LD de schema.org incrustado en la página.

Cubre el 43 % de los dominios sondeados. Da fechas y lugar fiables cuando el
tipo es `Event`; en cambio casi nunca trae la fecha LÍMITE de inscripción, que
es la que de verdad importa aquí, así que lo que falte se deriva del texto.
"""

from __future__ import annotations

import json

from ..modelo import Candidato, Contexto
from ..normalizar import fechas
from ..normalizar.texto import colapsar
from .comun import completar

TIPOS = {
    "event",
    "festival",
    "exhibitionevent",
    "educationaloccupationalprogram",
    "courseinstance",
    "course",
    "grant",
    "monetarygrant",
}


def _nodos(bruto: object):
    """Aplana @graph, listas y anidamientos para recorrer todos los nodos."""
    if isinstance(bruto, list):
        for elemento in bruto:
            yield from _nodos(elemento)
    elif isinstance(bruto, dict):
        yield bruto
        for clave in ("@graph", "subEvent", "event", "itemListElement", "item"):
            if clave in bruto:
                yield from _nodos(bruto[clave])


def _es_convocatoria(nodo: dict) -> bool:
    tipo = nodo.get("@type") or ""
    tipos = tipo if isinstance(tipo, list) else [tipo]
    return any(str(t).lower() in TIPOS for t in tipos)


def _lugar(nodo: dict) -> tuple[str, str]:
    lugar = nodo.get("location") or {}
    if isinstance(lugar, list):
        lugar = lugar[0] if lugar else {}
    if not isinstance(lugar, dict):
        return "", ""
    direccion = lugar.get("address") or {}
    if isinstance(direccion, str):
        return "", colapsar(direccion)
    if not isinstance(direccion, dict):
        return "", ""
    return (
        colapsar(direccion.get("addressCountry") or ""),
        colapsar(direccion.get("addressLocality") or ""),
    )


def bloques(html: str) -> list[dict]:
    from bs4 import BeautifulSoup

    sopa = BeautifulSoup(html, "lxml")
    salida: list[dict] = []
    for etiqueta in sopa.find_all("script", type="application/ld+json"):
        crudo = etiqueta.string or etiqueta.get_text() or ""
        try:
            salida.append(json.loads(crudo))
        except (json.JSONDecodeError, TypeError):
            continue  # un bloque malformado no invalida los demás
    return salida


def extraer(html: str, fuente, ctx: Contexto) -> list[Candidato]:
    salida: list[Candidato] = []

    for bloque in bloques(html):
        for nodo in _nodos(bloque):
            if not _es_convocatoria(nodo):
                continue
            nombre = colapsar(nodo.get("name") or "")
            if not nombre:
                continue

            pais, ciudad = _lugar(nodo)
            descripcion = colapsar(nodo.get("description") or "")
            enlace = colapsar(nodo.get("url") or "")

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
                via="jsonld",
                fecha_inicio=fechas.iso(nodo.get("startDate") or ""),
                fecha_fin=fechas.iso(nodo.get("endDate") or ""),
            )
            salida.append(completar(candidato, ctx, [nombre, descripcion]))

    return salida
