"""La cara de cada sitio: su logo, su color y lo que dice de sí mismo.

La sección «Banco de conocimiento internacional» enseña cada sitio como lo
reconocería quien ya lo conoce. Para eso necesita lo que el sitio tiene a la
vista: el logo y el color de la marca. Esto lo trae de la propia página, en dos
tiempos que no se mezclan:

1. **Traer** (`traer`): una petición a la portada y hasta `DESCARGAS` imágenes
   candidatas. Es la única parte que usa la red, y pasa por `red.Cliente`: el
   mismo robots.txt, el mismo reloj de una petición por segundo y el mismo
   User-Agent identificable que el resto del scraper. Lo descargado se guarda
   TAL CUAL en `datos/identidad/`, junto con el análisis de la página.
2. **Elaborar** (`elaborar`): decide qué candidato es el logo, lo normaliza y
   calcula el color. No toca la red, así que se puede volver a correr cuantas
   veces haga falta mientras se afina el criterio, sin volver a pedirle nada a
   200 sitios.

Los logos se copian a `client/public/logos/fuentes/` y se sirven desde nuestro
propio sitio. No se enlazan al original: cargarlos desde allí le avisaría a
cada sitio, con la IP y el navegador de cada visitante, de que alguien abrió
nuestra página.

**Lo que NO hace**, a propósito:

- No usa un servicio de terceros (el de favicons de Google, por ejemplo): daría
  la lista de sitios que consultamos a quien no la necesita.
- No insiste cuando el sitio dice que no. Un robots.txt que lo prohíbe o un 403
  dejan el sitio sin logo, y la tarjeta usa una inicial. Nadie obliga a nadie a
  dejarse leer para salir en un banco de consulta.
- No fía de un SVG ajeno: antes de guardarlo se le quitan los scripts y todo
  lo que pueda cargar algo de fuera (ver `sanear_svg`). Un SVG se sirve desde
  nuestro dominio y, abierto directamente, ejecuta lo que lleve dentro.
"""

from __future__ import annotations

import argparse
import colorsys
import json
import re
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from urllib.parse import urljoin, urlparse

import numpy as np
from bs4 import BeautifulSoup
from lxml import etree
from PIL import Image

from . import banco, config, registro
from .fuentes_front import dominio_registrable, url_publica
from .normalizar.texto import colapsar
from .red import Cliente, explicar_fallo

CACHE_CRUDO = config.DIR_IDENTIDAD / "crudo.json"
ORIGINALES = config.DIR_IDENTIDAD / "originales"

# Un logo que pesa más de esto no es un logo: es una foto o un fondo.
MAX_BYTES = 3_000_000
# Cuántos candidatos se descargan por sitio. Con más, un sitio de logo difícil
# costaría decenas de peticiones; con menos, un primer candidato malo (un
# marcador de posición, un icono de 16 px) dejaría al sitio sin logo.
DESCARGAS = 4
# Tamaño máximo del logo ya normalizado. La tarjeta lo pinta a unos 200×60 px,
# así que esto es más del doble: nítido en pantallas de alta densidad.
ANCHO_MAX, ALTO_MAX = 480, 160
# La tarjeta pinta el logo a esta altura; el SVG se mide contra ella.
RELACION_MAX = 12  # una imagen más alargada que 12:1 es un banner, no un logo

# Lo que delata que un dominio ya no es el sitio que se registró. Es la amenaza
# real de cualquier lista de enlaces: un festival que deja vencer su dominio y
# un tercero lo recoge para poner apuestas, que fue justo lo que pasó con
# `wenow.art`. Enlazarlo desde una página de gobierno sería grave, y un
# visitante no tiene cómo notarlo antes de pulsar.
#
# Las palabras son deliberadamente específicas: «slot» a secas aparece en
# cualquier agenda («time slot») y «casino» en el nombre de un teatro. Se mira
# solo lo que el sitio dice de sí mismo —título, h1, descripción—, no el cuerpo.
_ALERTAS = (
    ("apuestas en línea", re.compile(
        r"\b(togel|gacor|maxwin|situs slot|slot online|slot88|judi (?:online|bola)|"
        r"casino online|bandar (?:bola|togel))\b", re.I)),
    ("contenido para adultos", re.compile(r"\b(porn|porno|xxx|sex cam|viagra|cialis)\b", re.I)),
    ("página de hosting o de dominio en venta", re.compile(
        r"account suspended|domain (?:is )?(?:for sale|parked)|buy this domain|"
        r"this domain may be for sale|sedo domain parking|default web site page", re.I)),
)
# Una portada que solo dice que está en mantenimiento: el sitio existe, pero
# quien pulse la tarjeta no encuentra nada de lo que ella cuenta.
_MANTENIMIENTO = re.compile(
    r"\b(maintenance|under construction|mantenimiento|en construcci[oó]n|karbantart[aá]s)\b", re.I
)


def _alerta_de_contenido(pagina: dict) -> str:
    """Por qué lo que dice la portada no es el sitio que se registró, o ''."""
    de_si = " ".join(pagina.get(k, "") for k in
                     ("titulo", "h1", "descripcion", "og_descripcion", "site_name", "jsonld_nombre"))
    for motivo, patron in _ALERTAS:
        if patron.search(de_si):
            return motivo
    if _MANTENIMIENTO.search(f"{pagina.get('titulo', '')} {pagina.get('h1', '')}"):
        return "la portada dice que está en mantenimiento"
    return ""


def _es_rechazo(r) -> bool:
    """¿El sitio contestó, pero no nos deja entrar a nosotros?

    Un 403, un 412, un 429 o un robots.txt que prohíbe son una negativa dirigida
    a un robot: una persona con navegador entra igual, y el sitio no está caído.
    Solo un 404 o un 410 dicen que ahí no hay nada.
    """
    if r.motivo == "bloqueada_por_robots" or r.estado == 503:
        return True
    return 400 <= r.estado < 500 and r.estado not in (404, 410)


# ── Utilidades ──────────────────────────────────────────────────────────────
def _origen(url: str) -> str:
    p = urlparse(url)
    return f"{p.scheme}://{p.netloc}" if p.scheme in ("http", "https") and p.netloc else ""


def _hex(rgb) -> str:
    r, g, b = (int(round(float(c) * 255)) for c in rgb)
    return f"#{r:02x}{g:02x}{b:02x}"


def _sin_www(host: str) -> str:
    return host.lower().removeprefix("www.")


# ── Idioma ──────────────────────────────────────────────────────────────────
# Palabras vacías frecuentes de cada idioma. `<html lang>` miente mucho
# (WordPress lo deja en «en-US» aunque la página sea en español), así que se
# contrasta con el texto de la propia página.
_VACIAS = {
    "es": "de la el en y los las del para con por una un que se su al es como más",
    "en": "the and of to in for with is on that by from at as an are this your you our",
    "fr": "de la le les des et en du pour un une dans que est au sur par avec",
    "de": "der die das und für mit von zu den im ein eine auf ist nicht auch",
    "pt": "de o a os as do da em para com um uma que não se por mais como",
    "it": "di il la le e per con un una che del della in è non si dei gli",
    "ca": "de la el els les i per amb un una que del dels és no es com més",
}
_VACIAS = {k: set(v.split()) for k, v in _VACIAS.items()}


def _adivinar_idioma(texto: str) -> str:
    """El idioma del texto, o '' si no hay ventaja clara. Solo para contrastar."""
    palabras = re.findall(r"[a-záéíóúñàèòçüöäßãõê]+", texto.lower())
    if len(palabras) < 8:
        return ""
    puntos = sorted(
        ((sum(1 for p in palabras if p in vacias), idioma) for idioma, vacias in _VACIAS.items()),
        reverse=True,
    )
    (mejor, idioma), (segundo, _) = puntos[0], puntos[1]
    return idioma if mejor >= 4 and mejor >= 1.4 * max(segundo, 1) else ""


# ── Análisis de la portada ──────────────────────────────────────────────────
# Lo que NO es el logo del sitio aunque diga «logo»: los de quienes lo apoyan y
# los iconos de interfaz y de redes. Se compara por PALABRAS COMPLETAS: con una
# expresión de subcadenas, `cart` (carrito) descartaba los logos de «Cartoon» y
# `bell` los de «Isabella». Y se mira la RUTA entera, no solo el nombre del
# archivo: en Chaillot y en Annecy el aviso estaba en la carpeta
# (`partenaire_150x150/`), y en francés «partenaire» no contiene «partner».
_RUIDO_PALABRAS = frozenset(
    "facebook twitter instagram youtube linkedin whatsapp tiktok spotify telegram pinterest vimeo "
    "soundcloud bandcamp bluesky mastodon flag bandera search lupa menu hamburger arrow flecha "
    "cart carrito avatar slide slider hero cookie cookies pixel spacer badge award awards banner "
    "notification notifications notif bell calendar".split()
)
_RUIDO_PREFIJOS = (
    "sponsor", "partner", "partenaire", "parceiro", "patroc", "mecenat", "mecenas", "benefici",
    "funder", "supporter", "soutien", "financ", "aliad", "colabor",
)
# El logo de X/Twitter se llama `x-logo.svg`: «x» solo no puede ser una palabra
# de ruido, pero pegada a «logo» o «icon» sí.
_X_DE_TWITTER = re.compile(r"(?:^|[^a-z0-9])x[-_]?(?:logo|icon|twitter)", re.I)


def _es_ruido(texto: str) -> bool:
    palabras = re.split(r"[^a-z0-9]+", texto.lower())
    return (
        bool(_X_DE_TWITTER.search(texto))
        or any(p in _RUIDO_PALABRAS or p.startswith(_RUIDO_PREFIJOS) for p in palabras if p)
    )


def _nombra_al_sitio(texto: str, etiquetas: set[str]) -> bool:
    """¿El nombre de la imagen contiene el del propio sitio?

    Es lo que separa «aerowaves-default-logo-black.svg» de «belfast-city-council-
    logo.png» cuando ninguno está en la cabecera.
    """
    pegado = re.sub(r"[^a-z0-9]+", "", texto.lower())
    return any(e in pegado for e in etiquetas)
_LOGO = re.compile(r"logo|brand|marca|wordmark|logotip|site-title|sitetitle|identity|identidad", re.I)
_CABECERA = re.compile(r"header|masthead|navbar|topbar|top-bar|site-brand|branding", re.I)
_INICIO = re.compile(r"^/?(?:[a-z]{2}(?:[-_][a-z]{2})?/?)?(?:index\.(?:html?|php))?$", re.I)
_TIPOS_ORG = re.compile(r"Organi[sz]ation|Corporation|NGO|WebSite|Museum|University|Library|Group", re.I)


def _atributos(el) -> str:
    """Todo lo que un elemento dice de sí mismo, en una cadena para buscar en ella."""
    partes = [" ".join(el.get("class") or []), el.get("id") or "", el.get("alt") or "",
              el.get("title") or "", el.get("aria-label") or ""]
    for a in ("src", "data-src", "data-lazy-src", "data-original"):
        # La ruta entera: el aviso («partenaires/», «sponsors/») suele estar en la carpeta.
        partes.append(urlparse(el.get(a) or "").path)
    return " ".join(partes)


def _en_cabecera(el) -> bool:
    for p in el.parents:
        if p.name in ("header", "nav"):
            return True
        if getattr(p, "attrs", None) is None:
            continue
        marca = " ".join([" ".join(p.get("class") or []), p.get("id") or ""])
        if _CABECERA.search(marca) or p.get("role") == "banner":
            return True
    return False


def _es_inicio(a, base: str) -> bool:
    """¿El enlace lleva a la portada del propio sitio? Un logo suele ser eso."""
    if a is None:
        return False
    href = (a.get("href") or "").strip()
    if href in ("", "#", "/", "./", "../"):
        return True
    p = urlparse(urljoin(base, href))
    if _sin_www(p.netloc) != _sin_www(urlparse(base).netloc) or p.query:
        return False
    return bool(_INICIO.match(p.path or "/"))


def _url_imagen(img, base: str) -> str:
    """La URL real de una imagen. Los lazy-load dejan en `src` un marcador."""
    for atributo in ("data-src", "data-lazy-src", "data-original", "src"):
        v = (img.get(atributo) or "").strip()
        if v and not v.startswith("data:"):
            return urljoin(base, v)
    srcset = img.get("data-srcset") or img.get("srcset") or ""
    mejor, peso_mejor = "", -1.0
    for trozo in srcset.split(","):
        partes = trozo.split()
        if not partes or partes[0].startswith("data:"):
            continue
        m = re.match(r"([\d.]+)[wx]", partes[1]) if len(partes) > 1 else None
        peso = float(m.group(1)) if m else 1.0
        if peso >= peso_mejor:
            mejor, peso_mejor = partes[0], peso
    return urljoin(base, mejor) if mejor else ""


def _tamano(sizes: str) -> int:
    m = re.search(r"(\d+)\s*x\s*(\d+)", sizes or "", re.I)
    if m:
        return min(int(m.group(1)), int(m.group(2)))
    return 512 if (sizes or "").strip().lower() == "any" else 0


def _nodos_jsonld(sopa) -> list[dict]:
    nodos: list[dict] = []
    for s in sopa.find_all("script", type="application/ld+json"):
        try:
            dato = json.loads(s.string or s.get_text() or "")
        except ValueError:
            continue
        pila = [dato]
        while pila:
            x = pila.pop()
            if isinstance(x, list):
                pila.extend(x)
            elif isinstance(x, dict):
                nodos.append(x)
                pila.extend(v for v in x.values() if isinstance(v, (list, dict)))
    return nodos


def _urls_de_logo(valor) -> list[str]:
    """`logo` en JSON-LD es una URL, un ImageObject o una lista de ellos."""
    if isinstance(valor, str):
        return [valor]
    if isinstance(valor, dict):
        return [u for u in (valor.get("url"), valor.get("contentUrl")) if isinstance(u, str)]
    if isinstance(valor, list):
        return [u for v in valor for u in _urls_de_logo(v)]
    return []


def _color_css(valor: str) -> str:
    """`#abc`, `#aabbcc` o `rgb(a, b, c)` a `#rrggbb`; '' si no es un color que se entienda."""
    v = (valor or "").strip().lower()
    if re.fullmatch(r"#[0-9a-f]{3}", v):
        return "#" + "".join(c * 2 for c in v[1:])
    if re.fullmatch(r"#[0-9a-f]{6}", v):
        return v
    m = re.fullmatch(r"rgb\(\s*(\d+)\s*[, ]\s*(\d+)\s*[, ]\s*(\d+)\s*\)", v)
    if m and all(int(g) <= 255 for g in m.groups()):
        return "#%02x%02x%02x" % tuple(int(g) for g in m.groups())
    return ""


def analizar(html: str, base: str) -> dict:
    """Lo que una portada dice de sí misma: textos, idioma, color y logos posibles.

    Los logos que viven dentro del propio HTML (un `<svg>` en línea, un fondo
    CSS) no se leen aquí: el analizador de HTML pierde las mayúsculas de los
    atributos SVG (`viewBox`) y de las etiquetas (`linearGradient`), y un SVG
    así de roto se ve mal sin avisar. Un sitio cuyo logo es solo eso se queda
    sin candidato y cae al icono o a la inicial.
    """
    sopa = BeautifulSoup(html, "lxml")

    # Los `<meta>` se indexan una vez y sin distinguir mayúsculas: hay sitios con
    # `name="Description"` y la búsqueda exacta no los encontraba.
    metas: dict[str, str] = {}
    for m in sopa.find_all("meta"):
        k = (m.get("name") or m.get("property") or "").strip().lower()
        if k and m.get("content") and k not in metas:
            metas[k] = colapsar(m["content"])

    def meta(clave: str) -> str:
        return metas.get(clave, "")

    nodos = _nodos_jsonld(sopa)
    orgs = [n for n in nodos if _TIPOS_ORG.search(json.dumps(n.get("@type", "")))]
    org_nombre = next((colapsar(n["name"]) for n in orgs if isinstance(n.get("name"), str)), "")
    org_desc = next(
        (colapsar(n["description"]) for n in orgs if isinstance(n.get("description"), str)), ""
    )

    descripcion = meta("description")
    og_desc = meta("og:description")
    h1 = sopa.find("h1")
    titulo = colapsar(sopa.title.get_text(" ", strip=True)) if sopa.title else ""

    # Textos de la portada, para que quien describa el sitio lea de qué habla.
    nav: list[str] = []
    for a in sopa.select("nav a, header a")[:60]:
        t = colapsar(a.get_text(" ", strip=True))
        if 2 <= len(t) <= 32 and t not in nav:
            nav.append(t)
    parrafos: list[str] = []
    for p in sopa.find_all("p"):
        t = colapsar(p.get_text(" ", strip=True))
        if len(t) >= 80 and "cookie" not in t.lower() and t[:90] not in {x[:90] for x in parrafos}:
            parrafos.append(t[:260])
        if len(parrafos) == 3:
            break

    html_tag = sopa.find("html")
    lang = (html_tag.get("lang") or "").split("-")[0].split("_")[0].lower() if html_tag else ""
    lang = lang or meta("og:locale").split("_")[0].lower()
    hreflangs = sorted({
        (l.get("hreflang") or "").split("-")[0].lower()
        for l in sopa.find_all("link", rel="alternate", hreflang=True)
    } - {"", "x"})
    lang_texto = _adivinar_idioma(" ".join([titulo, descripcion, og_desc, *parrafos]))

    # ── logos posibles, de más a menos fiables ──
    cands: dict[str, dict] = {}

    def candidato(url: str, clase: str, puntos: int) -> None:
        if not url or urlparse(url).scheme not in ("http", "https"):
            return
        if url not in cands or cands[url]["puntos"] < puntos:
            cands[url] = {"url": url, "clase": clase, "puntos": puntos}

    # Cómo se llama el sitio, pegado y en minúscula, para reconocer su propio logo.
    nombres = [urlparse(base).netloc.lower().removeprefix("www.").split(".")[0],
               dominio_registrable(urlparse(base).netloc).split(".")[0],
               meta("og:site_name"), org_nombre]
    etiquetas = {e for e in (re.sub(r"[^a-z0-9]+", "", n.lower()) for n in nombres) if len(e) >= 4}

    # 1. El propio sitio dice cuál es su logo (JSON-LD).
    for n in orgs:
        for u in _urls_de_logo(n.get("logo")):
            candidato(urljoin(base, u), "jsonld", 96)

    # 2. Imágenes de la cabecera, que es donde está el logo de casi todo sitio.
    for img in sopa.find_all("img")[:60]:
        marca = _atributos(img)
        if _es_ruido(marca):
            continue
        url = _url_imagen(img, base)
        if not url:
            continue
        a = img.find_parent("a")
        suena = bool(_LOGO.search(marca))
        suena_padre = bool(a is not None and _LOGO.search(_atributos(a)))
        en_cab = _en_cabecera(img)
        if en_cab and (suena or suena_padre):
            puntos = 88 + (4 if suena else 0) + (2 if suena_padre else 0)
        elif en_cab and _es_inicio(a, base):
            puntos = 74
        elif (suena and not en_cab and _nombra_al_sitio(marca, etiquetas)
              and "logos" not in re.split(r"[^a-z0-9]+", marca.lower())):
            # Fuera de la cabecera, un «logo» casi siempre es el de un
            # patrocinador (7 de 7 sitios revisados a mano). Solo se admite si su
            # nombre dice el del propio sitio, y aun así pesa menos que un icono.
            # Y una carpeta `logos/` en plural es una colección de logos ajenos:
            # el gestor de contenidos de Cartoon añade `-CARTOON` al final de cada
            # archivo, y así hasta el de su financiador «nombraba» al sitio.
            puntos = 45
        else:
            continue
        if url.lower().split("?")[0].endswith(".svg"):
            puntos += 4
        ancho = re.match(r"\d+", str(img.get("width") or ""))
        if ancho and int(ancho.group()) < 24:
            puntos -= 20
        candidato(url, "cabecera", puntos)

    # 3. Iconos que declara el sitio.
    for link in sopa.find_all("link", href=True):
        rels = {r.lower() for r in (link.get("rel") or [])}
        href = urljoin(base, link["href"].strip())
        tam = _tamano(link.get("sizes") or "")
        tipo = (link.get("type") or "").lower()
        if rels & {"apple-touch-icon", "apple-touch-icon-precomposed"}:
            candidato(href, "apple", 62 + min(tam or 120, 512) // 32)
        elif "mask-icon" in rels:
            candidato(href, "mascara", 44)
        elif "icon" in rels or "shortcut" in rels:
            if "svg" in tipo or href.lower().split("?")[0].endswith(".svg"):
                candidato(href, "icono_svg", 66)
            elif tam >= 128:
                candidato(href, "icono", 58)
            elif tam >= 64:
                candidato(href, "icono", 50)
            else:
                candidato(href, "icono", 30)
    tile = meta("msapplication-tileimage")
    if tile:
        candidato(urljoin(base, tile), "icono", 52)

    # 4. La imagen para redes solo vale si su propio nombre dice que es un logo:
    #    por lo general es una foto de portada.
    og = meta("og:image")
    if og and re.search(r"logo", og, re.I):
        candidato(urljoin(base, og), "og", 55)

    # 5. Último recurso: el favicon de siempre.
    candidato(urljoin(base, "/favicon.ico"), "favicon", 20)

    return {
        "titulo": titulo,
        "site_name": meta("og:site_name") or meta("application-name"),
        "jsonld_nombre": org_nombre,
        "jsonld_descripcion": org_desc[:300],
        "h1": colapsar(h1.get_text(" ", strip=True))[:140] if h1 else "",
        "descripcion": descripcion[:400],
        "og_descripcion": og_desc[:400],
        "lang": lang,
        "lang_texto": lang_texto,
        "hreflangs": hreflangs,
        "theme_color": _color_css(meta("theme-color")),
        "nav": nav[:16],
        "parrafos": parrafos,
        "candidatos": sorted(cands.values(), key=lambda c: -c["puntos"]),
    }


# ── Descarga ────────────────────────────────────────────────────────────────
def _tipo_de(data: bytes) -> str:
    """Qué es lo que llegó, mirando los bytes y no lo que dijo el servidor."""
    cabeza = data[:512].lstrip().lower()
    if cabeza.startswith(b"<svg") or (
        cabeza.startswith((b"<?xml", b"<!doctype svg")) and b"<svg" in data[:4096].lower()
    ):
        return "svg"
    if data.startswith(b"\x89PNG"):
        return "png"
    if data[:3] == b"\xff\xd8\xff":
        return "jpg"
    if data[:4] == b"GIF8":
        return "gif"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "webp"
    if data[:4] == b"\x00\x00\x01\x00":
        return "ico"
    if cabeza.startswith(b"<"):  # HTML de error con un 200, casi siempre
        return ""
    return "img"  # que lo intente PIL


def traer_uno(
    f: registro.Fuente,
    ficha: banco.Ficha | None = None,
    *,
    cliente: Cliente | None = None,
    renderizar: bool = False,
) -> dict:
    """Pide la portada de un sitio y baja sus mejores candidatos a logo.

    `renderizar` es la segunda vuelta: Chromium ejecuta el JavaScript de la
    portada, para los sitios cuyo logo no está en el HTML que sirve el servidor
    o cuyo certificado solo el navegador sabe completar.
    """
    host = f.dominio
    # Si la ficha da una URL es porque el sitio se mudó, o porque su portada no
    # es la página que habla de él: se confía en ella y no se exige que sea el
    # mismo dominio.
    mudado = bool(ficha and ficha.url)
    portada = ficha.url if mudado else _origen(url_publica(f)) + "/"
    crudo: dict = {"host": host, "portada": portada}
    cliente = cliente or Cliente(usar_navegador=False)

    if renderizar:
        r = cliente.obtener_navegador(portada, renderizar=True)
    else:
        r = cliente.obtener(portada)
    crudo["estado"] = r.estado
    if not r.ok:
        # Un rechazo no es una caída: una persona con navegador entra igual.
        crudo["acceso"] = "bloqueado" if _es_rechazo(r) else "caido"
        crudo["motivo"] = explicar_fallo(r.motivo)
        return crudo

    final = r.url_final or portada
    if not mudado and dominio_registrable(urlparse(final).netloc) != dominio_registrable(host):
        # Un dominio vencido que redirige a una página de venta daría el logo
        # de la inmobiliaria de dominios como si fuera el del sitio.
        crudo["acceso"] = "redirige"
        crudo["motivo"] = f"la portada redirige a {urlparse(final).netloc}"
        crudo["final"] = final
        return crudo

    crudo["final"] = final
    crudo.update(analizar(r.texto, final))
    alerta = _alerta_de_contenido(crudo)
    if alerta:
        # No se descarga nada de un sitio así: ni su logo ni su color.
        crudo["acceso"] = "alerta"
        crudo["motivo"] = alerta
        return crudo
    crudo["acceso"] = "abre"
    if ficha and ficha.logo_url:
        crudo["candidatos"].insert(0, {"url": ficha.logo_url, "clase": "manual", "puntos": 200})

    carpeta = ORIGINALES / banco.slug_de(host)
    carpeta.mkdir(parents=True, exist_ok=True)
    for viejo in carpeta.iterdir():
        viejo.unlink()
    crudo["descargados"] = []
    # Si la portada solo se alcanzó con el navegador, las imágenes de ESE mismo
    # sitio también: pedirlas con `requests` es esperar un fallo que ya se conoce.
    con_navegador = r.via == "navegador"
    for n, cand in enumerate(crudo["candidatos"]):
        if len(crudo["descargados"]) >= DESCARGAS:
            break
        mismo_sitio = urlparse(cand["url"]).netloc == urlparse(final).netloc
        d = cliente.obtener(cand["url"], binario=True, navegador=con_navegador and mismo_sitio)
        if not d.ok or not d.cuerpo or len(d.cuerpo) > MAX_BYTES:
            continue
        tipo = _tipo_de(d.cuerpo)
        if not tipo:
            continue
        archivo = carpeta / f"{n}-{cand['clase']}.{tipo}"
        archivo.write_bytes(d.cuerpo)
        crudo["descargados"].append({
            **cand, "archivo": f"{carpeta.name}/{archivo.name}", "tipo": tipo,
            "bytes": len(d.cuerpo),
        })
    return crudo


# ── SVG ─────────────────────────────────────────────────────────────────────
_SVG_PROHIBIDOS = {
    "script", "foreignobject", "iframe", "object", "embed", "audio", "video",
    "canvas", "link", "meta",
}
_URL_CSS = re.compile(r"url\(\s*(['\"]?)(?!#)[^)]*\)", re.I)
_COLOR_SVG = re.compile(r"#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b|rgb\(\s*\d+[ ,]+\d+[ ,]+\d+\s*\)")
_NOMBRADOS = {"white": "#ffffff", "black": "#000000"}


def _sanear_css(texto: str) -> str:
    texto = re.sub(r"@import[^;]*;?", "", texto, flags=re.I)
    texto = _URL_CSS.sub("none", texto)
    return re.sub(r"expression\(|javascript:", "", texto, flags=re.I)


def sanear_svg(datos: bytes) -> tuple[bytes, int, int, list[str]] | None:
    """Deja un SVG ajeno en algo que se pueda servir desde nuestro dominio.

    Devuelve (svg limpio, ancho, alto del viewBox, colores que usa) o None si no
    sirve. Se quita todo lo que ejecuta o carga algo de fuera —`<script>`,
    `<foreignObject>`, manejadores `on*`, `href` que no sea interno, `url()`
    externos, `@import`— porque abierto directamente en una pestaña un SVG
    ejecuta su JavaScript con el origen de nuestro sitio, y como imagen dentro
    de una página no, pero no se sabe cuál de las dos cosas va a pasar.
    """
    try:
        parser = etree.XMLParser(
            resolve_entities=False, no_network=True, remove_comments=True,
            remove_pis=True, recover=True, huge_tree=False,
        )
        raiz = etree.fromstring(datos, parser)
    except etree.XMLSyntaxError:
        return None
    if raiz is None or etree.QName(raiz).localname.lower() != "svg":
        return None

    for el in list(raiz.iter()):
        if not isinstance(el.tag, str):
            continue
        nombre = etree.QName(el).localname.lower()
        # Una animación SMIL puede fijar un atributo: con `href` apuntaría a
        # `javascript:`, y con `on*` instalaría un manejador de eventos.
        objetivo = (el.get("attributeName") or "").lower()
        if nombre in _SVG_PROHIBIDOS or (
            nombre in ("animate", "set") and ("href" in objetivo or objetivo.startswith("on"))
        ):
            if el.getparent() is not None:
                el.getparent().remove(el)
            continue
        if nombre == "style" and el.text:
            el.text = _sanear_css(el.text)
        for k in list(el.attrib):
            local = etree.QName(k).localname.lower()
            v = el.attrib[k]
            if local.startswith("on"):
                del el.attrib[k]
            elif local == "href":
                # Solo referencias internas, y una imagen incrustada únicamente en
                # `<image>`: un `<use href="data:…">` carga un documento entero.
                if not (v.startswith("#") or (nombre == "image" and v.lower().startswith("data:image/"))):
                    del el.attrib[k]
            elif local == "style":
                el.set(k, _sanear_css(v))
            elif "url(" in v.lower():
                el.set(k, _URL_CSS.sub("none", v))

    caja = re.split(r"[ ,]+", (raiz.get("viewBox") or "").strip())
    try:
        ancho, alto = float(caja[2]), float(caja[3])
    except (IndexError, ValueError):
        # Sin viewBox se admite width/height, pero solo en unidades absolutas:
        # «100%» no dice cuánto mide el dibujo.
        try:
            ancho = float(re.fullmatch(r"([\d.]+)(?:px)?", (raiz.get("width") or "").strip()).group(1))
            alto = float(re.fullmatch(r"([\d.]+)(?:px)?", (raiz.get("height") or "").strip()).group(1))
            raiz.set("viewBox", f"0 0 {ancho:g} {alto:g}")
        except (AttributeError, ValueError):
            return None
    if ancho <= 0 or alto <= 0 or max(ancho / alto, alto / ancho) > RELACION_MAX:
        return None
    # Tamaño intrínseco a partir del viewBox: sin él, una `<img>` SVG no sabe
    # cuánto mide y los porcentajes de su raíz se miden contra la tarjeta.
    raiz.set("width", f"{ancho:g}")
    raiz.set("height", f"{alto:g}")

    limpio = etree.tostring(raiz, encoding="utf-8", xml_declaration=False)
    if len(limpio) > 200_000:  # un SVG así lleva una foto dentro
        return None
    texto = limpio.decode("utf-8")
    colores = [m if m.startswith("#") else _color_css(m) for m in _COLOR_SVG.findall(texto)]
    colores += [_NOMBRADOS[n] for n in re.findall(r'(?:fill|stop-color)[:=]"?\s*(white|black)\b', texto)]
    return limpio, int(round(ancho)), int(round(alto)), [c for c in colores if len(c) == 7]


# ── Raster ──────────────────────────────────────────────────────────────────
def _abrir_raster(ruta: Path) -> Image.Image | None:
    try:
        im = Image.open(ruta)
        if im.format == "ICO":
            im.size = max(im.info.get("sizes") or {im.size}, key=lambda s: s[0] * s[1])
        im.load()
        return im.convert("RGBA")
    except Exception:  # noqa: BLE001 — un archivo roto es un candidato menos
        return None


def _recortar(im: Image.Image) -> Image.Image | None:
    """Quita el margen vacío: transparente, o blanco si el fondo es blanco liso.

    Sin esto, un logo con mucho aire se pinta pequeño dentro de su casilla
    mientras que el de al lado, recortado al ras, la llena.
    """
    a = np.asarray(im)
    if (a[..., 3] < 250).mean() > 0.02:
        visible = a[..., 3] > 12
    else:
        rgb = a[..., :3].astype(int)
        borde = np.concatenate([rgb[0], rgb[-1], rgb[:, 0], rgb[:, -1]])
        if (borde.min(axis=1) > 235).mean() < 0.9:
            return im  # un icono con fondo propio se queda entero
        visible = rgb.min(axis=2) < 240
    ys, xs = np.where(visible)
    if not len(xs):
        return None
    pad = 2
    return im.crop((
        max(int(xs.min()) - pad, 0), max(int(ys.min()) - pad, 0),
        min(int(xs.max()) + 1 + pad, im.width), min(int(ys.max()) + 1 + pad, im.height),
    ))


def _motivo_descarte(im: Image.Image) -> str:
    """Por qué una imagen no sirve de logo, o '' si sirve."""
    w, h = im.size
    if min(w, h) < 12 or w * h < 600:
        return "minúscula"
    if max(w / h, h / w) > RELACION_MAX:
        return "desproporcionada"
    a = np.asarray(im)
    opacos = a[a[..., 3] > 40][:, :3]
    if len(opacos) < 40:
        return "vacía"
    if (a[..., 3] > 200).mean() > 0.98 and opacos.min() > 240:
        return "en blanco"
    return ""


def _es_fotografia(im: Image.Image) -> bool:
    """¿Es una foto y no un logo? Un logo tiene zonas planas; una foto, degradados.

    Se mide qué fracción de los píxeles opacos difiere poco —pero no nada— de su
    vecino. En un logo casi todo es plano (diferencia cero) o borde nítido; en
    una foto casi nada es plano. Con los datos de las 150 imágenes bajadas, las
    cuatro fotos que se colaron (un retrato, una multitud, un desierto, un
    cartel) pasan de 0,47 y sin transparencia; los logos que se parecen más
    —con degradados legítimos— se quedan en 0,46.

    No contar colores: un retrato en gris o una foto oscura tienen pocos, y no
    se distinguían de un logo. Y una imagen con transparencia nunca es una foto.
    """
    chica = im.copy()
    chica.thumbnail((240, 240))
    a = np.asarray(chica).astype(np.int32)
    if (a[..., 3] > 200).mean() < 0.98:
        return False
    g = a[..., :3].sum(axis=2) / 3.0
    cambio = np.maximum(
        np.abs(np.diff(g, axis=1))[:-1, :], np.abs(np.diff(g, axis=0))[:, :-1]
    )
    if cambio.size < 50:
        return False
    return float(((cambio > 2) & (cambio <= 24)).mean()) >= 0.45


def _perfil(px: np.ndarray, transparente: bool) -> tuple[str, str, bool]:
    """(plato, color, ¿es de marca?) de un conjunto de píxeles RGB en 0..1.

    El plato es el fondo sobre el que se pinta el logo en la tarjeta: uno claro
    para casi todos, uno oscuro para el logo BLANCO sobre transparente, que
    sobre blanco no se ve. El color es el tono dominante entre los píxeles de
    verdad coloreados, y entonces es «de marca». Un logo en blanco y negro no
    tiene ninguno: devuelve el de su tinta si es oscura, y no es de marca.
    La diferencia importa: un logo negro con un `theme-color` naranja debe
    ganar el naranja, y un logo rojo no debe perder contra un `theme-color`.
    """
    if not len(px):
        return "claro", "", False
    lum = 0.2126 * px[:, 0] + 0.7152 * px[:, 1] + 0.0722 * px[:, 2]
    plato = "oscuro" if transparente and (lum > 0.88).mean() > 0.75 else "claro"

    mx, mn = px.max(axis=1), px.min(axis=1)
    sat = np.where(mx > 0, (mx - mn) / np.maximum(mx, 1e-6), 0.0)
    marca = (sat > 0.30) & (mx > 0.28) & (lum < 0.92)
    if marca.sum() >= max(6, int(0.01 * len(px))):
        sel, s, v = px[marca], sat[marca], mx[marca]
        tono = np.array([colorsys.rgb_to_hsv(*p)[0] for p in sel])
        cubo = (tono * 24).astype(int) % 24
        peso = np.bincount(cubo, weights=s * v, minlength=24)
        # El rojo cae a los dos lados del 0: se suman los cubos vecinos.
        peso = peso + 0.5 * (np.roll(peso, 1) + np.roll(peso, -1))
        c = int(peso.argmax())
        cerca = np.isin(cubo, [c, (c - 1) % 24, (c + 1) % 24])
        return plato, _hex(sel[cerca].mean(axis=0)), True
    tinta = px[lum < 0.5]
    if len(tinta) > 0.03 * len(px):
        return plato, _hex(tinta.mean(axis=0)), False
    return plato, "", False


def _perfil_raster(im: Image.Image) -> tuple[str, str, bool]:
    chico = im.copy()
    chico.thumbnail((96, 96))
    a = np.asarray(chico).astype(np.float32) / 255.0
    return _perfil(a[a[..., 3] > 0.5][:, :3], bool((a[..., 3] < 0.6).mean() > 0.05))


def _perfil_svg(colores: list[str]) -> tuple[str, str, bool]:
    # Un SVG sin ningún color declarado se pinta en negro (el relleno por defecto).
    rgb = [tuple(int(c[i:i + 2], 16) / 255 for i in (1, 3, 5)) for c in colores] or [(0, 0, 0)]
    return _perfil(np.array(rgb, dtype=np.float32), True)


def _color_de_sitio(tema: str) -> str:
    """El `theme-color` del sitio si es un color de marca.

    Casi todos los sitios lo declaran blanco o negro por defecto: eso no es una
    marca, es un relleno, y no debe ganarle al color real del logo.
    """
    if not tema or tema in ("#ffffff", "#000000"):
        return ""
    r, g, b = (int(tema[i:i + 2], 16) / 255 for i in (1, 3, 5))
    _, claridad, saturacion = colorsys.rgb_to_hls(r, g, b)
    return tema if saturacion > 0.25 and 0.12 < claridad < 0.9 else ""


def _ajustar_color(color: str) -> str:
    """Oscurece un color demasiado claro para que sirva de acento sobre blanco."""
    if not color:
        return ""
    r, g, b = (int(color[i:i + 2], 16) / 255 for i in (1, 3, 5))
    h, l, s = colorsys.rgb_to_hls(r, g, b)
    if l > 0.58 and s > 0.2:
        l = 0.50
    return _hex(colorsys.hls_to_rgb(h, l, s))


# ── Elaborar ────────────────────────────────────────────────────────────────
def _calidad(ancho: int, alto: int) -> str:
    lado = max(ancho, alto)
    return "alta" if lado >= 96 else "media" if lado >= 48 else "baja"


def _evaluar(d: dict) -> dict | None:
    """Convierte un descargado en un logo normalizado en memoria, o None si no sirve."""
    ruta = ORIGINALES / d["archivo"]
    if not ruta.exists():
        return None
    if d["tipo"] == "svg":
        s = sanear_svg(ruta.read_bytes())
        if s is None:
            return None
        limpio, ancho, alto, colores = s
        plato, color, de_marca = _perfil_svg(colores)
        # Un SVG cuadrado y diminuto (un viewBox de 18×21) es casi siempre un
        # icono de interfaz —la campana de notificaciones, la lupa— y no el
        # logo; solo un wordmark alargado o un dibujo grande se acepta sin dudar.
        icono = max(ancho, alto) < 40 and max(ancho / alto, alto / ancho) < 2
        return {"ext": "svg", "bytes": limpio, "ancho": ancho, "alto": alto,
                "plato": plato, "color": color, "de_marca": de_marca,
                "calidad": "baja" if icono else "alta"}
    im = _abrir_raster(ruta)
    if im is None:
        return None
    im = _recortar(im)
    if im is None or _motivo_descarte(im):
        return None
    # Los iconos (`apple`, `icono`, `favicon`) los dibuja el propio sitio como
    # marca y pueden tener degradados; las imágenes de cabecera, JSON-LD y og
    # son donde se cuelan las fotos.
    if d["clase"] in ("cabecera", "jsonld", "og") and _es_fotografia(im):
        return None
    plato, color, de_marca = _perfil_raster(im)
    calidad = _calidad(*im.size)
    im.thumbnail((ANCHO_MAX, ALTO_MAX), Image.LANCZOS)  # nunca agranda
    return {"ext": "webp", "imagen": im, "ancho": im.width, "alto": im.height,
            "plato": plato, "color": color, "de_marca": de_marca, "calidad": calidad}


def elaborar_uno(host: str, crudo: dict, ficha: banco.Ficha | None) -> dict:
    """El registro de identidad de un sitio, y el archivo del logo si hay uno."""
    hoy = config.hoy().isoformat()
    acceso = crudo.get("acceso", "caido")
    registro_ = {"acceso": acceso, "estado": crudo.get("estado", 0), "comprobado": hoy}
    if acceso != "abre":
        registro_["motivo"] = crudo.get("motivo", "")
        return registro_

    # La portada a la que el sitio redirige ya sabe qué esquema y qué `www.`
    # prefiere: el maestro trae `http://` en cuatro sitios que responden por
    # https, y una tarjeta pública no debe llevar a una dirección sin cifrar.
    portada = _origen(crudo.get("final") or crudo.get("portada") or "")
    if portada:
        registro_["portada"] = portada + "/"

    # `<html lang>` miente sobre todo cuando dice «en», que es el valor por
    # defecto de WordPress: ahí manda el texto. En cualquier otro caso se fía
    # del atributo, porque el adivinador solo conoce siete idiomas y un texto
    # checo o polaco lo clasifica como el más parecido (salió «portugués»).
    lang, adivinado = crudo.get("lang", ""), crudo.get("lang_texto", "")
    idioma = adivinado if adivinado and lang in ("", "en") else (lang or adivinado)
    registro_["idioma"] = idioma if idioma in banco.IDIOMAS else ""
    registro_["en_espanol"] = idioma == "es" or "es" in crudo.get("hreflangs", [])

    # El primer candidato que sirva y no sea de calidad baja. Si solo hay de
    # calidad baja (un favicon de 16 o 32 px) el logo se descarta: pintado en una
    # tarjeta de 264 px se pierde, y la inicial se ve más cuidada que un puntito.
    # El COLOR de ese favicon sí se aprovecha, que es de la marca.
    validos = []
    for d in sorted(crudo.get("descargados", []), key=lambda d: -d["puntos"]):
        e = _evaluar(d)
        if e:
            validos.append((d, e))
    elegido = next((v for v in validos if v[1]["calidad"] != "baja"), None)
    solo_color = validos[0][1] if validos and elegido is None else None

    slug = banco.slug_de(host)
    for ext in ("svg", "webp"):
        (config.DIR_LOGOS_FUENTES / f"{slug}.{ext}").unlink(missing_ok=True)
    color_logo, logo_de_marca = "", False
    # `sin_logo`: la ficha dice que el logo que trae la máquina no es el del sitio.
    # No se guarda el archivo (sería un huérfano en el repo) y sí su color.
    if elegido and ficha is not None and ficha.sin_logo:
        solo_color, elegido = elegido[1], None
    if solo_color:
        color_logo, logo_de_marca = solo_color["color"], solo_color["de_marca"]
    if elegido:
        d, e = elegido
        config.DIR_LOGOS_FUENTES.mkdir(parents=True, exist_ok=True)
        destino = config.DIR_LOGOS_FUENTES / f"{slug}.{e['ext']}"
        if e["ext"] == "svg":
            destino.write_bytes(e["bytes"])
        else:
            e["imagen"].save(destino, "WEBP", lossless=True, quality=100, method=6)
        registro_.update({
            "logo": destino.name, "logo_origen": d["url"], "logo_clase": d["clase"],
            "logo_ancho": e["ancho"], "logo_alto": e["alto"], "calidad": e["calidad"],
            "plato": e["plato"],
        })
        color_logo, logo_de_marca = e["color"], e["de_marca"]

    # El color, por orden: el que se ve en el logo si es de verdad un color; si
    # el logo es de una sola tinta, el que el sitio declara como suyo; y por
    # último la tinta del logo.
    tema = _color_de_sitio(crudo.get("theme_color", ""))
    if logo_de_marca:
        color, origen = color_logo, "logo"
    elif tema:
        color, origen = tema, "sitio"
    elif color_logo:
        color, origen = color_logo, "tinta"
    else:
        color, origen = "", ""
    registro_["color"], registro_["color_origen"] = _ajustar_color(color), origen
    return registro_


# ── Orquestación ────────────────────────────────────────────────────────────
def _leer_crudo() -> dict:
    if CACHE_CRUDO.exists():
        return json.loads(CACHE_CRUDO.read_text(encoding="utf-8"))
    return {}


def _escribir_json(ruta: Path, datos: dict) -> None:
    ruta.parent.mkdir(parents=True, exist_ok=True)
    # newline='\n': el repo normaliza a LF (.gitattributes).
    ruta.write_text(
        json.dumps(datos, ensure_ascii=False, indent=2, sort_keys=True) + "\n",
        encoding="utf-8", newline="\n",
    )


# Fallos de conexión que un navegador SÍ puede salvar: un certificado con la
# cadena incompleta, un servidor que no contesta a un cliente Python. Un dominio
# que no resuelve o un 404 no se arreglan con otro cliente.
_SALVABLES = ("certificado", "a tiempo", "rechazó la conexión", "cortó la conexión", "no se pudo conectar")


def _necesita_navegador(c: dict, ident: dict) -> bool:
    """¿Vale la pena una segunda vuelta con Chromium para este sitio?"""
    if c.get("navegador"):  # ya se intentó: repetirlo no cambia nada
        return False
    if c.get("acceso") == "caido":
        return any(s in c.get("motivo", "") for s in _SALVABLES)
    if c.get("acceso") == "abre":
        # El logo que no está en el HTML del servidor (lo pinta el JavaScript),
        # o solo hay un favicon de 16 px.
        return not ident.get("logo") or ident.get("calidad") == "baja"
    return False


def _traer_en_paralelo(pendientes: list[str], sitios: dict, fichas: dict, crudo: dict, workers: int) -> None:
    print(f"── Traer ── {len(pendientes)} sitios ({workers} a la vez)")
    with ThreadPoolExecutor(max_workers=workers) as pool:
        futuros = {pool.submit(traer_uno, sitios[h], fichas.get(h)): h for h in pendientes}
        for n, fut in enumerate(as_completed(futuros), 1):
            h = futuros[fut]
            try:
                crudo[h] = fut.result()
            except Exception as e:  # noqa: BLE001 — un sitio roto no tumba el resto
                crudo[h] = {"host": h, "acceso": "caido", "motivo": f"{type(e).__name__}: {e}"}
            c = crudo[h]
            print(f"  {n:3}/{len(pendientes)} {h:44} {c['acceso']:10} "
                  f"{len(c.get('descargados', []))} logos  {c.get('motivo', '')[:50]}", flush=True)
            if n % 25 == 0:
                _escribir_json(CACHE_CRUDO, crudo)
    _escribir_json(CACHE_CRUDO, crudo)


def _segunda_vuelta(hosts: list[str], sitios: dict, fichas: dict, crudo: dict) -> None:
    """Chromium para lo que la primera pasada no resolvió, de uno en uno.

    En serie y con un solo `Cliente`: comparten el mismo navegador, que cuesta
    arrancar, y Playwright no admite que se use desde varios hilos.
    """
    print(f"\n── Segunda vuelta con el navegador ── {len(hosts)} sitios")
    cliente = Cliente(usar_navegador=True)
    try:
        for n, h in enumerate(hosts, 1):
            try:
                c = traer_uno(sitios[h], fichas.get(h), cliente=cliente, renderizar=True)
            except Exception as e:  # noqa: BLE001
                c = {"host": h, "acceso": "caido", "motivo": f"{type(e).__name__}: {e}"}
            c["navegador"] = True
            # Lo que ya se tenía no se pierde si el navegador tampoco consigue más.
            if c["acceso"] == "abre" or crudo[h].get("acceso") != "abre":
                crudo[h] = c
            else:
                crudo[h]["navegador"] = True
            print(f"  {n:3}/{len(hosts)} {h:44} {c['acceso']:10} "
                  f"{len(c.get('descargados', []))} logos  {c.get('motivo', '')[:50]}", flush=True)
            # Tras CADA sitio: un sitio de spam que cuelga el navegador costó una
            # vez 20 minutos de trabajo, porque esto solo se guardaba al final.
            _escribir_json(CACHE_CRUDO, crudo)
    finally:
        cliente.cerrar()
    _escribir_json(CACHE_CRUDO, crudo)


def _resumen(identidad: dict, ajenos: list[str]) -> None:
    print(f"\n── Identidad ── {len(identidad)} sitios, {len(ajenos)} páginas ajenas sin identidad")
    for clave in ("acceso", "logo_clase", "calidad", "plato", "color_origen"):
        cuenta: dict[str, int] = {}
        for r in identidad.values():
            v = r.get(clave, "—") or "—"
            cuenta[v] = cuenta.get(v, 0) + 1
        print(f"  {clave:13}", dict(sorted(cuenta.items(), key=lambda x: -x[1])))
    sin_logo = sorted(h for h, r in identidad.items() if r["acceso"] == "abre" and not r.get("logo"))
    print(f"  sin logo ({len(sin_logo)}): {', '.join(sin_logo)}")
    for h in sorted(h for h, r in identidad.items() if r["acceso"] != "abre"):
        print(f"  {identidad[h]['acceso']:10} {h}  {identidad[h].get('motivo', '')}")


def cmd_identidad(args: argparse.Namespace) -> int:
    todos = banco.sitios_por_dominio()
    excluidos = banco.cargar_excluidos()
    # Un sitio excluido a propósito no se vuelve a pedir: no hay nada que traer
    # de uno que se decidió no enseñar, y menos de uno que ahora es un sitio de apuestas.
    sitios = {h: f for h, f in todos.items()
              if not banco.es_pagina_ajena(f) and h not in excluidos}
    ajenos = sorted(h for h, f in todos.items() if banco.es_pagina_ajena(f))
    fichas = banco.cargar_banco()

    solo = {s.strip().lower() for s in args.solo.split(",") if s.strip()}
    if solo:
        sitios = {h: f for h, f in sitios.items() if any(s in h for s in solo)}

    crudo = _leer_crudo()
    if not args.sin_red:
        pendientes = [h for h in sitios if args.rehacer or solo or h not in crudo]
        if pendientes:
            _traer_en_paralelo(pendientes, sitios, fichas, crudo, args.workers)

    identidad = banco.cargar_identidad()

    def elaborar(hosts) -> None:
        for h in hosts:
            if h in crudo:
                identidad[h] = elaborar_uno(h, crudo[h], fichas.get(h))

    elaborar(sitios)

    if not args.sin_red and not args.sin_navegador:
        segunda = [h for h in sitios if h in crudo and _necesita_navegador(crudo[h], identidad.get(h, {}))]
        if segunda:
            _segunda_vuelta(segunda, sitios, fichas, crudo)
            elaborar(segunda)

    for h in list(identidad):  # un dominio que salió del registro, o se excluyó, sale de aquí
        if h not in todos or h in ajenos or h in excluidos:
            del identidad[h]
            for ext in ("svg", "webp"):
                (config.DIR_LOGOS_FUENTES / f"{banco.slug_de(h)}.{ext}").unlink(missing_ok=True)
    _escribir_json(config.RUTA_IDENTIDAD, identidad)
    _resumen(identidad, ajenos)
    return 0
