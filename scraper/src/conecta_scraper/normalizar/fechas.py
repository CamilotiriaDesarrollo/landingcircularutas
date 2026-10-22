"""Fechas sin IA: seriales de Excel, ISO8601 y texto libre en cinco idiomas.

El orden de intentos va de lo inequívoco a lo ambiguo: un atributo
`datetime="2026-10-26T12:00:00Z"` no admite interpretación, un serial de Excel
tampoco, y solo al final se recurre a `dateparser` sobre prosa.

Los rangos vienen en dos órdenes distintos según el idioma —"20-27 de febrero
de 2026" y "March 3-7, 2026"— y hay que reconocer los dos: `dateparser` no
parsea ninguno de los dos tal cual, porque ve dos números de día pegados.
"""

from __future__ import annotations

import re
from datetime import date, datetime

IDIOMAS = ["es", "en", "pt", "fr", "it"]

# DMY porque el grueso de las fuentes es iberoamericano y europeo. En inglés
# las fechas con nombre de mes ("May 27, 2026") se resuelven igual; las
# puramente numéricas y ambiguas (05/27/2026) son raras en estas fuentes.
_AJUSTES = {
    "DATE_ORDER": "DMY",
    "PREFER_DAY_OF_MONTH": "first",
    "RETURN_AS_TIMEZONE_AWARE": False,
}

_RE_ISO = re.compile(r"\b(?:19|20)\d{2}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2})?\b")

# Orden español/portugués/francés/italiano: "20-27 de febrero de 2026".
_RE_RANGO_ES = re.compile(
    r"(\d{1,2})\s*(?:-|–|—|a|to|al|hasta)\s*"
    r"(\d{1,2})\s+(?:de\s+|d[ei]\s+)?([^\d,;]{3,20}?)\s*,?\s*(?:de\s+|del\s+)?(\d{4})",
    re.IGNORECASE,
)

# Orden inglés: "March 3-7, 2026", "Annecy June 8 - 13 2026".
_RE_RANGO_EN = re.compile(
    r"([A-Za-zÀ-ÿ]{3,20})\.?\s+(\d{1,2})\s*(?:-|–|—|to)\s*"
    r"(\d{1,2})\s*,?\s*(\d{4})",
    re.IGNORECASE,
)

_RUIDO = re.compile(
    r"(deadline|fecha\s+l[ií]mite|cierre|hasta\s+el|closes?|until|apertura)"
    r"\s*:?\s*",
    re.IGNORECASE,
)

# Nombres de mes en los cinco idiomas. Hace falta para poder AISLAR el
# fragmento con forma de fecha dentro de un texto largo: `dateparser` espera
# una cadena de fecha, y con una frase completa como "Greek Island Residency.
# Deadline: 22 Oct 2026 Country: Greece" devuelve None. Aislar primero y
# parsear después es lo que hace que funcione.
#
# Los límites de palabra (\b) no son cosmética. Sin ellos, "Bienal de Arte de
# Weimar 2027" producía el fragmento "mar 2027" y de ahí la fecha 2027-03-01:
# una fecha INVENTADA, que además satisface por sí sola la condición de "fecha
# futura" del criterio de novedad y mete en la cola cosas que no son
# convocatorias. Una fecha falsa es peor que ninguna fecha.
_MES_ABREV = (
    r"ene|feb|mar|abr|may|jun|jul|ago|sep|set|oct|nov|dic"
    r"|jan|apr|aug|dec"
)
_MES_COMPLETO = (
    r"enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre"
    r"|noviembre|diciembre"
    r"|january|february|march|april|june|july|august|september|october"
    r"|november|december"
    r"|janvier|f[eé]vrier|mars|avril|juin|juillet|ao[uû]t|septembre"
    r"|octobre|novembre|d[eé]cembre"
    r"|janeiro|fevereiro|mar[cç]o|maio|junho|julho|setembro|outubro"
    r"|novembro|dezembro"
    r"|gennaio|febbraio|aprile|maggio|giugno|luglio|settembre|ottobre|dicembre"
)
_MES = rf"(?:{_MES_COMPLETO}|{_MES_ABREV})"

# Un «año» de 4051 dentro de un código de referencia no es un año. Restringir
# a 19xx/20xx evita convertir identificadores en fechas.
_ANIO = r"(?:19|20)\d{2}"

_PATRONES_FRAGMENTO = (
    # 22 Oct 2026 · 22 de octubre de 2026 · 22 ottobre 2026
    re.compile(
        rf"\b\d{{1,2}}\s+(?:de\s+|d[ei]\s+)?\b{_MES}\b\.?\s*,?\s*"
        rf"(?:de\s+|del\s+)?{_ANIO}\b",
        re.I,
    ),
    # Oct 22, 2026 · October 22 2026
    re.compile(
        rf"\b{_MES}\b\.?\s+\d{{1,2}}\s*(?:st|nd|rd|th)?\s*,?\s*{_ANIO}\b", re.I
    ),
    # 22/10/2026 · 22-10-2026 · 2026/10/22
    re.compile(
        r"\b\d{1,2}[/.-]\d{1,2}[/.-](?:\d{2}|(?:19|20)\d{2})\b|\b(?:19|20)\d{2}[/.-]\d{1,2}[/.-]\d{1,2}\b"
    ),
    # JANUARY 2027, sin día: vale como mes, con día 1 por convención. Aquí se
    # exige el nombre COMPLETO: con abreviaturas, "Festival del Mar 2027" daba
    # marzo de 2027, y "mar" es tan palabra en español como abreviatura de mes.
    re.compile(rf"\b(?:{_MES_COMPLETO})\b\.?\s+{_ANIO}\b", re.I),
)


def fragmentos(texto: str | None) -> list[str]:
    """Trozos con forma de fecha dentro de un texto largo, en orden de aparición."""
    if not texto:
        return []
    plano = str(texto)
    hallados: list[tuple[int, str]] = []
    for patron in _PATRONES_FRAGMENTO:
        for encontrado in patron.finditer(plano):
            hallados.append((encontrado.start(), encontrado.group()))
    hallados.sort(key=lambda par: par[0])

    salida: list[str] = []
    vistos: set[str] = set()
    for _, trozo in hallados:
        limpio = trozo.strip(" ,.")
        if limpio.lower() not in vistos:
            vistos.add(limpio.lower())
            salida.append(limpio)
    return salida


def de_excel(valor: object) -> date | None:
    """Serial o datetime de openpyxl. Si no es fecha, es None: no adivina."""
    if isinstance(valor, datetime):
        return valor.date()
    if isinstance(valor, date):
        return valor
    return None


def iso(texto: str | None) -> date | None:
    """Primera fecha ISO8601 del texto. Es el camino preferido."""
    if not texto:
        return None
    encontrada = _RE_ISO.search(str(texto))
    if not encontrada:
        return None
    try:
        return datetime.fromisoformat(encontrada.group().replace(" ", "T")).date()
    except ValueError:
        return None


def _parsear_simple(texto: str | None) -> date | None:
    """Una sola fecha, sin lógica de rangos. No llama a `rango`: evita recursión."""
    if not texto:
        return None

    por_iso = iso(texto)
    if por_iso:
        return por_iso

    limpio = _RUIDO.sub("", str(texto)).strip()
    if not limpio:
        return None

    import dateparser

    resultado = dateparser.parse(limpio[:120], languages=IDIOMAS, settings=_AJUSTES)
    return resultado.date() if resultado else None


def _rango_es(texto: str) -> tuple[date | None, date | None] | None:
    hallado = _RE_RANGO_ES.search(texto)
    if not hallado:
        return None
    d1, d2, mes, anio = hallado.groups()
    inicio = _parsear_simple(f"{d1} {mes} {anio}")
    fin = _parsear_simple(f"{d2} {mes} {anio}")
    if inicio and fin and inicio <= fin:
        return inicio, fin
    return (None, fin) if fin else None


def _rango_en(texto: str) -> tuple[date | None, date | None] | None:
    hallado = _RE_RANGO_EN.search(texto)
    if not hallado:
        return None
    mes, d1, d2, anio = hallado.groups()
    inicio = _parsear_simple(f"{d1} {mes} {anio}")
    fin = _parsear_simple(f"{d2} {mes} {anio}")
    if inicio and fin and inicio <= fin:
        return inicio, fin
    return (None, fin) if fin else None


def rango(texto: str | None) -> tuple[date | None, date | None]:
    """Parte "20-27 de febrero de 2026" o "March 3-7, 2026" en (inicio, fin).

    Sin rango reconocible devuelve (fecha, None) o (None, None): preferimos un
    extremo cierto a dos extremos inventados.
    """
    if not texto:
        return None, None

    plano = str(texto)
    for intento in (_rango_es(plano), _rango_en(plano)):
        if intento:
            return intento

    return _parsear_simple(plano), None


def una(texto: str | None) -> date | None:
    """Una fecha desde texto libre multiidioma; de un rango toma el inicio."""
    if not texto:
        return None

    simple = _parsear_simple(texto)
    if simple:
        return simple

    inicio, fin = rango(texto)
    if inicio or fin:
        return inicio or fin

    # Texto largo: aislar el fragmento con forma de fecha y parsear ese.
    for trozo in fragmentos(texto):
        parseado = _parsear_simple(trozo)
        if parseado:
            return parseado
    return None


def futura(valor: date | None, hoy: date) -> bool:
    return bool(valor and valor >= hoy)


def primera_futura(textos: list[str], hoy: date) -> date | None:
    """La primera fecha futura de una lista de textos candidatos.

    El criterio de "convocatoria nueva" exige al menos una fecha futura; esta
    es la función que lo decide.
    """
    for texto in textos:
        if not texto:
            continue

        por_iso = iso(texto)
        if futura(por_iso, hoy):
            return por_iso

        # Los rangos van ANTES que los fragmentos: "March 3-7, 2027" no casa
        # con ningún patrón de fragmento (el guion rompe el patrón de día), y
        # sin esto el candidato se perdía como "sin fecha futura" — justo en
        # el formato que usan las fuentes de mayor rendimiento.
        inicio, fin = rango(texto)
        if futura(inicio, hoy):
            return inicio

        # Cada fragmento por separado: en "Deadline: 22 Oct 2026 … 2024
        # edition" hay dos fechas y solo una sirve.
        for trozo in fragmentos(texto):
            candidata = _parsear_simple(trozo)
            if futura(candidata, hoy):
                return candidata

        if futura(fin, hoy):
            return fin

        simple = _parsear_simple(texto)
        if futura(simple, hoy):
            return simple
    return None
