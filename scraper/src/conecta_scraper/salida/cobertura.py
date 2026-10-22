"""Qué aportó cada fuente del catálogo, incluidas las que no se consultaron.

El reporte de corrida solo habla de las fuentes que se llegaron a pedir. En la
corrida 2026-10-22_1209 eso eran 138 de 210: las otras 72 no aparecían en
ningún sitio, así que una fuente podía llevar meses sin consultarse —porque el
sondeo la marcó `no_vigilable` o no supo clasificarla— sin que nadie lo notara.

La pregunta que contesta esta hoja es la que hace el equipo: *¿de qué fuentes
están saliendo oportunidades de verdad?* En esa corrida la respuesta era una
sola de las 210. Eso no se veía en ninguna parte.

Por eso se parte del catálogo completo y no de los resultados: las fuentes que
faltan son justo las que hay que mirar.
"""

from __future__ import annotations

from dataclasses import dataclass

from ..red import explicar_fallo

# Orden de la hoja: lo accionable arriba. Una fuente que falla es trabajo
# pendiente; una que aporta solo es una confirmación, y puede quedar al final.
ORDEN = (
    "error",
    "sin resultados",
    "no consultada",
    "desactivada",
    "sin novedad",
    "sin cambios",
    "aporta",
)

# Qué significa cada estado, para la leyenda de la hoja.
SIGNIFICADO = {
    "aporta": "Trajo convocatorias nuevas para revisar.",
    "sin novedad": (
        "Respondió y trajo items, pero ninguno pasó los filtros: o eran "
        "noticias, o ya se conocían, o estaban vencidos."
    ),
    "sin cambios": (
        "El sitio contestó que no ha cambiado desde la corrida anterior "
        "(HTTP 304), o —en las fuentes de sitemap— no hay páginas nuevas que "
        "descargar. No se pidió nada, y es correcto."
    ),
    "sin resultados": (
        "Respondió sin error pero no devolvió ni un item. Suele significar "
        "que el selector o la URL cambiaron en el sitio."
    ),
    "error": "No se pudo consultar: error de red, certificado o HTTP.",
    "no consultada": (
        "No entra en la corrida: el sondeo no encontró por dónde extraer "
        "(redes sociales, formularios, sitios que bloquean)."
    ),
    "desactivada": "Apagada a mano en el catálogo.",
}


@dataclass
class FilaFuente:
    id: str
    nivel: str
    dominio: str
    estado: str
    detalle: str
    encontrados: int
    nuevos: int
    descartados: int
    via: str
    corridas_sin_aportar: int
    url_consultada: str

    @property
    def peso(self) -> int:
        return ORDEN.index(self.estado) if self.estado in ORDEN else len(ORDEN)


def construir(todas, resultados, estado) -> list[FilaFuente]:
    """Una fila por fuente del catálogo, consultada o no.

    `todas` es `registro.cargar_todas()` —el catálogo entero—, no la lista
    filtrada que recibe la corrida: ahí está la diferencia entre las 210 y
    las 138, que es el dato que se busca.
    """
    por_id = {r.fuente_id: r for r in resultados}
    filas: list[FilaFuente] = []

    for f in todas:
        r = por_id.get(f.id)
        salud = estado.fuentes.get(f.id) if estado else None
        sin_aportar = salud.corridas_sin_resultados if salud else 0

        if r is None:
            if not f.activa:
                est, det = "desactivada", f.motivo or "apagada en el catálogo"
            else:
                est = "no consultada"
                # Traducido: el motivo guardado puede ser un volcado de
                # excepción con host, puerto y `_ssl.c:1010`. El texto crudo
                # sigue en el YAML y en reporte.json; la celda es para leerla.
                det = explicar_fallo(f.motivo) or f"el sondeo la clasificó «{f.acceso}»"
            filas.append(
                FilaFuente(f.id, f.nivel, f.dominio, est, det, 0, 0, 0, "",
                           sin_aportar, "")
            )
            continue

        nuevos, desc = len(r.nuevos), len(r.descartados)
        if r.error:
            est, det = "error", explicar_fallo(r.error)
        elif r.sin_cambios:
            est = "sin cambios"
            det = (
                "ninguna página nueva en el sitemap"
                if (getattr(r, "via", "") or "").startswith("sitemap")
                else "el sitio respondió 304"
            )
        elif r.encontrados == 0:
            est = "sin resultados"
            # Si la fuente sabe explicar su cero, manda su explicación: «5
            # corridas sin devolver nada» sobre un sitemap que abre bien y
            # solo carece de URLs recientes sonaba a fuente rota.
            det = getattr(r, "nota", "") or (
                f"{sin_aportar} corridas seguidas sin devolver nada"
                if sin_aportar else "no devolvió ningún item"
            )
        elif nuevos:
            est, det = "aporta", f"{nuevos} nuevas de {r.encontrados} items"
        else:
            est = "sin novedad"
            det = f"{r.encontrados} items, los {desc} descartados"
        # Páginas de un sitemap que no contestaron: la fuente abrió, pero si
        # pierde una parte de sus páginas el resultado está incompleto, y
        # conviene que se vea en vez de quedar escondido tras «aporta».
        fallidas = getattr(r, "paginas_fallidas", 0)
        if fallidas and est in ("aporta", "sin novedad"):
            det += f" · {fallidas} páginas no respondieron"

        filas.append(
            FilaFuente(f.id, f.nivel, f.dominio, est, det, r.encontrados,
                       nuevos, desc, r.via, sin_aportar, f.objetivo)
        )

    filas.sort(key=lambda x: (x.peso, -x.encontrados, x.id))
    return filas


def resumen(filas: list[FilaFuente]) -> dict[str, int]:
    """Las cifras de cabecera, en el orden en que se leen."""
    cuenta = {e: sum(1 for f in filas if f.estado == e) for e in ORDEN}
    return {
        "configuradas": len(filas),
        "consultadas": sum(
            1 for f in filas if f.estado not in ("no consultada", "desactivada")
        ),
        "aportaron": cuenta["aporta"],
        "trajeron_items": sum(1 for f in filas if f.encontrados > 0),
        **cuenta,
    }
