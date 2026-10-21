"""Sondeo de un dominio: ¿por dónde se le puede vigilar?

Prueba, en orden de preferencia (feed > API > sitemap > html), y se queda con
el primero que responda. El orden importa: un feed trae entradas ya
estructuradas y con fecha; raspar HTML es el último recurso.
"""

from __future__ import annotations

import json

from .red import Cliente
from .registro import Fuente, TipoAcceso

RUTAS_FEED = ("/feed", "/rss", "/feed.xml", "/rss.xml", "/atom.xml", "/blog/feed")
RUTA_WP = "/wp-json/wp/v2/posts?per_page=1"
RUTA_SITEMAP = "/sitemap.xml"


def _parece_feed(texto: str) -> bool:
    cabeza = texto[:2000].lower()
    return "<rss" in cabeza or "<feed" in cabeza or "<rdf:rdf" in cabeza


def _parece_sitemap(texto: str) -> bool:
    cabeza = texto[:2000].lower()
    return "<urlset" in cabeza or "<sitemapindex" in cabeza


def sondear(cliente: Cliente, dominio: str) -> tuple[TipoAcceso, str, str, str]:
    """Devuelve (acceso, url_feed, url_api, motivo)."""
    base = f"https://{dominio}"

    # 0. ¿El sitio responde siquiera? Y de paso, ¿robots lo permite?
    raiz = cliente.obtener(base)
    if not raiz.ok and raiz.motivo == "bloqueada_por_robots":
        return "no_vigilable", "", "", "bloqueada_por_robots"
    if not raiz.ok and raiz.estado == 0:
        return "desconocido", "", "", raiz.motivo

    # 1. Feed declarado en el HTML (lo más fiable: lo dice el propio sitio).
    if raiz.ok:
        declarado = _feed_declarado(raiz.texto, base)
        if declarado:
            r = cliente.obtener(declarado)
            if r.ok and _parece_feed(r.texto):
                return "feed", declarado, "", ""

    # 2. Rutas de feed habituales.
    for ruta in RUTAS_FEED:
        r = cliente.obtener(base + ruta)
        if r.ok and _parece_feed(r.texto):
            return "feed", base + ruta, "", ""

    # 3. WordPress REST.
    r = cliente.obtener(base + RUTA_WP)
    if r.ok:
        try:
            datos = json.loads(r.texto)
            if isinstance(datos, list):
                return "wpjson", "", base + "/wp-json/wp/v2/posts", ""
        except json.JSONDecodeError:
            pass

    # 4. Sitemap con lastmod.
    r = cliente.obtener(base + RUTA_SITEMAP)
    if r.ok and _parece_sitemap(r.texto):
        return "sitemap", "", base + RUTA_SITEMAP, ""

    # 5. Queda raspar el HTML, si al menos la raíz respondió.
    if raiz.ok:
        return "html", "", "", ""

    return "desconocido", "", "", raiz.motivo or "sin respuesta"


def _feed_declarado(html: str, base: str) -> str:
    """<link rel="alternate" type="application/rss+xml" href="…"> del <head>."""
    from bs4 import BeautifulSoup

    try:
        sopa = BeautifulSoup(html, "lxml")
    except Exception:  # noqa: BLE001
        return ""
    for link in sopa.find_all("link", rel=lambda v: v and "alternate" in v):
        tipo = (link.get("type") or "").lower()
        if "rss" in tipo or "atom" in tipo:
            href = link.get("href") or ""
            if href.startswith("//"):
                return "https:" + href
            if href.startswith("/"):
                return base + href
            if href.startswith("http"):
                return href
    return ""


def actualizar_fuente(cliente: Cliente, fuente: Fuente) -> Fuente:
    acceso, url_feed, url_api, motivo = sondear(cliente, fuente.dominio)
    fuente.acceso = acceso
    fuente.url_feed = url_feed
    fuente.url_api = url_api
    if motivo:
        fuente.motivo = motivo
    return fuente
