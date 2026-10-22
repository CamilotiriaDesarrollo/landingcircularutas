"""Sitemap como fuente: las URLs que delatan una convocatoria, una a una.

Las 32 fuentes con `acceso: sitemap` producían cero items. Había dos causas y
las dos eran del código, no de los sitios:

- `Fuente.objetivo` no usaba `url_sitemap`, así que se descargaba la PORTADA
  de cada sitio y se le pasaba un extractor HTML sin selectores.
- No existía extractor de sitemap.

Medido sobre esos 32 sitios: 30 abren, 25 traen URLs cuya ruta nombra una
convocatoria (`/open-call-2027/`), 858 en total, y 22 declaran `lastmod`, que
es lo que permite quedarse solo con lo reciente.

Un sitemap solo da URLs: ni título, ni fecha límite. Por eso cada URL elegida
se descarga y pasa por la misma derivación de siempre (`comun.completar`).
Esto es lo caro, y de ahí las tres limitaciones deliberadas:

- Tope de páginas por fuente y por corrida. Un sitio con 7.000 URLs no puede
  convertir una corrida en un barrido; el tope lo reparte en varias.
- Lo ya descargado no se vuelve a pedir (`urls_vistas` en el estado), salvo
  que su `lastmod` cambie. Así el trabajo converge: cada corrida avanza sobre
  lo que falta, y una página que ya se miró no cuesta nada la semana siguiente.
- Solo lo reciente: con `lastmod`, los últimos meses; sin él, las URLs cuyo
  año sea el actual o posterior, y al final las demás.

El sitemap se lee con expresiones regulares y no con un parser XML, a
propósito: es contenido de terceros y un parser con entidades externas abre la
puerta a XXE. Aquí no hay nada que expandir.
"""

from __future__ import annotations

import hashlib
import re
from dataclasses import dataclass, field
from datetime import date, timedelta
from urllib.parse import urlparse

from ..modelo import Candidato, Contexto
from ..normalizar import fechas, vocabulario
from ..normalizar.texto import colapsar
from .comun import completar

# Páginas que se descargan por fuente y por corrida.
MAX_PAGINAS = 25

# Sitemaps hijos que se abren de un índice. Un sitio grande reparte sus URLs en
# decenas; abrirlos todos sería recorrerlo entero.
MAX_HIJOS = 4

# Un `lastmod` más viejo que esto no se mira: la página no ha cambiado en
# meses, y una convocatoria viva suele haberse tocado hace poco.
MESES_RECIENTE = 9

# Texto que se conserva de cada página. Más no aporta fechas y sí ruido.
MAX_CHARS_TEXTO = 6000

# Lo que se guarda de lo ya visto, por fuente. Por encima se descartan las más
# antiguas: el estado es desechable y se reescribe en cada corrida.
MAX_VISTAS = 3000

# Rutas que delatan una convocatoria. Más amplio que el vocabulario de
# títulos, porque un slug no lleva verbos, solo sustantivos. Es solo la
# primera criba: lo que decide es la página descargada.
_RE_RUTA = re.compile(
    r"(convocatori|open-?call|call-for|callfor|/becas?\b|/beca-|editais?|"
    r"oportunidad|opportunit|grant|bandi|ausschreibung|appel|scholarship|"
    r"residenc|stipend|concurso|chamada|subvenci|apply|application|inscri|"
    r"candidatur|submission|fellowship|premio|award|prize|deadline|participa|"
    r"call-?\d|/calls?/)",
    re.I,
)

# De un índice de sitemaps, los hijos que huelen a contenido antes que los
# de imágenes, categorías o autores.
_RE_HIJO_UTIL = re.compile(
    r"(post|page|event|news|call|grant|beca|convoc|oportun|opportun|program)", re.I
)

_RE_URL = re.compile(r"<url\b[^>]*>(.*?)</url>", re.I | re.S)
_RE_SITEMAP = re.compile(r"<sitemap\b[^>]*>(.*?)</sitemap>", re.I | re.S)
_RE_LOC = re.compile(r"<loc>\s*(?:<!\[CDATA\[)?\s*([^<\]\s]+)", re.I)
_RE_LASTMOD = re.compile(r"<lastmod>\s*([^<\s]+)\s*</lastmod>", re.I)
_RE_ANIO = re.compile(r"(?<!\d)(20\d{2})(?!\d)")


@dataclass
class ResultadoSitemap:
    candidatos: list[Candidato] = field(default_factory=list)
    # Claves de lo descargado, para no pedirlo otra vez. Se funden con las
    # anteriores en el estado.
    vistas_nuevas: set[str] = field(default_factory=set)
    urls_total: int = 0
    urls_candidatas: int = 0
    descargadas: int = 0
    fallidas: int = 0
    bloqueadas: int = 0
    # No quedó nada por mirar: todo lo candidato ya se había descargado.
    sin_novedades: bool = False


def clave_vista(url: str, lastmod: date | None) -> str:
    """Identidad de una página a efectos de «ya la miré».

    Lleva el `lastmod`: si el sitio actualiza la página, la clave cambia y
    vuelve a descargarse. Una convocatoria que alarga su plazo es justo el
    caso que se quiere ver.
    """
    crudo = f"{url}|{lastmod.isoformat() if lastmod else ''}"
    return hashlib.sha1(crudo.encode("utf-8")).hexdigest()[:12]


def _bloques(xml: str, patron: re.Pattern) -> list[tuple[str, date | None]]:
    salida: list[tuple[str, date | None]] = []
    for bloque in patron.findall(xml or ""):
        loc = _RE_LOC.search(bloque)
        if not loc:
            continue
        mod = _RE_LASTMOD.search(bloque)
        salida.append((loc.group(1).strip(), fechas.iso(mod.group(1)) if mod else None))
    return salida


def es_indice(xml: str) -> bool:
    return "<sitemapindex" in (xml or "")[:800].lower()


def hijos_a_abrir(xml: str) -> list[str]:
    hijos = [u for u, _ in _bloques(xml, _RE_SITEMAP)]
    utiles = [u for u in hijos if _RE_HIJO_UTIL.search(u)]
    # Si ninguno huele a contenido se prueban los primeros: mejor eso que nada.
    return (utiles or hijos)[:MAX_HIJOS]


def _prioridad(url: str, lastmod: date | None, hoy: date) -> int | None:
    """0 lo mejor, 2 lo último, None descartar."""
    if lastmod is not None:
        if lastmod >= hoy - timedelta(days=30 * MESES_RECIENTE):
            return 0
        return None
    if any(int(a) >= hoy.year for a in _RE_ANIO.findall(url)):
        return 1
    return 2


def candidatas(
    urls: list[tuple[str, date | None]], hoy: date
) -> list[tuple[str, date | None]]:
    """Las URLs que merece la pena descargar, las mejores primero."""
    elegidas: list[tuple[int, tuple[str, date | None]]] = []
    for url, lastmod in urls:
        if not _RE_RUTA.search(url):
            continue
        p = _prioridad(url, lastmod, hoy)
        if p is not None:
            elegidas.append((p, (url, lastmod)))
    # Dentro de cada prioridad, lo más reciente primero. `date.min` para las
    # que no declaran fecha, de modo que queden al final de su grupo.
    elegidas.sort(key=lambda e: (e[0], -(e[1][1] or date.min).toordinal(), e[1][0]))
    return [e[1] for e in elegidas]


def _leer_pagina(html: str) -> tuple[str, str, str]:
    """(título, texto del contenido, entradilla) de una página."""
    from bs4 import BeautifulSoup

    sopa = BeautifulSoup(html or "", "lxml")

    titulo = ""
    og = sopa.select_one('meta[property="og:title"]')
    if og and og.get("content"):
        titulo = colapsar(og["content"])
    if not titulo:
        h1 = sopa.find("h1")
        titulo = colapsar(h1.get_text(" ", strip=True)) if h1 else ""
    if not titulo and sopa.title:
        titulo = colapsar(sopa.title.get_text(" ", strip=True))

    meta = sopa.select_one('meta[name="description"], meta[property="og:description"]')
    descripcion = colapsar(meta["content"]) if meta and meta.get("content") else ""

    # Fuera lo que repite en todas las páginas del sitio: el menú y el pie
    # traen fechas y palabras de convocatoria de otras secciones.
    for t in sopa(["script", "style", "noscript", "nav", "footer", "header",
                   "aside", "form", "svg"]):
        t.decompose()
    cuerpo = (
        sopa.find("main")
        or sopa.find("article")
        or sopa.find(attrs={"role": "main"})
        or sopa.body
        or sopa
    )
    texto = colapsar(cuerpo.get_text(" ", strip=True))[:MAX_CHARS_TEXTO]
    entradilla = colapsar(f"{descripcion} {texto[:400]}")[:600]
    return titulo, texto, entradilla


def _palabras_de_ruta(url: str) -> str:
    return re.sub(r"[-_/]+", " ", urlparse(url).path).strip()


def extraer(
    texto: str,
    fuente,
    ctx: Contexto,
    cliente,
    vistas: set[str],
    *,
    max_paginas: int = MAX_PAGINAS,
) -> ResultadoSitemap:
    """Lee el sitemap (`texto`) y descarga las páginas candidatas nuevas."""
    res = ResultadoSitemap()

    urls = _bloques(texto, _RE_URL)
    if es_indice(texto):
        for hijo in hijos_a_abrir(texto):
            r = cliente.obtener(hijo)
            if r.ok:
                urls.extend(_bloques(r.texto, _RE_URL))
    # Un sitemap lista a veces sus propios hijos como <url>: no son páginas.
    urls = [(u, m) for u, m in urls if not u.lower().endswith((".xml", ".xml.gz"))]
    res.urls_total = len(urls)

    todas = candidatas(urls, ctx.hoy)
    res.urls_candidatas = len(todas)
    pendientes = [(u, m) for u, m in todas if clave_vista(u, m) not in vistas]
    if not pendientes:
        # Solo es «sin novedades» si había algo que mirar y ya se miró todo.
        # Un sitemap sin ninguna URL de convocatoria es otra cosa —una fuente
        # que no sirve—, y no debe disfrazarse de fuente al día.
        res.sin_novedades = bool(todas)
        return res

    for url, lastmod in pendientes[:max_paginas]:
        clave = clave_vista(url, lastmod)
        pagina = cliente.obtener(url)

        if pagina.motivo == "bloqueada_por_robots":
            # Robots no va a cambiar de una semana a otra: se da por vista.
            res.bloqueadas += 1
            res.vistas_nuevas.add(clave)
            continue
        if not pagina.ok:
            # Un fallo puntual NO se da por visto: se reintenta la corrida
            # siguiente. Si se marcara, un sitio caído un día perdería esa
            # convocatoria para siempre.
            res.fallidas += 1
            continue

        res.descargadas += 1
        res.vistas_nuevas.add(clave)
        titulo, cuerpo, entradilla = _leer_pagina(pagina.texto)
        if not titulo:
            continue

        c = Candidato(
            fuente=fuente.id,
            nivel=fuente.nivel,
            url_origen=fuente.objetivo,
            hoja_destino=fuente.hoja,
            nombre=titulo,
            descripcion=entradilla,
            url_web=url,
            url_inscripcion=url,
            idioma=fuente.idioma,
            via="sitemap",
        )
        # La palabra se busca en el título, la ruta y la entradilla, NO en el
        # cuerpo entero. Medido en este proyecto: ensanchar el filtro de
        # palabra al texto completo daba una precisión del 15 %, porque
        # cualquier página trae «apply» o «deadline» en algún rincón. La ruta
        # cuenta porque la URL ya pasó la criba de `_RE_RUTA`.
        c.palabra_disparo = vocabulario.palabra_convocatoria(
            titulo, _palabras_de_ruta(url), entradilla
        )
        # La fecha, en cambio, sí sale del texto completo: es donde está.
        # `buscar_palabra=False`: sin él, `completar` rehacía la búsqueda de
        # arriba sobre el cuerpo entero cuando salía vacía, y el filtro
        # estricto no filtraba nada.
        res.candidatos.append(completar(c, ctx, [titulo, cuerpo], buscar_palabra=False))

    return res
