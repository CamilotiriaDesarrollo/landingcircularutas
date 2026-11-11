"""Agrupa los descartes de una corrida en familias que se puedan contar.

El reporte ya guardaba los descartes uno a uno, pero no agregados, y «779
descartados» sin desglose se lee como «el scraper tira casi todo». No es lo
mismo descartar una noticia que no era una convocatoria que descartar algo que
ya se revisó la semana pasada: lo primero es el filtro trabajando, lo segundo
es que no hay novedad. Sin separarlos no se puede decidir si hay que tocar un
criterio.

El motivo que escribe la deduplicación lleva dentro el nombre de la otra
convocatoria y el porcentaje de parecido (`duplicado de «X» (2026, mismo
dominio, parecido 84%)`), así que es único por caso y no se puede contar tal
cual. Aquí se reduce a su familia y se conserva el texto completo en el detalle.
"""

from __future__ import annotations

from collections import Counter

from ..normalizar.vocabulario import MOTIVO_RESULTADO

# Familia -> qué significa, en el idioma del revisor y no en el del scraper.
# El orden es el del embudo en `extraccion/cascada.py`: un item descartado por
# el primer filtro nunca llega al segundo, así que leerlas en orden explica
# por qué un criterio «tapa» a los siguientes.
EXPLICACIONES: dict[str, str] = {
    "sin palabra de convocatoria": (
        "Ni el título ni el texto dicen que se pueda postular a nada. Son "
        "noticias, reseñas, notas de prensa y páginas institucionales que "
        "viven en la misma sección que las convocatorias."
    ),
    MOTIVO_RESULTADO: (
        "El título anuncia ganadores, premiados o resultados: es el desenlace "
        "de una convocatoria que ya se resolvió, no una a la que se pueda "
        "postular. Tenía palabra de convocatoria («grant», «scholarship») y a "
        "veces fecha futura, por eso había que filtrarla aparte."
    ),
    "sin fecha futura": (
        "La única fecha que trae ya pasó. La convocatoria está cerrada, o la "
        "página es el archivo histórico de ediciones anteriores."
    ),
    "ya pasó por la cola de revisión": (
        "Ya se propuso en una corrida anterior y está en el historial de "
        "decisiones. No es un descarte por calidad: es que no es novedad."
    ),
    "ya está en el maestro": (
        "Ya está publicada en la base de datos del Ministerio."
    ),
    "repetido en esta corrida": (
        "La misma convocatoria apareció dos veces en la misma corrida, "
        "normalmente porque dos fuentes distintas la listan."
    ),
    "duplicado difuso": (
        "Otra convocatoria del mismo año y el mismo sitio con un nombre casi "
        "idéntico. Se queda la primera."
    ),
    "sin nombre": (
        "La extracción no consiguió un título. Sin nombre no hay nada que "
        "revisar ni con qué deduplicar."
    ),
}

# Las familias que significan «no hay novedad», frente a las que significan
# «esto no servía». La diferencia es la que hace que el 92% deje de asustar.
SIN_NOVEDAD = (
    "ya pasó por la cola de revisión",
    "ya está en el maestro",
    "repetido en esta corrida",
    "duplicado difuso",
)


def familia(motivo: str) -> str:
    """El motivo sin los datos variables, para poder agruparlo."""
    if motivo.startswith("duplicado de"):
        return "duplicado difuso"
    # «ya está en el maestro (sin año para distinguir edición)»: sin esto se
    # contaba como «no servía» y no salía entre las ya conocidas.
    if motivo.startswith("ya está en el maestro"):
        return "ya está en el maestro"
    return motivo


def explicacion(fam: str) -> str:
    return EXPLICACIONES.get(fam, "")


def resumen(descartes: list[tuple[str, str]]) -> list[dict]:
    """[(nombre, motivo)] -> familias ordenadas de más a menos frecuente.

    Devuelve también el porcentaje sobre el total de descartes, que es la cifra
    por la que se pregunta primero.
    """
    cuenta = Counter(familia(m) for _, m in descartes)
    total = sum(cuenta.values())
    return [
        {
            "motivo": fam,
            "cuantos": n,
            "porcentaje": round(100 * n / total, 1) if total else 0.0,
            "es_novedad": fam not in SIN_NOVEDAD,
            "explicacion": explicacion(fam),
        }
        for fam, n in cuenta.most_common()
    ]
