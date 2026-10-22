"""Encontrar la PÁGINA DE LISTADO de un dominio: el arreglo del Nivel B.

Por qué existe este módulo. En el Excel maestro, 105 de las 218 URLs son
enlaces profundos a UNA convocatoria concreta (`30diasenbici.com/convocatoria-
del-i-concurso-de-relatos-cortos.../`) y 113 son home pages. Vigilar esas URLs
con ETag o con un hash del contenido no encuentra la edición siguiente, porque
la edición siguiente se publica en **otra** URL — y además 6 de cada 24
enlaces profundos ya devuelven 404.

Lo que sí sirve es vigilar la página que *lista* las convocatorias de ese
sitio. Se busca una sola vez por dominio, con un tope de peticiones, y queda
guardada en `vigilancia.yaml`. Si no se encuentra ninguna, el dominio se marca
`no_vigilable` con su motivo: es más honesto que vigilar algo que no puede
reportar nada.
"""

from __future__ import annotations

from urllib.parse import urlparse

from .normalizar import fechas
from .normalizar.texto import clave
from .normalizar.vocabulario import PALABRAS_CONVOCATORIA

# Rutas donde los sitios culturales suelen listar convocatorias.
RUTAS_TIPICAS = (
    "/convocatorias", "/convocatoria", "/oportunidades", "/becas",
    "/open-calls", "/open-call", "/opportunities", "/calls", "/grants",
    "/editais", "/premios", "/concursos", "/residencias", "/residencies",
    "/noticias", "/news", "/agenda", "/eventos", "/events", "/blog",
    "/actualidad", "/convocatorias-abiertas",
)

MAX_CANDIDATOS = 5
MIN_ENLACES_HERMANOS = 4


def candidatos(url: str) -> list[str]:
    """Candidatos a listado, de más específico a más general.

    Primero los padres de la propia URL registrada (si el Excel apunta a
    `/en/scholarships/PAEC/2025/x.pdf`, el listado suele ser
    `/en/scholarships/`), y después las rutas típicas.
    """
    partes = urlparse(url if "://" in url else f"https://{url}")
    base = f"{partes.scheme}://{partes.netloc}"
    salida: list[str] = []

    segmentos = [s for s in (partes.path or "").split("/") if s]
    # El último segmento es la convocatoria concreta: se descarta siempre.
    for corte in range(len(segmentos) - 1, 0, -1):
        salida.append(base + "/" + "/".join(segmentos[:corte]) + "/")

    for ruta in RUTAS_TIPICAS:
        candidato = base + ruta
        if candidato not in salida:
            salida.append(candidato)

    return salida


def _enlaces_hermanos(sopa, base_host: str) -> int:
    """Cuántos enlaces comparten el prefijo de ruta más común.

    Un listado enlaza a varias fichas que viven bajo la misma carpeta; una
    página de contenido, no.
    """
    from collections import Counter

    prefijos: Counter = Counter()
    for ancla in sopa.find_all("a", href=True):
        href = ancla["href"]
        if href.startswith("http") and base_host not in href:
            continue
        ruta = urlparse(href).path
        segmentos = [s for s in ruta.split("/") if s]
        if len(segmentos) >= 2:
            prefijos["/".join(segmentos[:-1])] += 1
    return prefijos.most_common(1)[0][1] if prefijos else 0


def parece_listado(html: str, host: str, hoy) -> tuple[bool, str]:
    """¿Esta página lista convocatorias? Devuelve (sí/no, motivo)."""
    from bs4 import BeautifulSoup

    try:
        sopa = BeautifulSoup(html, "lxml")
    except Exception:  # noqa: BLE001
        return False, "html ilegible"

    texto = clave(sopa.get_text(" ", strip=True))
    if not any(p in texto for p in PALABRAS_CONVOCATORIA):
        return False, "sin palabras de convocatoria"

    hermanos = _enlaces_hermanos(sopa, host)
    if hermanos < MIN_ENLACES_HERMANOS:
        return False, f"solo {hermanos} enlaces hermanos"

    # Al menos una fecha futura: un archivo histórico de convocatorias
    # cerradas tampoco sirve para detectar novedades.
    if not fechas.primera_futura([sopa.get_text(" ", strip=True)[:20000]], hoy):
        return False, "sin fecha futura en la página"

    return True, f"{hermanos} enlaces hermanos"


def descubrir(cliente, url: str, hoy, *, max_candidatos: int = MAX_CANDIDATOS) -> tuple[str, str]:
    """Primera URL que parece un listado. Devuelve (url, motivo)."""
    host = urlparse(url if "://" in url else f"https://{url}").netloc
    intentos = 0
    ultimo = ""

    for candidato in candidatos(url):
        if intentos >= max_candidatos:
            break
        intentos += 1
        respuesta = cliente.obtener(candidato)
        if not respuesta.ok:
            ultimo = respuesta.motivo
            continue
        bien, motivo = parece_listado(respuesta.texto, host, hoy)
        if bien:
            return candidato, motivo
        ultimo = motivo

    return "", ultimo or "ningún candidato parecía un listado"
