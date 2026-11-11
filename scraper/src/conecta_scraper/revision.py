"""La revisión desde la página: qué falta decidir y cómo se publica lo decidido.

Hasta noviembre de 2026, aprobar exigía descargar el Excel de cola, marcarlo y
correr `publicar` en un portátil con Python, el repositorio y el maestro: un
paso que solo podía dar quien programa. En un mes se decidieron 5 de 543
propuestas. Ahora el equipo decide en la Ventana Internacional (con su clave) y
la publicación corre en GitHub Actions (`.github/workflows/publicar-revision.yml`).

Dos piezas:

- **`pendientes.json`** (rama `corridas`, carpeta `cola/`): lo que falta decidir,
  de todas las corridas. Cada entrada guarda la fila completa de su Excel de
  cola, porque eso es lo que se inserta en el maestro; la página solo recibe el
  resumen. Lo ya decidido y lo vencido salen solos en cada actualización.
- **`cmd_revision_web`**: convierte lo que decidió el equipo en un Excel de cola
  corriente y lo pasa por `publicar`. Un solo camino de publicación: las mismas
  guardias (revisor, región del catálogo, ya publicadas) valen para el Excel y
  para la página.
"""

from __future__ import annotations

import argparse
import json
import re
from contextlib import redirect_stdout
from datetime import date, datetime
from io import StringIO
from pathlib import Path

from openpyxl import Workbook

from . import config, decisiones, maestro, publicar
from .normalizar.texto import clave, colapsar
from .salida import excel

# Lo que llega de la página se vuelve a validar aquí, aunque la función de
# Vercel ya lo haya hecho: el workflow también se puede lanzar a mano.
MAX_DECISIONES = 200
_HASH = re.compile(r"^[0-9a-f]{16}$")
_REVISOR = re.compile(r"^[^\W\d_][\w .'-]{1,59}$")
_FECHA = re.compile(r"^\d{4}-\d{2}-\d{2}$")
_DECISIONES_WEB = (decisiones.APROBADA, decisiones.RECHAZADA)

# Las columnas de control que se escriben al decidir, no al detectar.
_DE_LA_DECISION = ("estado_revision", "revisor", "fecha_decision")


def cargar(ruta: Path) -> dict:
    if not ruta.exists():
        return {"items": []}
    datos = json.loads(ruta.read_text(encoding="utf-8"))
    datos.setdefault("items", [])
    return datos


def guardar(datos: dict, ruta: Path, ruta_maestro: Path | None = None) -> None:
    """Escribe la cola con los catálogos del maestro, que la página usa para corregir."""
    vocab = maestro.leer_vocabularios(ruta_maestro)
    datos["regiones"] = vocab.get("Región Geográfica") or vocab.get("Región Geografica") or []
    datos["paises"] = sorted(vocab.get("País") or [], key=clave)
    datos["actualizado"] = datetime.now(config.ZONA).isoformat(timespec="seconds")
    ruta.parent.mkdir(parents=True, exist_ok=True)
    ruta.write_text(json.dumps(datos, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")


def _a_json(v: object) -> object:
    if isinstance(v, datetime):
        return v.date().isoformat() if v.time() == datetime.min.time() else v.isoformat()
    if isinstance(v, date):
        return v.isoformat()
    return v


def _de_json(v: object) -> object:
    """Las fechas vuelven a ser fechas: el maestro y el dataset del front las esperan así."""
    if isinstance(v, str) and _FECHA.match(v):
        return date.fromisoformat(v)
    return v


def _campo(fila: dict, *claves: str) -> object:
    for encabezado, valor in fila.items():
        if clave(encabezado) in claves and valor not in (None, ""):
            return valor
    return ""


def _item(fila: dict, hoja: str, corrida: str) -> dict:
    """Una fila de un Excel de cola: el resumen para la página y la fila entera para publicar."""
    return {
        "hash": colapsar(fila.get("hash", "")),
        "corrida": corrida,
        "hoja": hoja,
        "nombre": colapsar(_campo(fila, "nombre")),
        "tipo": colapsar(_campo(fila, "tipo", "tipo de evento")),
        "pais": colapsar(_campo(fila, "pais")),
        "region": colapsar(_campo(fila, "region geografica")),
        "fecha_limite": colapsar(_a_json(_campo(fila, "fecha limite", "fecha limite inscripcion"))),
        "url": colapsar(_campo(fila, "pagina web")),
        "descripcion": colapsar(_campo(fila, "descripcion (100 a 150 palabras)"))[:500],
        "fuente": colapsar(fila.get("fuente", "")),
        "confianza": colapsar(fila.get("confianza", "")),
        "fila": {
            h: _a_json(v) for h, v in fila.items()
            if not h.startswith("_") and h not in _DE_LA_DECISION and v not in (None, "")
        },
    }


def agregar(datos: dict, ruta_excel: Path) -> int:
    """Suma a la cola las filas sin decidir de un Excel de cola. Devuelve cuántas entraron.

    Si una convocatoria ya está en la cola se deja la que estaba: es la de la
    corrida que la propuso primero, que es la que dice `decisiones.jsonl`.
    """
    por_hoja, meta = publicar.leer_cola(ruta_excel)
    corrida = meta.get("corrida") or ruta_excel.stem.removeprefix("Convocatorias_nuevas_")
    por_hash = {i["hash"]: i for i in datos["items"]}
    nuevas = 0
    for hoja, filas in por_hoja.items():
        for fila in filas:
            if clave(fila.get("estado_revision", "")) not in ("", "pendiente"):
                continue
            item = _item(fila, hoja, corrida)
            if item["hash"] and item["hash"] not in por_hash:
                por_hash[item["hash"]] = item
                nuevas += 1
    datos["items"] = list(por_hash.values())
    return nuevas


def podar(datos: dict, historial: list[decisiones.Decision], hoy: date) -> tuple[int, int]:
    """Quita lo ya decidido y lo vencido. Devuelve cuántas salieron por cada motivo.

    Lo vencido sale sin dejar decisión escrita: no se rechazó, se pasó la
    fecha. Lo que no tiene fecha límite se queda; sin ella no se sabe si cerró.
    """
    ultima = {d.hash: d.decision for d in historial}
    decididas = vencidas = 0
    quedan = []
    for item in datos["items"]:
        if ultima.get(item["hash"], decisiones.PROPUESTA) != decisiones.PROPUESTA:
            decididas += 1
        elif item["fecha_limite"] and item["fecha_limite"][:10] < hoy.isoformat():
            vencidas += 1
        else:
            quedan.append(item)
    # Primero lo que cierra antes: es lo que no puede esperar a la semana que viene.
    quedan.sort(key=lambda i: (i["fecha_limite"] or "9999", clave(i["nombre"])))
    datos["items"] = quedan
    return decididas, vencidas


def validar(entrada: object, revisor: str, datos: dict) -> tuple[list[tuple[dict, dict]], list[str], int]:
    """(lo que se aplica: (item, decisión), errores, cuántas ya no estaban pendientes).

    Una decisión sobre algo que ya no está en la cola no es un error: otra
    persona pudo decidirlo un minuto antes desde otro navegador.
    """
    errores: list[str] = []
    if not _REVISOR.match(revisor or ""):
        errores.append("Escribe el nombre de quien revisa (de 2 a 60 letras).")
    if not isinstance(entrada, list) or not entrada:
        return [], errores + ["No llegó ninguna decisión."], 0
    if len(entrada) > MAX_DECISIONES:
        return [], errores + [f"Son más de {MAX_DECISIONES} decisiones de una vez."], 0

    regiones = {clave(r): r for r in datos.get("regiones", [])}
    paises = {clave(p): p for p in datos.get("paises", [])}
    por_hash = {i["hash"]: i for i in datos["items"]}
    elegidas: list[tuple[dict, dict]] = []
    vistas: set[str] = set()
    omitidas = 0
    for d in entrada:
        if not isinstance(d, dict) or not _HASH.match(str(d.get("hash", ""))):
            errores.append("Una decisión no trae un identificador válido.")
            continue
        h = d["hash"]
        if h in vistas:
            continue
        vistas.add(h)
        if d.get("decision") not in _DECISIONES_WEB:
            errores.append(f"Decisión desconocida para {h}: solo aprobada o rechazada.")
            continue
        item = por_hash.get(h)
        if item is None:
            omitidas += 1
            continue
        limpia = {"decision": d["decision"]}
        for campo, catalogo in (("region", regiones), ("pais", paises)):
            valor = colapsar(d.get(campo, ""))
            if not valor:
                continue
            if clave(valor) not in catalogo:
                errores.append(f"«{item['nombre'][:50]}»: {valor!r} no está en el catálogo de "
                               f"{'regiones' if campo == 'region' else 'países'}.")
                continue
            limpia[campo] = catalogo[clave(valor)]
        # La misma guardia de `publicar`, dicha antes y con el nombre de la
        # convocatoria: la página agrupa por región, y sin ella no se lista.
        region = limpia.get("region") or item["region"]
        if limpia["decision"] == decisiones.APROBADA and clave(region) not in regiones:
            errores.append(f"«{item['nombre'][:50]}»: elige su región antes de aprobarla.")
            continue
        elegidas.append((item, limpia))
    return elegidas, errores, omitidas


def escribir_cola(
    elegidas: list[tuple[dict, dict]], revisor: str, hoy: date, destino: Path,
    *, corrida: str, ruta_maestro: Path | None = None,
) -> Path:
    """Un Excel de cola corriente, ya decidido, para pasarlo por `publicar`.

    Sin `hash_maestro` en `_corrida`, a propósito: cada fila viene de una
    corrida distinta, y la guardia que compara el maestro de la detección con
    el actual no tiene una sola detección contra la cual comparar. Lo que esa
    guardia evita, publicar dos veces lo mismo, lo cubre el historial.
    """
    cols, propias = excel.columnas_nuevas(ruta_maestro)
    filas = []
    for item, d in elegidas:
        por_clave = {clave(h): _de_json(v) for h, v in item["fila"].items()}
        if "region" in d:
            por_clave["region geografica"] = d["region"]
        if "pais" in d:
            por_clave["pais"] = d["pais"]
        por_clave.update({
            "estado_revision": d["decision"],
            "revisor": revisor,
            "fecha_decision": hoy,
            "hoja_destino": item["hoja"],
        })
        suyas = propias.get(item["hoja"], set())
        filas.append((item["hoja"], [
            por_clave.get(clave(col))
            if col in excel.COLUMNAS_CONTROL or clave(col) in suyas else None
            for col in cols
        ]))

    libro = Workbook()
    libro.remove(libro.active)
    excel.hoja_nuevas(libro, cols, propias, filas)
    meta = libro.create_sheet(publicar.HOJA_META)
    meta.sheet_state = "hidden"
    for k, v in (("corrida", corrida), ("fecha", hoy.isoformat()), ("revisor", revisor)):
        meta.append([k, v])
    destino.parent.mkdir(parents=True, exist_ok=True)
    libro.save(destino)
    return destino


def cmd_pendientes(args: argparse.Namespace) -> int:
    ruta = Path(args.archivo)
    datos = cargar(ruta)
    for cola in args.cola or []:
        ruta_cola = Path(cola)
        if not ruta_cola.exists():
            # Una corrida sin Excel no es motivo para dejar la cola sin podar.
            print(f"  AVISO: no existe {ruta_cola}; solo se poda la cola.")
            continue
        print(f"  {ruta_cola.name}: {agregar(datos, ruta_cola)} nuevas en la cola")
    decididas, vencidas = podar(datos, decisiones.leer(), config.hoy())
    guardar(datos, ruta)
    print(f"  Cola: {len(datos['items'])} pendientes "
          f"(salieron {decididas} ya decididas y {vencidas} vencidas)")
    return 0


def _errores_de(texto: str) -> list[str]:
    """Lo que `publicar` imprimió desde su primer ERROR: es lo que la página tiene que mostrar."""
    lineas = texto.splitlines()
    inicio = next((i for i, l in enumerate(lineas) if l.strip().startswith("ERROR")), None)
    return [l.strip() for l in lineas[inicio:] if l.strip()][:12] if inicio is not None else []


def cmd_revision_web(args: argparse.Namespace) -> int:
    """Aplica las decisiones de la página. Siempre deja `--resultado`, salga bien o mal.

    0: publicado (o solo rechazos anotados). 1: no se publicó nada; el motivo
    queda en el resultado para que la página lo muestre.
    """
    ruta = Path(args.archivo)
    datos = cargar(ruta)
    hoy = config.hoy()
    revisor = colapsar(args.revisor)
    resultado = {
        "origen": args.origen,
        "fecha": datetime.now(config.ZONA).isoformat(timespec="seconds"),
        "revisor": revisor,
        "estado": "error",
        "mensaje": "",
        "aprobadas": 0,
        "rechazadas": 0,
        "omitidas": 0,
        "detalle": [],
    }

    def terminar(codigo: int) -> int:
        destino = Path(args.resultado)
        destino.parent.mkdir(parents=True, exist_ok=True)
        destino.write_text(json.dumps(resultado, ensure_ascii=False, indent=2) + "\n",
                           encoding="utf-8")
        print(f"  {resultado['mensaje']}")
        for linea in resultado["detalle"]:
            print(f"    {linea}")
        return codigo

    try:
        entrada = json.loads(args.decisiones)
    except json.JSONDecodeError:
        resultado["mensaje"] = "Las decisiones no llegaron en un formato legible."
        return terminar(1)

    elegidas, errores, omitidas = validar(entrada, revisor, datos)
    resultado["omitidas"] = omitidas
    if errores:
        resultado["mensaje"] = "No se publicó nada: hay que corregir algo antes."
        resultado["detalle"] = errores[:12]
        return terminar(1)
    if not elegidas:
        resultado["estado"] = "sin-cambios"
        resultado["mensaje"] = "Esas convocatorias ya las había decidido alguien más."
        return terminar(0)

    sello = config.sello_corrida()
    cola = escribir_cola(elegidas, revisor, hoy, Path(args.salida),
                         corrida=f"revision-{sello}")
    salida = StringIO()
    with redirect_stdout(salida):
        codigo = publicar.cmd_publicar(argparse.Namespace(
            entrada=str(cola), maestro="", decisiones="", simulacro=False, sin_geo=args.sin_geo,
        ))
    print(salida.getvalue())

    aprobadas = sum(1 for _, d in elegidas if d["decision"] == decisiones.APROBADA)
    if codigo != 0:
        resultado["mensaje"] = "No se publicó nada."
        resultado["detalle"] = _errores_de(salida.getvalue()) or [
            "publicar terminó con error. Detalle en GitHub Actions."
        ]
        return terminar(1)

    podar(datos, decisiones.leer(), hoy)
    guardar(datos, ruta)
    resultado.update(
        estado="publicada",
        aprobadas=aprobadas,
        rechazadas=len(elegidas) - aprobadas,
        mensaje=(
            f"Listo: {aprobadas} aprobada{'s' if aprobadas != 1 else ''} y "
            f"{len(elegidas) - aprobadas} rechazada{'s' if len(elegidas) - aprobadas != 1 else ''}."
            + (" La página se actualiza en unos minutos." if aprobadas else "")
        ),
    )
    if omitidas:
        resultado["detalle"].append(f"{omitidas} ya las había decidido alguien más.")
    return terminar(0)
