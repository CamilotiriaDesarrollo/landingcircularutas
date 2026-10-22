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
) -> Path:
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

    _hoja_metadatos(libro, corrida, hoy, ruta_maestro)

    libro.save(destino)
    return destino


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
