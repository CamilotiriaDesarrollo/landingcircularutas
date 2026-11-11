"""El Excel de cola: lo único que el revisor necesita abrir.

Dos decisiones de diseño que vienen del plan:

- **Las columnas del maestro**, leídas del propio maestro en cada corrida. Si
  el equipo añade una columna allá, aquí aparece sola. Las dos hojas del
  maestro van juntas en NUEVAS, y `hoja_destino` dice a cuál va cada fila.
- **El maestro no se toca.** Esto es un archivo nuevo por corrida. El maestro
  tiene tablas con rangos descuadrados, una validación `#REF!` rota y
  comentarios con tareas asignadas: escribir ahí en la fase de detección es
  pedir una corrupción.

`revisor` y `fecha_decision` son obligatorias para aprobar: sin ellas no hay
trazabilidad de quién autorizó publicar, que es lo que exige DI-GSI-010.
"""

from __future__ import annotations

import textwrap
from datetime import date
from pathlib import Path

from openpyxl import Workbook
from openpyxl.comments import Comment
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.datavalidation import DataValidation
from openpyxl.worksheet.properties import PageSetupProperties

from .. import config, decisiones, maestro
from ..modelo import Candidato
from ..normalizar.texto import clave
from . import cobertura as mod_cobertura
from . import descartes as mod_descartes

# La única hoja de cola: lo nuevo de esta corrida, vaya a la hoja del maestro
# que vaya.
HOJA_NUEVAS = "NUEVAS"

# Las hojas de informe. Ninguna es hoja de cola: `publicar.leer_cola` solo lee
# NUEVAS, así que nada de lo que se escriba aquí puede acabar insertado en la
# base.
HOJA_PASADAS = "PASADAS"
HOJA_DESCARTES = "Por qué se descartó"
HOJA_COBERTURA = "Fuentes"

# Columnas del maestro que rellena `publicar` al insertar, no el revisor.
_SOLO_MAESTRO = ("fecha_registro", "origen")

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
        # `publicar` enruta cada fila por esta celda: vacía no iría a ninguna
        # parte. Sin hoja, el candidato es de Movilidad, como siempre fue.
        "hoja_destino": c.hoja_destino or config.HOJA_MOVILIDAD,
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
    ruta_decisiones: Path | None = None,
) -> Path:
    """`descartes` son (fuente, nombre, motivo): van a su propia hoja de informe.

    El revisor abre este archivo y ve 60 filas de 843 items. Sin el desglose
    al lado no tiene forma de saber si las otras 783 se perdieron o se
    descartaron a conciencia, y es la primera pregunta que hace. Los que ya se
    conocían van además en PASADAS, cruzados con `decisiones.jsonl`.

    `cobertura` son las `FilaFuente` de `salida.cobertura.construir()`: qué
    aportó cada fuente del catálogo. Contesta la segunda pregunta, que es de
    dónde están saliendo las convocatorias y qué fuentes no sirven para nada.
    """
    hoy = hoy or config.hoy()
    destino.parent.mkdir(parents=True, exist_ok=True)

    libro = Workbook()
    libro.remove(libro.active)

    cols, propias = _columnas_nuevas(ruta_maestro)
    # Primero las de Movilidad y luego las de Circulación, como cuando cada
    # una tenía su hoja: `sorted` es estable y respeta el orden de las fuentes.
    orden = {config.HOJA_MOVILIDAD: 0, config.HOJA_CIRCULACION: 1}
    filas = []
    for c in sorted(candidatos,
                    key=lambda c: orden.get(c.hoja_destino or config.HOJA_MOVILIDAD, 2)):
        hoja = c.hoja_destino or config.HOJA_MOVILIDAD
        suyas = propias.get(hoja, set())
        filas.append((hoja, [
            _control(c, col, corrida, hoy) if col in COLUMNAS_CONTROL
            else _valor(c, col, hoy) if clave(col) in suyas
            else None
            for col in cols
        ]))
    _hoja_nuevas(libro, cols, propias, filas)

    _hoja_pasadas(libro, descartes or [], corrida, decisiones.leer(ruta_decisiones))
    _hoja_cobertura(libro, cobertura or [], corrida)
    _hoja_descartes(libro, descartes or [], corrida)
    _hoja_metadatos(libro, corrida, hoy, ruta_maestro)

    libro.save(destino)
    return destino


def _columnas_nuevas(ruta_maestro: Path | None = None) -> tuple[list[str], dict[str, set[str]]]:
    """Las columnas de NUEVAS y, por hoja del maestro, las `clave` que son suyas.

    Las dos hojas del maestro en una sola tabla: primero las columnas de
    Movilidad, en su orden, y luego las que solo tiene Circulación. Las que se
    llaman igual sin contar tildes, mayúsculas ni espacios («Página Web» y
    «Pagina Web») son una sola columna. `publicar` deshace el cruce con la
    misma regla: busca cada encabezado del maestro por su `clave`.
    """
    columnas: list[str] = []
    vistas: set[str] = set()
    propias: dict[str, set[str]] = {}
    for hoja in (config.HOJA_MOVILIDAD, config.HOJA_CIRCULACION):
        propias[hoja] = set()
        for encabezado in maestro.encabezados(hoja, ruta_maestro):
            k = clave(encabezado)
            if k in _SOLO_MAESTRO:
                continue
            propias[hoja].add(k)
            if k not in vistas:
                vistas.add(k)
                columnas.append(encabezado)
    return columnas + list(COLUMNAS_CONTROL), propias


def _hoja_nuevas(
    libro, cols: list[str], propias: dict[str, set[str]], filas: list[tuple[str, list]]
) -> None:
    """La cola: una fila por convocatoria nueva, con su hoja destino en `hoja_destino`.

    Antes había una hoja por hoja del maestro, y la de Circulación salía casi
    siempre con una o dos filas: una pestaña más que abrir para nada. `filas`
    son (hoja destino, valores en el orden de `cols`).

    Las celdas de una columna que no existe en la hoja destino de la fila van
    en gris: ahí no hay nada que llenar y `publicar` no las lee.
    """
    ws = libro.create_sheet(HOJA_NUEVAS)
    ws.sheet_properties.tabColor = "00843D"
    ws.append(cols)

    for celda in ws[1]:
        celda.font = Font(bold=True)
        celda.alignment = Alignment(vertical="center", wrap_text=True)
        celda.fill = PatternFill("solid", fgColor="E8E3F5")
    ws.freeze_panes = "B2"

    gris = PatternFill("solid", fgColor="EDEDED")
    ajenas = [i for i, col in enumerate(cols, start=1) if col not in COLUMNAS_CONTROL]
    for hoja, valores in filas:
        ws.append(valores)
        suyas = propias.get(hoja, set())
        for i in ajenas:
            if clave(cols[i - 1]) not in suyas:
                ws.cell(row=ws.max_row, column=i).fill = gris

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


# Lo que dice `decisiones.jsonl` de cada una, en el vocabulario de la cola.
# (fondo de la celda): el mismo tono suave de la hoja de fuentes.
_DECISION_PASADA = {
    decisiones.PROPUESTA: ("pendiente", "FFF2CC"),
    decisiones.APROBADA: ("aprobada", "DDF1E4"),
    decisiones.RECHAZADA: ("rechazada", "FFD5D5"),
}


def _hoja_pasadas(
    libro, descartes: list[tuple[str, str, str]], corrida: str,
    historial: list[decisiones.Decision],
) -> None:
    """Lo que volvió a aparecer en las fuentes pero ya se conocía.

    Son las filas «ya se conocía» de «Por qué se descartó», con lo que esa hoja
    no dice: en qué corrida se propuso cada una y qué se decidió. Una
    «pendiente» se propuso y nadie la revisó; no va a volver a salir en NUEVAS,
    así que hay que buscarla en el Excel de la corrida de «Propuesta en».

    El cruce con el historial es por fuente y nombre: el descarte no lleva el
    hash. En la corrida 2026-10-27_1205 cruzaron 345 de 346.
    """
    ws = libro.create_sheet(HOJA_PASADAS)
    ws.sheet_properties.tabColor = "7F7F7F"

    pasadas = [
        (fuente, nombre, motivo) for fuente, nombre, motivo in descartes
        if mod_descartes.familia(motivo) in mod_descartes.SIN_NOVEDAD
    ]
    if not pasadas:
        ws["A1"] = f"Corrida {corrida}: no volvió a aparecer nada que ya se conociera."
        ws["A1"].font = Font(bold=True, size=12)
        ws.column_dimensions["A"].width = 60
        return

    # La primera línea de cada convocatoria es su propuesta; la última, lo que
    # se decidió (el archivo es append-only).
    primera: dict[tuple[str, str], decisiones.Decision] = {}
    ultima: dict[tuple[str, str], decisiones.Decision] = {}
    for d in historial:
        k = (d.fuente, clave(d.nombre))
        primera.setdefault(k, d)
        ultima[k] = d

    filas = []
    for fuente, nombre, motivo in pasadas:
        k = (fuente, clave(nombre))
        propuesta, decision = primera.get(k), ultima.get(k)
        if decision:
            estado, fondo = _DECISION_PASADA.get(decision.decision, (decision.decision, None))
        elif mod_descartes.familia(motivo) == "ya está en el maestro":
            estado, fondo = "en la base", None
        else:
            estado, fondo = "", None
        filas.append((
            [
                nombre,
                fuente,
                motivo,
                propuesta.corrida if propuesta else "",
                estado,
                decision.revisor if decision else "",
                (decision.url or propuesta.url) if decision else "",
            ],
            fondo,
        ))

    cuenta = {e: sum(1 for f, _ in filas if f[4] == e)
              for e in ("pendiente", "aprobada", "rechazada")}
    ws["A1"] = f"Pasadas · corrida {corrida} · {len(filas)} que ya se conocían"
    ws["A1"].font = Font(bold=True, size=13)
    ws["A2"] = (
        f"Volvieron a aparecer en las fuentes, pero ya se habían propuesto en una "
        f"corrida anterior, ya están en la base o son casi iguales a otra: no se "
        f"proponen de nuevo. {cuenta['pendiente']} siguen pendientes (nadie las "
        f"revisó: están en el Excel de la corrida de «Propuesta en»), "
        f"{cuenta['aprobada']} se aprobaron y {cuenta['rechazada']} se rechazaron."
    )
    ws["A2"].alignment = Alignment(wrap_text=True, vertical="top")
    ws.merge_cells("A2:G2")
    ws.row_dimensions[2].height = 46

    fila_enc = 4
    columnas = (
        ("Nombre", 60), ("Fuente", 28), ("Por qué ya se conocía", 46),
        ("Propuesta en", 17), ("Decisión", 12), ("Revisor", 18), ("Enlace", 46),
    )
    for col, (encabezado, ancho) in enumerate(columnas, start=1):
        c = ws.cell(row=fila_enc, column=col, value=encabezado)
        c.font = Font(bold=True)
        c.fill = PatternFill("solid", fgColor="E8E3F5")
        ws.column_dimensions[get_column_letter(col)].width = ancho

    enlace = Font(color="0563C1", underline="single")
    for n, (valores, fondo) in enumerate(filas, start=fila_enc + 1):
        for col, v in enumerate(valores, start=1):
            ws.cell(row=n, column=col, value=v or None)
        if fondo:
            ws.cell(row=n, column=5).fill = PatternFill("solid", fgColor=fondo)
        if valores[6]:
            ws.cell(row=n, column=7).hyperlink = valores[6]
            ws.cell(row=n, column=7).font = enlace

    ws.freeze_panes = f"A{fila_enc + 1}"
    ws.auto_filter.ref = f"A{fila_enc}:G{fila_enc + len(filas)}"


def _ajustar(texto: str, ancho: int, max_lineas: int) -> tuple[str, int, bool]:
    """(texto, líneas que ocupa, si se cortó) para una columna de `ancho` caracteres.

    openpyxl no mide texto, y sin altura explícita cada visor decide la suya:
    el resultado era una tabla con filas de alturas que dependían de quién la
    abriera. Con la altura puesta aquí, la hoja se ve igual en todas partes.

    Se simula el ajuste por palabras con `textwrap` y no una simple división:
    una palabra larga que no cabe salta entera a la línea siguiente, y dividir
    la longitud entre el ancho se queda corto justo en los textos que más
    importan. El 1,1 es porque el texto medio es algo más estrecho que el «0»
    con el que Excel define el ancho de columna.

    Y se corta por LÍNEAS ajustadas, no por caracteres: cortar a 280 caracteres
    para «4 líneas» daba 5 al ajustar por palabras.
    """
    cpl = max(1, int(ancho * 1.1))
    lineas = textwrap.wrap(texto or "", width=cpl)
    if len(lineas) <= max_lineas:
        return texto or "", max(1, len(lineas)), False
    corte = lineas[:max_lineas]
    corte[-1] = corte[-1].rstrip()[: cpl - 1].rstrip() + "…"
    return " ".join(corte), max_lineas, True


# Qué se escribe en cada columna, de izquierda a derecha, y en ESE orden de
# importancia: lo que hace falta para decidir y para ir a mirar (las cinco
# primeras caben en una pantalla de 1440 sin desplazarse) y, al final, lo
# accesorio. `enlace` marca las columnas que son un hipervínculo.
_COLUMNAS_FUENTES = (
    # (encabezado, ancho, valor, es_enlace, ajustar_texto)
    ("Consultar a mano", 11, lambda f: "Sí" if f.a_mano else "No", False, False),
    ("Estado", 24, lambda f: f.grupo, False, False),
    ("Fuente", 40, lambda f: f.nombre, False, False),
    ("Enlace", 46, lambda f: f.enlace, True, False),
    ("Novedad", 64, lambda f: f.novedad, False, True),
    ("Ya tenemos de aquí", 46, lambda f: f.ya_tenemos, False, True),
    ("En la base", 9, lambda f: f.en_base, False, False),
    ("Va en", 12, lambda f: f.va_en, False, False),
    ("Sitio", 30, lambda f: f.sitio, True, False),
    ("Tipo", 9, lambda f: "Portal" if f.nivel == "A" else "Sitio", False, False),
    ("Detalle técnico", 30,
     lambda f: f"{f.estado} · {f.via}" if f.via else f.estado, False, False),
    ("Revisada el", 15, lambda f: "", False, False),
    ("Notas", 38, lambda f: "", False, False),
)

# (fondo fuerte, texto sobre él, fondo de la fila). El fuerte va en las dos
# primeras columnas y es lo que se ve al recorrer la hoja de un vistazo; la fila
# lleva el mismo color más suave, para que 81 filas coloreadas se puedan leer.
#
# El rojo es rojo de verdad (C00000, con texto blanco: contraste 7:1). La
# primera versión usaba el rosa de «Malo» de Excel (FFC7CE) y, ya renderizada, se
# leía como un rosa tímido: se pidió que lo que no se pudo abrir quedara en
# rojo, y eso tiene que ser lo primero que se vea. El texto de las filas sigue
# siendo negro sobre un tono claro: el color fuerte es solo para las dos
# columnas de clasificación, no para texto largo.
_COLOR_GRUPO = {
    mod_cobertura.ACCESO_NO: ("C00000", "FFFFFF", "FFD5D5"),
    mod_cobertura.NO_SE_LEE: ("FFC000", "4D3300", "FFF2CC"),
    mod_cobertura.NOVEDADES: ("00843D", "FFFFFF", "DDF1E4"),
    mod_cobertura.SIN_NOVEDADES: (None, "000000", None),
}

_FILA_ENCABEZADO = 6  # 1 título + 4 grupos + 1 encabezado de la tabla


def _hoja_cobertura(libro, filas: list, corrida: str) -> None:
    """La lista de trabajo: una fila por fuente, lo que hay que mirar a mano primero.

    Es una hoja para FILTRAR, no para leer de arriba abajo. Lo que la
    antecesora hacía mal, y que esta corrige:

    - La leyenda compartía columnas con la tabla, así que su texto se estiraba
      en una columna estrecha y el encabezado ocupaba media pantalla. Ahora la
      cabecera son seis filas, la tabla empieza justo debajo y esas seis filas
      se quedan fijas al desplazarse.
    - La URL era la del feed que lee el scraper, que una persona no puede
      abrir con provecho. Ahora es la página a la que ir a mirar.
    - Los siete estados técnicos pasan a cuatro grupos que se leen sin saber
      cómo funciona el sistema; el estado técnico queda en una columna aparte.
    """
    ws = libro.create_sheet(HOJA_COBERTURA[:31])
    ws.sheet_properties.tabColor = "C00000"
    ws.sheet_view.showGridLines = False

    if not filas:
        ws["A1"] = f"Corrida {corrida}: sin datos de fuentes."
        ws["A1"].font = Font(bold=True, size=12)
        ws.column_dimensions["A"].width = 60
        return

    r = mod_cobertura.resumen(filas)
    ncol = len(_COLUMNAS_FUENTES)
    ultima = get_column_letter(ncol)

    # ── Cabecera: título y los cuatro grupos, que además sirven de leyenda ──
    ws["A1"] = (
        f"Fuentes · corrida {corrida} · {r['configuradas']} fuentes · "
        f"{r['a_mano']} para consultar a mano  "
        "(filtra la columna «Consultar a mano» = Sí)"
    )
    ws["A1"].font = Font(bold=True, size=13)
    ws.row_dimensions[1].height = 24

    for i, grupo in enumerate(mod_cobertura.GRUPOS, start=2):
        fuerte, texto, _ = _COLOR_GRUPO[grupo]
        cuenta = ws.cell(row=i, column=1, value=r["grupos"][grupo])
        etiqueta = ws.cell(row=i, column=2, value=grupo)
        for c in (cuenta, etiqueta):
            c.font = Font(bold=True, color=texto)
            if fuerte:
                c.fill = PatternFill("solid", fgColor=fuerte)
        cuenta.alignment = Alignment(horizontal="center")
        # El significado cae en una celda sin ajuste de texto: se desborda hacia
        # la derecha sobre celdas vacías, y no estira la fila.
        ws.cell(row=i, column=3, value=mod_cobertura.SIGNIFICADO_GRUPO[grupo])

    # ── Encabezado de la tabla ──
    fila_enc = _FILA_ENCABEZADO
    for col, (encabezado, ancho, _, _, _) in enumerate(_COLUMNAS_FUENTES, start=1):
        c = ws.cell(row=fila_enc, column=col, value=encabezado)
        c.font = Font(bold=True, color="FFFFFF")
        c.fill = PatternFill("solid", fgColor="512DA8")
        c.alignment = Alignment(vertical="center", wrap_text=True)
        ws.column_dimensions[get_column_letter(col)].width = ancho
    ws.row_dimensions[fila_enc].height = 30

    # ── Filas ──
    fino = Side(style="thin", color="D9D9D9")
    borde = Border(left=fino, right=fino, top=fino, bottom=fino)
    enlace_fuente = Font(color="0563C1", underline="single")
    anchos = [c[1] for c in _COLUMNAS_FUENTES]
    # Hasta cuatro líneas: una nota más larga se corta con «…» y el texto
    # completo queda en una nota de la celda. Una fila de seis líneas rompe el
    # ritmo de una hoja que se recorre bajando.
    max_lineas = 4

    for n, f in enumerate(filas):
        fila = fila_enc + 1 + n
        fuerte, texto_color, suave = _COLOR_GRUPO[f.grupo]
        lineas = 1
        for col, (_, ancho, valor, es_enlace, ajustar) in enumerate(_COLUMNAS_FUENTES, start=1):
            v = valor(f)
            completo = None
            if ajustar and isinstance(v, str):
                completo = v
                v, n_lineas, cortado = _ajustar(v, ancho, max_lineas)
                lineas = max(lineas, n_lineas)
                if not cortado:
                    completo = None
            c = ws.cell(row=fila, column=col, value=v if v != "" else None)
            if completo:
                # Lo cortado no se pierde: queda en una nota de la celda, con
                # su indicador rojo en la esquina, para quien quiera leerlo.
                nota = Comment(completo, "Fuentes")
                nota.width, nota.height = 420, 160
                c.comment = nota
            c.border = borde
            c.alignment = Alignment(vertical="top", wrap_text=ajustar)
            if suave and col <= ncol - 2:  # las dos últimas son para escribir
                c.fill = PatternFill("solid", fgColor=suave)
            if es_enlace and v:
                c.hyperlink = v
                c.font = enlace_fuente
        # Las dos primeras columnas llevan el color fuerte y el texto del color
        # del grupo: es lo que se ve al recorrer la hoja de un vistazo.
        c_mano, c_estado = ws.cell(row=fila, column=1), ws.cell(row=fila, column=2)
        # Con color fuerte, el texto del grupo (blanco sobre el rojo y el
        # verde); sin él, el «No» de una fuente cubierta va en gris, que es lo
        # que es: algo que no pide nada.
        c_mano.font = (Font(bold=True, color=texto_color) if fuerte
                       else Font(color="7F7F7F"))
        c_estado.font = Font(bold=f.grupo != mod_cobertura.SIN_NOVEDADES, color=texto_color)
        if fuerte:
            c_mano.fill = c_estado.fill = PatternFill("solid", fgColor=fuerte)
        ws.cell(row=fila, column=1).alignment = Alignment(horizontal="center", vertical="top")
        ws.cell(row=fila, column=7).alignment = Alignment(horizontal="center", vertical="top")
        ws.row_dimensions[fila].height = 15 * lineas

    ws.freeze_panes = f"A{fila_enc + 1}"
    ws.auto_filter.ref = f"A{fila_enc}:{ultima}{fila_enc + len(filas)}"

    # Por si se imprime: apaisada, a una página de ancho y con la cabecera de la
    # tabla repetida en cada hoja.
    ws.page_setup.orientation = "landscape"
    ws.page_setup.fitToWidth = 1
    ws.page_setup.fitToHeight = 0
    ws.sheet_properties.pageSetUpPr = PageSetupProperties(fitToPage=True)
    ws.print_title_rows = f"{fila_enc}:{fila_enc}"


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
