"""Lectura del Excel maestro de la Ventana Internacional.

Contrato verificado contra el archivo real (225 registros: 158 + 67).
Los detalles de aquí no son cosmética — leerlo mal pierde datos en silencio:

- **No usar los `ref` de las tablas de Excel.** `Tabla1` declara `A2:P124`,
  que omite 36 registros y la columna `Se verificó`; `Tabla2` declara
  `A1:T137`, que incluye 69 filas fantasma con solo fórmulas. Se recorre por
  filas y se descarta la que no tenga `Nombre`.
- **Mapear columnas por nombre normalizado, nunca por índice.** Los
  encabezados reales traen espacios finales (`'Sector '`), tildes faltantes
  (`'Región Geografica'`) y la misma columna cambia de grafía entre hojas
  (`'Se verificó'` vs `'SE VERIFICÓ'`).
- **Cargar con `data_only=False`.** Las columnas de estado son fórmulas con
  `TODAY()`: el valor cacheado está congelado al último recálculo que hizo
  Excel. El estado se recalcula en Python.
"""

from __future__ import annotations

import warnings
from dataclasses import dataclass, field
from datetime import date, datetime
from pathlib import Path

import openpyxl

# openpyxl avisa de que no entiende las validaciones extendidas (`x14`) del
# maestro y que las va a descartar. Ya lo sabemos y no importa: el scraper no
# escribe en el maestro durante la detección, y al publicar inserta filas sin
# tocar las validaciones. Dejarlo sonar sería peor que silenciarlo: va a
# stderr, y bajo el Programador de tareas de Windows un stderr no vacío hace
# que PowerShell trate la corrida como fallida.
warnings.filterwarnings(
    "ignore",
    message="Data Validation extension is not supported and will be removed",
    category=UserWarning,
    module="openpyxl",
)

from . import config
from .normalizar import enlaces as mod_enlaces
from .normalizar.texto import canonizar_verificado, clave, colapsar


@dataclass
class Registro:
    """Una fila del maestro, con lo común normalizado y el resto intacto."""

    hoja: str
    fila: int  # número de fila en Excel, para poder señalarla en el reporte
    nombre: str
    pais: str
    region: str
    disciplina: str
    organizador: str
    modalidad: str
    verificado: str
    fecha_limite: date | None
    url: str
    urls: list[str] = field(default_factory=list)
    emails: list[str] = field(default_factory=list)
    # Todas las columnas tal como venían, por nombre de encabezado original.
    crudo: dict[str, object] = field(default_factory=dict)

    @property
    def dominio(self) -> str:
        if not self.url:
            return ""
        try:
            return self.url.split("/")[2].lower().removeprefix("www.")
        except IndexError:
            return ""


# Alias de encabezado -> campo del Registro. La clave se compara normalizada
# (sin tildes, minúscula, espacios colapsados), por eso van así escritas.
_CAMPOS = {
    "nombre": "nombre",
    "pais": "pais",
    "region geografica": "region",
    "disciplina": "disciplina",
    "organizador": "organizador",
    "modalidad": "modalidad",
    "se verifico": "verificado",
}
_COLS_FECHA_LIMITE = ("fecha limite", "fecha limite inscripcion")
_COLS_ENLACE = ("pagina web", "enlace de inscripcion")


def _a_fecha(valor: object) -> date | None:
    if isinstance(valor, datetime):
        return valor.date()
    if isinstance(valor, date):
        return valor
    return None


def leer(ruta: Path | None = None) -> list[Registro]:
    """Devuelve los registros de las dos hojas de datos."""
    ruta = ruta or config.MAESTRO
    if not ruta.exists():
        raise FileNotFoundError(f"No se encontró el Excel maestro en {ruta}")

    libro = openpyxl.load_workbook(ruta, data_only=False)
    registros: list[Registro] = []

    for hoja in (config.HOJA_MOVILIDAD, config.HOJA_CIRCULACION):
        if hoja not in libro.sheetnames:
            raise KeyError(
                f"Falta la hoja {hoja!r}. Hojas encontradas: {libro.sheetnames}"
            )
        registros.extend(_leer_hoja(libro[hoja], hoja))

    return registros


def _leer_hoja(ws, hoja: str) -> list[Registro]:
    fila_enc = config.FILA_ENCABEZADO[hoja]
    encabezados = [c.value for c in ws[fila_enc]]
    # clave normalizada -> índice de columna
    por_clave = {clave(h): i for i, h in enumerate(encabezados) if h}

    if "nombre" not in por_clave:
        raise KeyError(f"La hoja {hoja!r} no tiene columna 'Nombre'")
    i_nombre = por_clave["nombre"]

    i_fecha = next((por_clave[c] for c in _COLS_FECHA_LIMITE if c in por_clave), None)
    cols_enlace = [por_clave[c] for c in _COLS_ENLACE if c in por_clave]

    salida: list[Registro] = []
    for celdas in ws.iter_rows(min_row=fila_enc + 1):
        valores = [c.value for c in celdas]
        if not colapsar(valores[i_nombre]):
            continue  # fila fantasma: solo fórmulas o vacía

        campos = {destino: "" for destino in _CAMPOS.values()}
        for k, destino in _CAMPOS.items():
            if k in por_clave:
                campos[destino] = colapsar(valores[por_clave[k]])
        campos["verificado"] = canonizar_verificado(campos["verificado"])

        enl = mod_enlaces.Enlaces()
        for ci in cols_enlace:
            hiper = celdas[ci].hyperlink
            parcial = mod_enlaces.extraer(
                valores[ci], hiper.target if hiper else None
            )
            enl.urls += [u for u in parcial.urls if u not in enl.urls]
            enl.emails += [e for e in parcial.emails if e not in enl.emails]

        salida.append(
            Registro(
                hoja=hoja,
                fila=celdas[0].row,
                fecha_limite=_a_fecha(valores[i_fecha]) if i_fecha is not None else None,
                url=enl.canonica,
                urls=enl.urls,
                emails=enl.emails,
                crudo={
                    str(h): valores[i]
                    for i, h in enumerate(encabezados)
                    if h is not None
                },
                **campos,
            )
        )

    return salida


def encabezados(hoja: str, ruta: Path | None = None) -> list[str]:
    """Encabezados literales de una hoja, en su orden original.

    El Excel de cola usa estas mismas columnas y en este mismo orden, para que
    aprobar una fila sea copiarla y pegarla sin reordenar nada.
    """
    ruta = ruta or config.MAESTRO
    libro = openpyxl.load_workbook(ruta, data_only=True, read_only=True)
    try:
        ws = libro[hoja]
        fila_enc = config.FILA_ENCABEZADO[hoja]
        for i, fila in enumerate(ws.iter_rows(values_only=True), start=1):
            if i == fila_enc:
                return [str(c) for c in fila if c is not None]
        return []
    finally:
        libro.close()


def leer_vocabularios(ruta: Path | None = None) -> dict[str, list[str]]:
    """Catálogos controlados de las hojas 3 y 4.

    Se leen en cada corrida a propósito: si el equipo añade un valor al
    catálogo, el scraper lo respeta sin tocar código.
    """
    ruta = ruta or config.MAESTRO
    libro = openpyxl.load_workbook(ruta, data_only=True)
    catalogos: dict[str, list[str]] = {}

    for hoja in (config.HOJA_CAT_MOVILIDAD, config.HOJA_CAT_CIRCULACION):
        if hoja not in libro.sheetnames:
            continue
        ws = libro[hoja]
        encabezados = [c.value for c in ws[1]]
        for i, enc in enumerate(encabezados):
            if not enc:
                continue
            valores = []
            for fila in ws.iter_rows(min_row=2, min_col=i + 1, max_col=i + 1,
                                     values_only=True):
                v = colapsar(fila[0])
                if v:
                    valores.append(v)
            if valores:
                catalogos[colapsar(enc)] = valores

    return catalogos
