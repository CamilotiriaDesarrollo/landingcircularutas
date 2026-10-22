"""El Excel de cola: lo único que el revisor necesita abrir.

Dos decisiones de diseño que vienen del plan:

- **Las mismas columnas del maestro, en el mismo orden**, leídas del propio
  maestro en cada corrida. Si el equipo añade una columna allá, aquí aparece
  sola. Aprobar una fila es copiarla y pegarla.
- **El maestro no se toca.** Esto es un archivo nuevo por corrida. El maestro
  tiene tablas con rangos descuadrados, una validación `#REF!` rota y
  comentarios con tareas asignadas: escribir ahí en la fase de detección es
  pedir una corrupción.

`revisor` y `fecha_decision` son obligatorias para aprobar: sin ellas no hay
trazabilidad de quién autorizó publicar, que es lo que exige DI-GSI-010.
"""

from __future__ import annotations

from datetime import date
from pathlib import Path

from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.datavalidation import DataValidation

from .. import config, maestro
from ..modelo import Candidato
from ..normalizar.texto import clave
from . import cobertura as mod_cobertura
from . import descartes as mod_descartes

# Las hojas de informe. Ninguna es hoja de cola: `publicar.leer_cola` solo lee
# las dos hojas del maestro, así que nada de lo que se escriba aquí puede
# acabar insertado en la base.
HOJA_DESCARTES = "Por qué se descartó"
HOJA_COBERTURA = "Qué aportó cada fuente"

# Color por estado de fuente. Sirve para recorrer la hoja de un vistazo: lo
# rojo es trabajo pendiente, lo verde es lo que está funcionando.
_COLOR_ESTADO = {
    "error": "F8D7DA",
    "sin resultados": "F8D7DA",
    "no consultada": "FFF3CD",
    "desactivada": "E9ECEF",
    "sin novedad": "FFFFFF",
    "sin cambios": "F1F3F5",
    "aporta": "D4EDDA",
}

# Columnas de control que el scraper añade al final. El revisor solo escribe
# en las tres primeras.
COLUMNAS_CONTROL = (
    "estado_revision",
    "revisor",
    "fecha_decision",
    "hoja_destino",
    "fuente",
    "fuente_url",
    "fecha_deteccion",
    "via",
    "confianza",
    "campos_faltantes",
    "nota_scraper",
    "hash",
)

ESTADOS_REVISION = "pendiente,aprobada,rechazada"

# Encabezado del maestro (normalizado) -> atributo del candidato.
_MAPA = {
    "nombre": "nombre",
    "descripcion (100 a 150 palabras)": "descripcion",
    "idioma": "idioma",
    "pais": "pais",
    "ciudad": "ciudad",
    "region geografica": "region",
    "tipo": "tipo",
    "tipo de evento": "tipo",
    "cantidad de becas": "cantidad",
    "fecha apertura": "fecha_apertura",
    "fecha limite": "fecha_limite",
    "fecha limite inscripcion": "fecha_limite",
    "fecha inicio evento": "fecha_inicio",
    "fecha fin evento": "fecha_fin",
    "disciplina": "disciplina",
    "organizador": "organizador",
    "modalidad": "modalidad",
    "duracion del programa": "duracion",
    "enfoque diferencial": "enfoque",
    "pagina web": "url_web",
    "página web": "url_web",
    "enlace de inscripcion": "url_inscripcion",
    "sector": "sector",
    "edicion": "edicion",
    "frecuencia": "frecuencia",
}

# Columnas calculadas por fórmula en el maestro: aquí se escribe el valor, no
# la fórmula, para no arrastrar dependencias de TODAY() a un archivo de cola.
_ESTADO = ("estado actual de las inscripciones", "estado actual del evento", "estado automatico")
_VERIFICADO = ("se verifico",)


def estado_de(c: Candidato, hoy: date) -> str:
    """Mismo vocabulario que las fórmulas del maestro, calculado en Python."""
    referencia = c.fecha_limite or c.fecha_inicio
    if not referencia:
        return "Sin fecha"
    if referencia < hoy:
        return "Finalizado"
    if referencia == hoy:
        return "En curso"
    return "Próximo"


def _valor(c: Candidato, encabezado: str, hoy: date) -> object:
    k = clave(encabezado)
    if k in _ESTADO:
        return estado_de(c, hoy)
    if k in _VERIFICADO:
        return "No"
    atributo = _MAPA.get(k)
    if not atributo:
        return ""
    valor = getattr(c, atributo, "")
    return valor if valor is not None else ""


def _control(c: Candidato, columna: str, corrida: str, hoy: date) -> object:
    return {
        "estado_revision": "pendiente",
        "revisor": "",
        "fecha_decision": "",
        "hoja_destino": c.hoja_destino,
        "fuente": c.fuente,
        "fuente_url": c.url_origen,
        "fecha_deteccion": hoy,
        "via": c.via,
        "confianza": c.confianza,
        "campos_faltantes": ", ".join(c.campos_faltantes),
        "nota_scraper": c.nota
        or f"nivel {c.nivel}; disparó «{c.palabra_disparo}»",
        "hash": c.hash,
    }[columna]


def escribir(
    candidatos: list[Candidato],
    destino: Path,
    *,
    corrida: str,
    hoy: date | None = None,
    ruta_maestro: Path | None = None,
    descartes: list[tuple[str, str, str]] | None = None,
    cobertura: list | None = None,
) -> Path:
    """`descartes` son (fuente, nombre, motivo): van a su propia hoja de informe.

    El revisor abre este archivo y ve 60 filas de 843 items. Sin el desglose
    al lado no tiene forma de saber si las otras 783 se perdieron o se
    descartaron a conciencia, y es la primera pregunta que hace.

    `cobertura` son las `FilaFuente` de `salida.cobertura.construir()`: qué
    aportó cada fuente del catálogo. Contesta la segunda pregunta, que es de
    dónde están saliendo las convocatorias y qué fuentes no sirven para nada.
    """
    hoy = hoy or config.hoy()
    destino.parent.mkdir(parents=True, exist_ok=True)

    libro = Workbook()
    libro.remove(libro.active)

    por_hoja: dict[str, list[Candidato]] = {}
    for c in candidatos:
        por_hoja.setdefault(c.hoja_destino or config.HOJA_MOVILIDAD, []).append(c)

    # Siempre las dos hojas, aunque una venga vacía: un archivo con una hoja
    # menos parece un error de la herramienta y no "no hubo novedades aquí".
    for hoja in (config.HOJA_MOVILIDAD, config.HOJA_CIRCULACION):
        por_hoja.setdefault(hoja, [])

    for hoja, filas in por_hoja.items():
        cols = maestro.encabezados(hoja, ruta_maestro) + list(COLUMNAS_CONTROL)
        # Excel no admite estos caracteres en el nombre de hoja (CirculaciónInt.
        # termina en punto, que sí admite, pero el límite son 31 caracteres).
        ws = libro.create_sheet(hoja[:31])
        ws.append(cols)

        for celda in ws[1]:
            celda.font = Font(bold=True)
            celda.alignment = Alignment(vertical="center", wrap_text=True)
            celda.fill = PatternFill("solid", fgColor="E8E3F5")
        ws.freeze_panes = "B2"

        for c in filas:
            ws.append(
                [
                    _control(c, col, corrida, hoy)
                    if col in COLUMNAS_CONTROL
                    else _valor(c, col, hoy)
                    for col in cols
                ]
            )

        i_estado = cols.index("estado_revision") + 1
        validacion = DataValidation(
            type="list",
            formula1=f'"{ESTADOS_REVISION}"',
            allow_blank=False,
            showDropDown=False,
            error="Solo: pendiente, aprobada o rechazada.",
            errorTitle="Valor no permitido",
            prompt="Marca aprobada o rechazada, y escribe tu nombre en «revisor».",
            promptTitle="Decisión de revisión",
        )
        ws.add_data_validation(validacion)
        letra = get_column_letter(i_estado)
        validacion.add(f"{letra}2:{letra}{max(ws.max_row, 2) + 200}")

        for i, col in enumerate(cols, start=1):
            ancho = 46 if clave(col) in ("nombre", "descripcion (100 a 150 palabras)") else 18
            ws.column_dimensions[get_column_letter(i)].width = ancho

    _hoja_cobertura(libro, cobertura or [], corrida)
    _hoja_descartes(libro, descartes or [], corrida)
    _hoja_metadatos(libro, corrida, hoy, ruta_maestro)

    libro.save(destino)
    return destino


def _hoja_cobertura(libro, filas: list, corrida: str) -> None:
    """Una fila por fuente del catálogo, las no consultadas incluidas.

    Van primero las que hay que mirar —error, sin resultados, no
    consultada— y al final las que aportan: la hoja existe para encontrar lo
    que está roto, no para celebrar lo que funciona.
    """
    ws = libro.create_sheet(HOJA_COBERTURA[:31])
    titulo = Font(bold=True, size=12)
    cabecera = Font(bold=True)

    if not filas:
        ws["A1"] = f"Corrida {corrida}: sin datos de cobertura."
        ws["A1"].font = titulo
        ws.column_dimensions["A"].width = 60
        return

    r = mod_cobertura.resumen(filas)
    ws["A1"] = f"Qué aportó cada fuente · corrida {corrida}"
    ws["A1"].font = titulo
    ws["A2"] = (
        f"{r['configuradas']} fuentes en el catálogo · {r['consultadas']} se "
        f"consultaron · {r['trajeron_items']} devolvieron algo · "
        f"{r['aportaron']} "
        f"{'produjo' if r['aportaron'] == 1 else 'produjeron'} "
        "convocatorias nuevas."
    )
    ws["A2"].alignment = Alignment(wrap_text=True, vertical="top")
    ws.merge_cells("A2:E2")
    ws["A3"] = (
        "Ordenadas por lo que hay que atender: primero las que fallan, al "
        "final las que funcionan. Una fuente con varias corridas sin aportar "
        "suele tener el selector o la URL rotos."
    )
    ws["A3"].alignment = Alignment(wrap_text=True, vertical="top")
    ws.merge_cells("A3:E3")
    ws.row_dimensions[3].height = 30

    ws.append([])
    ws.append(["Estado", "Fuentes", "Qué significa"])
    for celda in ws[ws.max_row]:
        celda.font = cabecera
        celda.fill = PatternFill("solid", fgColor="E8E3F5")
    for estado in mod_cobertura.ORDEN:
        if not r.get(estado):
            continue
        ws.append([estado, r[estado], mod_cobertura.SIGNIFICADO[estado]])
        ws.cell(row=ws.max_row, column=1).fill = PatternFill(
            "solid", fgColor=_COLOR_ESTADO[estado]
        )
        ws.cell(row=ws.max_row, column=3).alignment = Alignment(
            wrap_text=True, vertical="top"
        )

    ws.append([])
    fila_detalle = ws.max_row + 1
    ws.append([
        "Fuente", "Nivel", "Dominio", "Estado", "Detalle", "Items", "Nuevas",
        "Descartadas", "Vía", "Corridas sin aportar", "URL que se consulta",
    ])
    for celda in ws[ws.max_row]:
        celda.font = cabecera
        celda.fill = PatternFill("solid", fgColor="E8E3F5")

    for f in filas:
        ws.append([
            f.id, f.nivel, f.dominio, f.estado, f.detalle,
            f.encontrados, f.nuevos, f.descartados, f.via,
            f.corridas_sin_aportar, f.url_consultada,
        ])
        ws.cell(row=ws.max_row, column=4).fill = PatternFill(
            "solid", fgColor=_COLOR_ESTADO.get(f.estado, "FFFFFF")
        )

    ws.freeze_panes = f"A{fila_detalle + 1}"
    ws.auto_filter.ref = f"A{fila_detalle}:K{ws.max_row}"
    for letra, ancho in (
        ("A", 34), ("B", 7), ("C", 30), ("D", 16), ("E", 46), ("F", 8),
        ("G", 8), ("H", 12), ("I", 10), ("J", 20), ("K", 60),
    ):
        ws.column_dimensions[letra].width = ancho


def _hoja_descartes(libro, filas: list[tuple[str, str, str]], corrida: str) -> None:
    """Resumen por motivo arriba, el detalle completo debajo.

    El detalle va entero y no una muestra: la hoja existe para que alguien
    pueda buscar una convocatoria concreta que esperaba ver y no vio, y una
    muestra no responde esa pregunta.
    """
    ws = libro.create_sheet(HOJA_DESCARTES[:31])
    titulo = Font(bold=True, size=12)
    cabecera = Font(bold=True)
    relleno = PatternFill("solid", fgColor="E8E3F5")

    if not filas:
        ws["A1"] = f"Corrida {corrida}: no se descartó nada."
        ws["A1"].font = titulo
        ws.column_dimensions["A"].width = 60
        return

    resumen = mod_descartes.resumen([(n, m) for _, n, m in filas])
    sin_novedad = sum(m["cuantos"] for m in resumen if not m["es_novedad"])

    ws["A1"] = f"Por qué se descartó · corrida {corrida}"
    ws["A1"].font = titulo
    ws["A2"] = (
        f"{len(filas)} items descartados: {sin_novedad} ya se conocían de "
        f"antes y {len(filas) - sin_novedad} no eran convocatorias o estaban "
        "vencidas. Los filtros se aplican en orden, así que un item que cae "
        "en el primero no se cuenta en los siguientes."
    )
    ws["A2"].alignment = Alignment(wrap_text=True, vertical="top")
    ws.merge_cells("A2:E2")
    ws.row_dimensions[2].height = 46

    ws.append([])
    ws.append(["Motivo", "Cuántos", "% de descartes", "Tipo", "Qué significa"])
    for celda in ws[ws.max_row]:
        celda.font = cabecera
        celda.fill = relleno
    for m in resumen:
        ws.append([
            m["motivo"],
            m["cuantos"],
            # Redondeado: el porcentaje viene ya con un decimal, y dividir
            # entre 100 deja un 0.05400000000000001 que se ve en la barra de
            # fórmulas aunque la celda muestre 5,4 %.
            round(m["porcentaje"] / 100, 4),
            "no servía" if m["es_novedad"] else "ya se conocía",
            m["explicacion"],
        ])
        ws.cell(row=ws.max_row, column=3).number_format = "0.0%"
        ws.cell(row=ws.max_row, column=5).alignment = Alignment(wrap_text=True, vertical="top")

    ws.append([])
    ws.append(["Detalle", "", "", "", ""])
    ws.cell(row=ws.max_row, column=1).font = titulo
    fila_detalle = ws.max_row + 1
    ws.append(["Fuente", "Nombre", "Motivo", "Tipo", ""])
    for celda in ws[ws.max_row]:
        celda.font = cabecera
        celda.fill = relleno

    for fuente, nombre, motivo in filas:
        fam = mod_descartes.familia(motivo)
        ws.append([
            fuente,
            nombre,
            motivo,
            "no servía" if fam not in mod_descartes.SIN_NOVEDAD else "ya se conocía",
        ])

    # Congelar bajo la cabecera del detalle, que es lo que se recorre.
    ws.freeze_panes = f"A{fila_detalle + 1}"
    ws.auto_filter.ref = f"A{fila_detalle}:D{ws.max_row}"
    for letra, ancho in (("A", 28), ("B", 70), ("C", 52), ("D", 14), ("E", 58)):
        ws.column_dimensions[letra].width = ancho


def _hoja_metadatos(libro, corrida: str, hoy: date, ruta_maestro: Path | None) -> None:
    """Deja en el archivo de qué maestro salió esta cola.

    `publicar` compara ese hash: si el maestro cambió entre la detección y la
    aprobación, insertar estas filas podría duplicar lo que alguien ya añadió
    a mano mientras tanto.
    """
    from ..publicar import HOJA_META, hash_archivo

    ruta = ruta_maestro or config.MAESTRO
    ws = libro.create_sheet(HOJA_META)
    ws.sheet_state = "hidden"
    for clave_meta, valor in (
        ("corrida", corrida),
        ("fecha", hoy.isoformat()),
        ("maestro", str(ruta)),
        ("hash_maestro", hash_archivo(ruta) if ruta.exists() else ""),
        ("zona", str(config.ZONA)),
    ):
        ws.append([clave_meta, valor])
