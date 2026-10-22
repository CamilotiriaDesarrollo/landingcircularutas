"""Sondeo de un dominio: ¿por dónde se le puede vigilar?

Prueba en orden de preferencia (feed > API > sitemap > html) y se queda con el
primero que **entregue algo**. Esa última palabra es la corrección importante:
antes bastaba con que el documento empezara por `<rss` o que el JSON fuera una
lista, y así quedaban clasificados como fuente válida feeds con cero entradas
y endpoints que devuelven `[]`. Una fuente muda es peor que una caída, porque
calla para siempre sin que nadie se entere.

Para las vías que no son un flujo de novedades en sí mismas (sitemap y html),
además se busca la **página de listado** del sitio: ver `listado.py`.
"""

from __future__ import annotations

from dataclasses import dataclass

from . import config
from .extraccion import feeds, wpjson
from .red import Cliente
from .registro import Fuente, TipoAcceso

RUTAS_FEED = (
    "/feed", "/feed/", "/rss", "/rss.xml", "/feed.xml", "/atom.xml",
    "/?feed=rss2", "/blog/feed", "/noticias/feed",
)
RUTAS_WP = (
    "/wp-json/wp/v2/posts?per_page=5",
    "/wp-json/wp/v2/pages?per_page=5",
    # The Events Calendar: muy extendido en sitios culturales y con las fechas
    # más limpias de todas las vías.
    "/wp-json/tribe/events/v1/events?per_page=5",
)
RUTAS_SITEMAP = ("/sitemap.xml", "/sitemap_index.xml", "/wp-sitemap.xml")


@dataclass
class Hallazgo:
    acceso: TipoAcceso = "desconocido"
    url_feed: str = ""
    url_api: str = ""
    url_sitemap: str = ""
    url_listado: str = ""
    motivo: str = ""


def _parece_sitemap(texto: str) -> bool:
    cabeza = texto[:2000].lower()
    return "<urlset" in cabeza or "<sitemapindex" in cabeza


def _feed_declarado(html: str, base: str) -> str:
    """<link rel="alternate" type="application/rss+xml"> del <head>."""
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


def sondear(cliente: Cliente, dominio: str, url_registrada: str = "") -> Hallazgo:
    base = f"https://{dominio}"
    hoy = config.hoy()
    hallazgo = Hallazgo()

    # 0. ¿Responde? ¿Y robots lo permite?
    raiz = cliente.obtener(base)
    if not raiz.ok and raiz.motivo == "bloqueada_por_robots":
        return Hallazgo(acceso="no_vigilable", motivo="bloqueada_por_robots")
    if not raiz.ok and raiz.estado == 0:
        return Hallazgo(acceso="desconocido", motivo=raiz.motivo)

    vacios: list[str] = []

    # 1. Feed declarado por el propio sitio: lo más fiable.
    rutas_feed = list(RUTAS_FEED)
    if raiz.ok:
        declarado = _feed_declarado(raiz.texto, base)
        if declarado:
            rutas_feed.insert(0, declarado)

    for ruta in rutas_feed:
        url = ruta if ruta.startswith("http") else base + ruta
        respuesta = cliente.obtener(url)
        if not respuesta.ok:
            continue
        if feeds.tiene_entradas(respuesta.texto):
            return Hallazgo(acceso="feed", url_feed=url, url_listado=url)
        if respuesta.texto[:200].lstrip().startswith(("<?xml", "<rss", "<feed")):
            vacios.append(f"feed sin entradas: {url}")

    # 2. WordPress REST y The Events Calendar.
    for ruta in RUTAS_WP:
        url = base + ruta
        respuesta = cliente.obtener(url)
        if not respuesta.ok:
            continue
        if wpjson.tiene_items(respuesta.texto):
            acceso = "api" if "tribe/" in ruta else "wpjson"
            return Hallazgo(acceso=acceso, url_api=url, url_listado=url)
        if respuesta.texto[:50].lstrip().startswith(("[", "{")):
            vacios.append(f"endpoint vacío: {url}")

    # 3. Sitemap: sirve para saber QUÉ cambió, no para extraer.
    for ruta in RUTAS_SITEMAP:
        respuesta = cliente.obtener(base + ruta)
        if respuesta.ok and _parece_sitemap(respuesta.texto):
            hallazgo.url_sitemap = base + ruta
            hallazgo.acceso = "sitemap"
            break

    # 4. La página de listado: sin ella, el Nivel B no puede encontrar la
    #    edición siguiente de nada.
    from .listado import descubrir

    url_listado, motivo = descubrir(cliente, url_registrada or base, hoy)
    if url_listado:
        hallazgo.url_listado = url_listado
        hallazgo.acceso = "html" if hallazgo.acceso != "sitemap" else "html"
        hallazgo.motivo = f"listado encontrado ({motivo})"
        return hallazgo

    if hallazgo.acceso == "sitemap":
        hallazgo.motivo = f"sin página de listado ({motivo}); solo sitemap"
        return hallazgo

    return Hallazgo(
        acceso="no_vigilable",
        motivo="; ".join(vacios[:2]) or f"sin página de listado ({motivo})",
    )


def actualizar_fuente(cliente: Cliente, fuente: Fuente) -> Fuente:
    hallazgo = sondear(cliente, fuente.dominio, fuente.url)
    fuente.acceso = hallazgo.acceso
    fuente.url_feed = hallazgo.url_feed
    fuente.url_api = hallazgo.url_api
    fuente.url_sitemap = hallazgo.url_sitemap
    fuente.url_listado = hallazgo.url_listado
    if hallazgo.motivo:
        fuente.motivo = hallazgo.motivo
    return fuente
