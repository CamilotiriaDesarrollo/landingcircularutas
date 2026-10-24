"""Reporte de corrida: `reporte.md` para leer, `reporte.json` para medir.

El reporte no es decoración: es donde se ve que una fuente dejó de entregar
(selector roto), qué se descartó y por qué, y de dónde sale la métrica de
precisión. Una corrida sin reporte es una corrida que nadie puede auditar.
"""

from __future__ import annotations

import json
from dataclasses import asdict
from datetime import date
from pathlib import Path

from .. import config
from . import cobertura as mod_cobertura
from . import descartes as mod_descartes


def _tabla(filas: list[list[str]], cabecera: list[str]) -> list[str]:
    lineas = ["| " + " | ".join(cabecera) + " |",
              "|" + "|".join("---" for _ in cabecera) + "|"]
    for f in filas:
        lineas.append("| " + " | ".join(str(c) for c in f) + " |")
    return lineas


def escribir(
    resultados: list,
    *,
    carpeta: Path,
    corrida: str,
    hoy: date,
    estado_corrida,
    ruta_excel: Path | None,
    duracion_s: float,
    cobertura: list | None = None,
) -> tuple[Path, Path]:
    carpeta.mkdir(parents=True, exist_ok=True)

    total_nuevos = sum(len(r.nuevos) for r in resultados)
    total_encontrados = sum(r.encontrados for r in resultados)
    total_descartados = sum(len(r.descartados) for r in resultados)
    con_error = [r for r in resultados if r.error]
    sin_cambios = [r for r in resultados if r.sin_cambios]
    recortados = [r for r in resultados if r.recortado]

    para_revisar = [
        fid
        for fid, salud in estado_corrida.fuentes.items()
        if salud.para_revisar
    ]

    pares_descarte = [(n, m) for r in resultados for n, m in r.descartados]
    por_motivo = mod_descartes.resumen(pares_descarte)
    # Lo que se descartó por no servir, separado de lo que se descartó por no
    # ser nuevo. Son las dos cifras que hay que mirar: la primera dice si el
    # filtro acierta, la segunda solo dice que la fuente no ha cambiado.
    sin_novedad = sum(m["cuantos"] for m in por_motivo if not m["es_novedad"])

    datos = {
        "corrida": corrida,
        "fecha": hoy.isoformat(),
        "zona": str(config.ZONA),
        "duracion_segundos": round(duracion_s, 1),
        "excel": str(ruta_excel) if ruta_excel else "",
        "totales": {
            "fuentes_consultadas": len(resultados),
            "items_encontrados": total_encontrados,
            "nuevos": total_nuevos,
            "descartados": total_descartados,
            "con_error": len(con_error),
            "sin_cambios": len(sin_cambios),
            "descartados_sin_novedad": sin_novedad,
            "descartados_no_servian": total_descartados - sin_novedad,
        },
        "descartes_por_motivo": por_motivo,
        # Cobertura del catálogo entero. `fuentes` de abajo solo lista las que
        # se consultaron; esto dice cuántas quedaron fuera y por qué.
        "cobertura": mod_cobertura.resumen(cobertura) if cobertura else None,
        "fuentes_para_revisar": para_revisar,
        "fuentes": [
            {
                "id": r.fuente_id,
                "via": r.via,
                "encontrados": r.encontrados,
                "nuevos": len(r.nuevos),
                "descartados": len(r.descartados),
                "recortado": r.recortado,
                "error": r.error,
                "sin_cambios": r.sin_cambios,
                # Sin estos dos, un reporte guardado no podía explicar por qué
                # una fuente dio cero ni cuántas de sus páginas fallaron, y la
                # hoja de fuentes tenía que adivinarlo al regenerarse.
                "nota": getattr(r, "nota", ""),
                "paginas_fallidas": getattr(r, "paginas_fallidas", 0),
            }
            for r in resultados
        ],
        "descartes": [
            {"fuente": r.fuente_id, "nombre": nombre, "motivo": motivo}
            for r in resultados
            for nombre, motivo in r.descartados
        ],
        "nuevos": [
            {
                "hash": c.hash,
                "nombre": c.nombre,
                "fuente": c.fuente,
                "hoja": c.hoja_destino,
                "pais": c.pais,
                "fecha_limite": c.fecha_limite.isoformat() if c.fecha_limite else "",
                "confianza": c.confianza,
                "url": c.url_web,
            }
            for r in resultados
            for c in r.nuevos
        ],
    }

    ruta_json = carpeta / "reporte.json"
    ruta_json.write_text(
        json.dumps(datos, ensure_ascii=False, indent=2), encoding="utf-8"
    )

    md: list[str] = [
        f"# Corrida {corrida}",
        "",
        f"- Fecha: {hoy.isoformat()} ({config.ZONA})",
        f"- Duración: {datos['duracion_segundos']} s",
        f"- Fuentes consultadas: {len(resultados)}",
        f"- Items encontrados: {total_encontrados}",
        f"- **Nuevos para revisar: {total_nuevos}**",
        f"- Descartados: {total_descartados}",
        f"- Con error: {len(con_error)} · Sin cambios (304): {len(sin_cambios)}",
    ]
    if ruta_excel:
        md.append(f"- Excel de cola: `{ruta_excel.name}`")
    md.append("")

    if cobertura:
        c = mod_cobertura.resumen(cobertura)
        md += [
            "## Fuentes",
            "",
            f"De las {c['configuradas']} fuentes del catálogo, "
            f"**{c['a_mano']} hay que consultarlas a mano** y "
            f"{c['configuradas'] - c['a_mano']} las cubre el sistema. "
            "La lista completa y filtrable, con el enlace de cada una, está en "
            "la hoja «Fuentes» del Excel de cola.",
            "",
        ]
        md += _tabla(
            [
                [g, c["grupos"][g], mod_cobertura.SIGNIFICADO_GRUPO[g]]
                for g in mod_cobertura.GRUPOS
            ],
            ["Estado", "Fuentes", "Qué hacer"],
        )
        md.append("")
        sin_acceso = [f for f in cobertura if f.grupo == mod_cobertura.ACCESO_NO]
        if sin_acceso:
            md += [
                f"### No se pudo acceder ({len(sin_acceso)})",
                "",
                "Las que más conviene mirar a mano. Una caída de «primera vez» "
                "suele ser pasajera y el sistema la reintenta sola.",
                "",
            ]
            md += _tabla(
                [
                    [f.nombre, f.novedad[:110], f.enlace or "—"]
                    for f in sin_acceso
                ],
                ["Fuente", "Novedad", "Enlace"],
            )
            md.append("")

    if por_motivo:
        md += [
            "## Por qué se descartó",
            "",
            f"De {total_encontrados} items encontrados se descartaron "
            f"{total_descartados}. De esos, {sin_novedad} ya se conocían (no "
            f"son descartes por calidad) y {total_descartados - sin_novedad} "
            "no eran convocatorias o estaban vencidas.",
            "",
            "Los filtros se aplican en orden, así que un item que cae en el "
            "primero nunca se cuenta en los siguientes.",
            "",
        ]
        md += _tabla(
            [
                [
                    m["motivo"],
                    m["cuantos"],
                    f"{m['porcentaje']}%",
                    "no servía" if m["es_novedad"] else "ya se conocía",
                    m["explicacion"],
                ]
                for m in por_motivo
            ],
            ["Motivo", "Cuántos", "% de descartes", "Tipo", "Qué significa"],
        )
        md.append("")

    if para_revisar:
        md += [
            "## Fuentes para revisar",
            "",
            f"Sin un solo resultado en {config.FALLOS_PARA_REVISAR} corridas "
            "seguidas: probablemente el selector o la URL cambiaron.",
            "",
        ]
        md += [f"- `{fid}`" for fid in para_revisar]
        md.append("")

    if recortados:
        md += ["## Recortes", "",
               f"Tope de {config.MAX_CANDIDATOS_POR_FUENTE} candidatos por fuente:", ""]
        md += [f"- `{r.fuente_id}`: {r.recortado} candidatos no reportados" for r in recortados]
        md.append("")

    md += ["## Por fuente", ""]
    md += _tabla(
        [
            [
                f"`{r.fuente_id}`",
                r.via or "—",
                r.encontrados,
                len(r.nuevos),
                len(r.descartados),
                r.error or ("sin cambios" if r.sin_cambios else "—"),
            ]
            for r in sorted(resultados, key=lambda x: -len(x.nuevos))
        ],
        ["Fuente", "Vía", "Encontrados", "Nuevos", "Descartados", "Nota"],
    )
    md.append("")

    if total_nuevos:
        md += ["## Nuevos", ""]
        md += _tabla(
            [
                [
                    c.nombre[:70],
                    c.pais or "—",
                    c.fecha_limite.isoformat() if c.fecha_limite else "—",
                    c.confianza,
                    f"`{c.fuente}`",
                ]
                for r in resultados
                for c in r.nuevos
            ],
            ["Nombre", "País", "Fecha límite", "Confianza", "Fuente"],
        )
        md.append("")

    if con_error:
        md += ["## Errores", ""]
        md += [f"- `{r.fuente_id}`: {r.error}" for r in con_error]
        md.append("")

    ruta_md = carpeta / "reporte.md"
    ruta_md.write_text("\n".join(md), encoding="utf-8")
    return ruta_md, ruta_json
