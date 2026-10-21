"""Normalización de texto: la base para comparar encabezados y vocabularios.

El Excel mezcla grafías (`Si`/`Sí`/`SI`), deja espacios finales en los
encabezados (`'Sector '`) y a veces pierde la tilde (`'Región Geografica'`).
Nada de eso se puede comparar con `==` directo.
"""

from __future__ import annotations

import re
import unicodedata

_ESPACIOS = re.compile(r"\s+")


def sin_tildes(s: str) -> str:
    """Quita diacríticos: 'Región' -> 'Region'."""
    descompuesto = unicodedata.normalize("NFKD", s)
    return "".join(c for c in descompuesto if not unicodedata.combining(c))


def colapsar(s: object) -> str:
    """Pasa a str, colapsa espacios internos y recorta los extremos."""
    if s is None:
        return ""
    return _ESPACIOS.sub(" ", str(s)).strip()


def clave(s: object) -> str:
    """Forma canónica para comparar: sin tildes, sin espacios sobrantes, minúscula.

    Es lo que se usa para mapear encabezados por nombre (nunca por índice) y
    para comparar contra los catálogos de vocabulario.
    """
    return sin_tildes(colapsar(s)).casefold()


def canonizar_verificado(valor: object) -> str:
    """Las 3 grafías que hay en la base (`Si`, `Sí`, `SI`) -> `Si`/`No`."""
    k = clave(valor)
    if k in {"si", "s", "true", "x"}:
        return "Si"
    if k in {"no", "n", "false"}:
        return "No"
    return ""


def slug(s: object) -> str:
    """Slug estable para la clave de deduplicación.

    Quita el año y el número de edición para que 'FETEN 2026' y
    'XXXV FETEN' colapsen al mismo slug.
    """
    t = clave(s)
    t = re.sub(r"\b(19|20)\d{2}\b", " ", t)  # años
    t = re.sub(r"\b[ivxlcdm]+\b", " ", t)  # ordinales romanos (XXXV)
    t = re.sub(r"\b\d+\s*(a|va|ra|ta|ma|era|nda|era)?\b", " ", t)  # 35a, 2da
    t = re.sub(r"[^a-z0-9]+", "-", t)
    return t.strip("-")
