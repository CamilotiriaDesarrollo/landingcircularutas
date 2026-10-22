"""Deduplicación: tres barreras, en orden de costo.

1. Clave estable `dominio | slug(nombre sin año) | año`.
2. Similitud difusa de títulos **del mismo año** (rapidfuzz).
3. El historial de `decisiones.jsonl`: lo ya propuesto no se repropone, y lo
   rechazado no vuelve nunca.

El detalle que decide si esto sirve o no: **dos ediciones de años distintos no
son duplicados**. "FETEN 2026" y "FETEN 2027" tienen el mismo slug a propósito
(el slug quita el año), así que la comparación difusa se hace dentro del
mismo año. Si se comparara entre años, el scraper descartaría exactamente lo
que vino a buscar.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from datetime import date

from . import config, decisiones
from .modelo import Candidato, clave_estable
from .normalizar.texto import slug

_RE_ANIO = re.compile(r"\b(?:19|20)\d{2}\b")


def _anios_del_registro(r) -> set[str]:
    """Todos los años con los que una fila del maestro puede identificarse.

    Hace falta más de uno porque el año de cierre y el del evento no coinciden
    siempre: FETEN 2026 cierra inscripciones en 2025, y 7 de las 52 filas de
    `CirculaciónInt.` con ambas fechas están en ese caso. Si el índice solo
    guardara el año de la fecha límite, un candidato detectado desde el
    listado del evento (año 2026) no cruzaría con la fila del maestro (2025) y
    se propondría algo ya registrado.
    """
    anios: set[str] = set()
    if r.fecha_limite:
        anios.add(str(r.fecha_limite.year))
    for valor in (r.crudo or {}).values():
        if isinstance(valor, date):
            anios.add(str(valor.year))
    anios.update(_RE_ANIO.findall(r.nombre or ""))
    return anios or {""}


def _tokens(s: str) -> str:
    """El slug separado en palabras.

    `slug` une con guiones, y `token_set_ratio` sobre una cadena sin espacios
    ve un único token: degrada a comparación de caracteres y deja pasar
    duplicados evidentes. Comparar por palabras es lo que lo hace funcionar.
    """
    return s.replace("-", " ")


@dataclass
class Indice:
    claves: set[str] = field(default_factory=set)
    # año -> [(tokens, nombre original, dominio)]
    por_anio: dict[str, list[tuple[str, str, str]]] = field(default_factory=dict)
    slugs: set[str] = field(default_factory=set)
    # Historial de corridas anteriores (decisiones.jsonl).
    vistos: set[str] = field(default_factory=set)
    # Lo ya aceptado en ESTA corrida: distinguirlo importa para el reporte,
    # porque "lo listan dos agregadores" y "se propuso hace semanas" son
    # situaciones distintas y se arreglan de forma distinta.
    de_esta_corrida: set[str] = field(default_factory=set)

    def agregar(self, dominio: str, nombre: str, anio: str) -> None:
        s = slug(nombre)
        if not s:
            return
        self.claves.add(clave_estable(dominio, nombre, anio))
        self.por_anio.setdefault(anio, []).append((_tokens(s), nombre, dominio))
        self.slugs.add(s)

    def agregar_candidato(self, c: Candidato) -> None:
        """Para que dos agregadores que listan la misma convocatoria no la dupliquen."""
        self.agregar(c.dominio, c.nombre, c.anio)
        self.de_esta_corrida.add(c.hash)


def construir(registros, ruta_decisiones=None) -> Indice:
    """Índice desde el Excel maestro más el historial de decisiones."""
    indice = Indice(vistos=decisiones.hashes_vistos(ruta_decisiones))
    for r in registros:
        for anio in _anios_del_registro(r):
            indice.agregar(r.dominio, r.nombre, anio)
    return indice


def motivo_descarte(c: Candidato, indice: Indice) -> str:
    """'' si el candidato es nuevo; si no, por qué se descarta."""
    if not c.nombre:
        return "sin nombre"

    if c.hash in indice.de_esta_corrida:
        return "repetido en esta corrida"

    if c.hash in indice.vistos:
        return "ya pasó por la cola de revisión"

    if c.hash in indice.claves:
        return "ya está en el maestro"

    s = slug(c.nombre)
    if not s:
        return "nombre no comparable"

    # Sin año no se puede distinguir edición: se es conservador y basta el
    # slug exacto para considerarlo conocido.
    if not c.anio:
        return "ya está en el maestro (sin año para distinguir edición)" if s in indice.slugs else ""

    from rapidfuzz import fuzz

    propio = _tokens(s)
    # El año del candidato y, además, el cajón sin año: 36 de las 225 filas
    # del maestro no tienen fecha límite y viven ahí. Ignorarlo haría que esas
    # 36 se repropusieran como nuevas.
    candidatas = indice.por_anio.get(c.anio, []) + (
        indice.por_anio.get("", []) if c.anio else []
    )
    for tokens_otro, nombre_otro, dominio_otro in candidatas:
        parecido = fuzz.token_set_ratio(propio, tokens_otro)
        if parecido >= config.UMBRAL_SIMILITUD:
            return f"duplicado de «{nombre_otro}» ({c.anio})"
        # Mismo dominio y mismo año con parecido moderado: 176 de los 190
        # dominios del maestro tienen UNA sola convocatoria, así que dos
        # títulos parecidos del mismo sitio y año son casi siempre el mismo
        # llamado redactado de otra forma. El reporte deja constancia del
        # descarte, así que esto no desaparece en silencio.
        if (
            c.dominio
            and c.dominio == dominio_otro
            and parecido >= config.UMBRAL_SIMILITUD_MISMO_DOMINIO
        ):
            return (
                f"duplicado de «{nombre_otro}» ({c.anio}, mismo dominio, "
                f"parecido {parecido:.0f}%)"
            )

    return ""
