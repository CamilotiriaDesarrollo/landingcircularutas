"""Coordenadas, solo al publicar — nunca al detectar.

El Excel maestro no tiene `lat`/`lng`: las 67 filas que hoy se ven en el mapa
se geocodificaron a mano. Así que lo primero que hace este módulo es
**sembrar la caché con ese trabajo manual** leyéndolo del dataset del front:
sería absurdo volver a pedir a un servicio lo que alguien ya resolvió, y
además las coordenadas a mano suelen ser mejores.

Orden de resolución: caché -> centro del país -> Nominatim. Si nada responde,
la fila se publica SIN coordenadas y el reporte lo dice. No se inventa un
punto: un pin en el lugar equivocado es peor que ningún pin.
"""

from __future__ import annotations

import json
import re
from pathlib import Path

from .. import config
from .texto import clave

NOMINATIM = "https://nominatim.openstreetmap.org/search"

# Lugares que no son lugares: no se consultan jamás.
NO_GEOCODIFICABLES = {"", "internacional", "a distancia", "online", "virtual",
                      "rotativo", "varios paises", "remoto"}

# Centro geográfico de cada país, en forma canónica (sin tildes, minúscula).
#
# Está aquí y no en la caché por dos razones. La primera es que Nominatim
# **bloquea el User-Agent del scraper en su robots.txt**: comprobado, una
# consulta de «Alemania» devuelve `bloqueada_por_robots`, así que la rama de
# red nunca resuelve un país nuevo y 51 filas de la hoja de Movilidad se
# publicaban sin pin. La segunda es que el centro de un país no es un dato
# que haya que preguntarle a nadie: no cambia, y tenerlo versionado permite
# revisarlo en un diff.
#
# Solo países. Las ciudades siguen yendo por caché: son demasiadas y cada una
# admite discusión sobre dónde cae su centro.
CENTROS_PAIS: dict[str, tuple[float, float]] = {
    "alemania": (51.1657, 10.4515),
    "canada": (56.1304, -106.3468),
    "china": (35.8617, 104.1954),
    "ecuador": (-1.8312, -78.1834),
    "egipto": (26.8206, 30.8025),
    "escocia": (56.4907, -4.2026),
    "eslovaquia": (48.6690, 19.6990),
    "estonia": (58.5953, 25.0136),
    "hungria": (47.1625, 19.5033),
    "india": (20.5937, 78.9629),
    "irlanda": (53.4129, -8.2439),
    "paises bajos": (52.1326, 5.2913),
    "serbia": (44.0165, 21.0059),
    "turquia": (38.9637, 35.2433),
}


def _clave(pais: str, ciudad: str) -> str:
    return f"{clave(ciudad)}|{clave(pais)}"


def cargar_cache(ruta: Path | None = None) -> dict[str, list[float]]:
    ruta = ruta or config.ARCHIVO_GEOCACHE
    if not ruta.exists():
        return {}
    try:
        return json.loads(ruta.read_text(encoding="utf-8"))
    except (json.JSONDecodeError, OSError):
        return {}


def guardar_cache(cache: dict, ruta: Path | None = None) -> None:
    import os

    ruta = ruta or config.ARCHIVO_GEOCACHE
    ruta.parent.mkdir(parents=True, exist_ok=True)
    temporal = ruta.with_suffix(".tmp")
    temporal.write_text(
        json.dumps(cache, ensure_ascii=False, indent=1, sort_keys=True),
        encoding="utf-8",
    )
    os.replace(temporal, ruta)


# `[^}]*?` en vez de `.*?` con DOTALL: sin ese límite, un registro con
# `lat: null` hacía que la regex siguiera buscando en el registro SIGUIENTE y
# emparejara el país y la ciudad de uno con las coordenadas del otro, y el par
# equivocado quedaba cacheado para siempre. El dataset ya declara
# `lat: number | null`, así que el caso es cuestión de tiempo.
_RE_REGISTRO = re.compile(
    r"pais:\s*'([^']*)'[^}]*?ciudad:\s*'([^']*)'[^}]*?"
    r"lat:\s*(-?\d+(?:\.\d+)?),\s*lng:\s*(-?\d+(?:\.\d+)?)",
    re.DOTALL,
)
_RE_CENTRO = re.compile(r"'?([A-Za-zÀ-ÿ ().-]+)'?\s*:\s*\[\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*\]")


def sembrar_desde_dataset(ruta_ts: Path, cache: dict) -> int:
    """Recupera el trabajo manual de geocodificación del dataset del front."""
    if not ruta_ts.exists():
        return 0
    texto = ruta_ts.read_text(encoding="utf-8")
    nuevas = 0

    for pais, ciudad, lat, lng in _RE_REGISTRO.findall(texto):
        k = _clave(pais, ciudad)
        if k not in cache:
            cache[k] = [float(lat), float(lng)]
            nuevas += 1

    # COUNTRY_CENTERS: el respaldo cuando no hay ciudad reconocible.
    bloque = texto.split("COUNTRY_CENTERS")[-1] if "COUNTRY_CENTERS" in texto else ""
    for nombre, lat, lng in _RE_CENTRO.findall(bloque.split("}")[0] if bloque else ""):
        k = _clave(nombre, "")
        if k not in cache:
            cache[k] = [float(lat), float(lng)]
            nuevas += 1

    return nuevas


def centros_de_pais(cache: dict) -> dict[str, list[float]]:
    return {k.split("|", 1)[1]: v for k, v in cache.items() if k.startswith("|")}


def coordenadas(
    pais: str,
    ciudad: str,
    cache: dict,
    *,
    cliente=None,
) -> tuple[float, float] | None:
    """Caché -> centro del país -> Nominatim. None si no se puede afirmar nada."""
    # Cada campo se filtra por separado. Con un AND, `("España", "Online")`
    # llegaba a Nominatim como `q=Online, España` y el primer resultado
    # —Londres— quedaba cacheado como la coordenada de ese par: exactamente el
    # pin en el lugar equivocado que este módulo dice no producir.
    if clave(ciudad) in NO_GEOCODIFICABLES:
        ciudad = ""
    if clave(pais) in NO_GEOCODIFICABLES:
        pais = ""
    if not pais and not ciudad:
        return None

    k = _clave(pais, ciudad)
    if k in cache:
        lat, lng = cache[k]
        return float(lat), float(lng)

    solo_pais = _clave(pais, "")
    if ciudad and solo_pais in cache:
        # Hay centro de país pero no de la ciudad: se intenta Nominatim y, si
        # falla, se cae al país (mejor el país correcto que nada).
        respaldo = cache[solo_pais]
    else:
        respaldo = None

    if cliente is not None and (pais or ciudad):
        encontrado = _nominatim(pais, ciudad, cliente)
        if encontrado:
            cache[k] = [encontrado[0], encontrado[1]]
            return encontrado

    # Antes del respaldo y después de la red: si había ciudad, un acierto de
    # Nominatim es más preciso que el centro del país; si no lo hubo —o si
    # robots lo bloqueó, que es lo que pasa hoy—, el centro del país es la
    # mejor respuesta que se puede dar sin inventar nada.
    centro = CENTROS_PAIS.get(clave(pais))
    if centro:
        cache[_clave(pais, "")] = [centro[0], centro[1]]
        return centro

    if respaldo:
        return float(respaldo[0]), float(respaldo[1])
    if solo_pais in cache:
        lat, lng = cache[solo_pais]
        return float(lat), float(lng)
    return None


def _nominatim(pais: str, ciudad: str, cliente) -> tuple[float, float] | None:
    """Política de uso de OSM: 1 petición/s y User-Agent identificable.

    Las dos cosas las garantiza `red.Cliente`, que es el único camino por el
    que este módulo sale a la red.
    """
    consulta = ", ".join(p for p in (ciudad, pais) if p)
    if not consulta:
        return None
    from urllib.parse import urlencode

    url = f"{NOMINATIM}?{urlencode({'q': consulta, 'format': 'json', 'limit': 1})}"
    respuesta = cliente.obtener(url)
    if not respuesta.ok:
        return None
    try:
        datos = json.loads(respuesta.texto)
    except (json.JSONDecodeError, TypeError):
        return None
    if not isinstance(datos, list) or not datos:
        return None
    try:
        return round(float(datos[0]["lat"]), 4), round(float(datos[0]["lon"]), 4)
    except (KeyError, TypeError, ValueError):
        return None
