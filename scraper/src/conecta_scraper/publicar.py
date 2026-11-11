"""Publicación: lo aprobado pasa al maestro y de ahí al front.

Reglas que no se negocian, porque son las que hacen que esto sea seguro:

1. **Respaldo antes de escribir.** Siempre, y del maestro completo.
2. **Solo `aprobada`.** `pendiente` y `rechazada` se ignoran, y ambas quedan
   anotadas en `decisiones.jsonl` para no volver a proponerlas.
3. **Sin revisor no se publica.** Una fila aprobada sin `revisor` y
   `fecha_decision` aborta la publicación: es el requisito de trazabilidad de
   DI-GSI-010 y el único registro de quién autorizó qué.
4. **Se respeta lo que escribió la persona**, no lo que detectó el scraper: si
   corrigió una celda, vale la celda corregida.
5. **No se tocan las tablas de Excel.** Las filas nuevas se escriben debajo de
   la última con datos y los `ref` de `Tabla1`/`Tabla2` se dejan como están
   (`Tabla1` ya excluye 36 filas existentes). Reescribirlos es justo el tipo
   de cambio que corrompe el archivo del equipo.
6. **El commit lo hace una persona.** Esto deja los archivos en el working
   tree y no ejecuta git.
"""

from __future__ import annotations

import hashlib
import json
import shutil
from datetime import date, datetime
from pathlib import Path

import openpyxl

from . import config, decisiones, maestro
from .normalizar import fechas, geo, vocabulario
from .normalizar.texto import clave, colapsar
from .salida.excel import COLUMNAS_CONTROL, HOJA_NUEVAS

HOJA_META = "_corrida"

# Columnas que el plan pide añadir al maestro para poder medir el scraper:
# sin fecha de alta ni origen no hay línea base contra la que comparar.
COL_FECHA_REGISTRO = "fecha_registro"
COL_ORIGEN = "origen"

MESES = ["", "ene.", "feb.", "mar.", "abr.", "may.", "jun.",
         "jul.", "ago.", "sep.", "oct.", "nov.", "dic."]


def _hash_de_fila(fila: dict) -> str:
    """El `hash` de la cola, o uno derivado si el revisor borró la columna.

    Sin esto, una fila con `hash` vacío se anotaba con clave `""` y a partir
    de ahí el historial descartaba en silencio **cualquier** fila aprobada sin
    hash de cualquier cola futura, mostrando solo «ya publicadas».
    """
    propio = colapsar(fila.get("hash", ""))
    if propio:
        return propio
    semilla = (
        colapsar(fila.get("Nombre", ""))
        + "|"
        + colapsar(fila.get("fuente_url", ""))
        + "|"
        + colapsar(fila.get("Página Web", "") or fila.get("Pagina Web", ""))
    )
    return "sinhash-" + hashlib.sha1(semilla.encode("utf-8")).hexdigest()[:12]


def ruta_decisiones_para(maestro_alterno: str, explicita: str) -> Path:
    """Dónde anotar las decisiones.

    Con `--maestro` (el flujo de pruebas) se usa un archivo junto a esa copia:
    si no, un ensayo escribiría `aprobada` en el historial real y la
    publicación de verdad omitiría todo como «ya publicado».
    """
    if explicita:
        return Path(explicita)
    if maestro_alterno:
        ruta = Path(maestro_alterno)
        return ruta.with_name(ruta.stem + ".decisiones.jsonl")
    return config.ARCHIVO_DECISIONES


def hash_archivo(ruta: Path) -> str:
    h = hashlib.sha1()
    with ruta.open("rb") as f:
        for bloque in iter(lambda: f.read(1 << 16), b""):
            h.update(bloque)
    return h.hexdigest()[:16]


def _estado_convocatoria(limite, hoy: date, cacheado: str) -> str:
    """Estado de una convocatoria que solo tiene fecha límite.

    La hoja de Movilidad no registra fechas de evento: una beca no «ocurre»
    entre dos días, se cierra el día del plazo. Con solo ese dato no existe
    el estado «En curso», así que son dos: abierta hasta el plazo (incluido)
    y cerrada después. Sin plazo se respeta lo que diga la columna del Excel
    antes que inventar un estado.
    """
    lim = fechas.de_excel(limite)
    if lim is None:
        return colapsar(cacheado)
    return "Finalizado" if hoy > lim else "Próximo"


def _estado_evento(inicio, fin, hoy: date, cacheado: str) -> str:
    """El estado del evento, calculado en Python y no leído del Excel.

    Esto no es preferencia de estilo. En el maestro, `Estado Automatico` es una
    fórmula con `TODAY()`, y openpyxl **descarta los valores cacheados al
    guardar**: en cuanto `publicar` escribe el maestro, releerlo con
    `data_only=True` devuelve None en esa columna y el dataset de los dos
    frontales saldría con `estado: ""` en los 67 eventos — hasta que una
    persona abriera el archivo en Excel y recalculara.

    Réplica literal de la fórmula de la hoja: vacío si falta alguna de las dos
    fechas del evento, y si no, Finalizado / Próximo / En curso.
    """
    ini = fechas.de_excel(inicio)
    fin_ = fechas.de_excel(fin)
    if ini is None or fin_ is None:
        return colapsar(cacheado)
    if hoy > fin_:
        return "Finalizado"
    if hoy < ini:
        return "Próximo"
    return "En curso"


def _fecha_front(valor) -> str:
    """Mismo formato que usa hoy el dataset del front: '27-may.-2026'."""
    if isinstance(valor, datetime):
        valor = valor.date()
    if not isinstance(valor, date):
        texto = colapsar(valor)
        return texto
    return f"{valor.day}-{MESES[valor.month]}-{valor.year}"


def _filas_de_hoja(ws, fila_encabezado: int) -> tuple[list[str], list[dict]]:
    encabezados = [colapsar(c.value) for c in ws[fila_encabezado]]
    filas: list[dict] = []
    for celdas in ws.iter_rows(min_row=fila_encabezado + 1):
        valores = [c.value for c in celdas]
        if not colapsar(valores[0] if valores else ""):
            continue
        filas.append(
            {
                "_fila": celdas[0].row,
                **{
                    h: valores[i]
                    for i, h in enumerate(encabezados)
                    if h and i < len(valores)
                },
            }
        )
    return encabezados, filas


def leer_cola(ruta: Path) -> tuple[dict[str, list[dict]], dict[str, str]]:
    """Devuelve {hoja: filas} y los metadatos de la corrida que la generó."""
    libro = openpyxl.load_workbook(ruta, data_only=True)
    meta: dict[str, str] = {}
    if HOJA_META in libro.sheetnames:
        for fila in libro[HOJA_META].iter_rows(values_only=True):
            if fila and fila[0]:
                meta[str(fila[0])] = colapsar(fila[1] if len(fila) > 1 else "")

    # Lista blanca, no lista negra. Antes se leía toda hoja que no fuera
    # `_corrida`, así que cualquier hoja añadida al archivo de cola —la de
    # descartes, o una que pegue el revisor— entraba como si fuera cola. Si
    # además traía un `estado_revision` que dijera «aprobada», `publicar`
    # terminaba haciendo `libro["Descartes"]` sobre el maestro. Solo NUEVAS es
    # cola; lo demás es informe.
    #
    # Las colas anteriores a NUEVAS traían una hoja por hoja del maestro, y
    # puede quedar alguna sin publicar: esas dos hojas se siguen leyendo.
    hojas_cola = {h[:31]: h for h in (config.HOJA_MOVILIDAD, config.HOJA_CIRCULACION)}

    por_hoja: dict[str, list[dict]] = {}
    for nombre in libro.sheetnames:
        if nombre == HOJA_NUEVAS:
            _, filas = _filas_de_hoja(libro[nombre], 1)
            # Cada fila dice a qué hoja va. Un valor que no es ninguna de las
            # dos se queda tal cual y `cmd_publicar` lo rechaza si está
            # aprobada: el destino nunca se adivina.
            for fila in filas:
                destino = _hoja_real(colapsar(fila.get("hoja_destino", "")))
                por_hoja.setdefault(destino, []).append(fila)
        elif nombre in hojas_cola:
            _, filas = _filas_de_hoja(libro[nombre], 1)
            por_hoja.setdefault(nombre, []).extend(filas)
    return por_hoja, meta


def _hoja_real(nombre_corto: str) -> str:
    """El Excel recorta los nombres de hoja a 31 caracteres.

    Por `clave`, para que un «movilidad internacional» escrito a mano en
    `hoja_destino` llegue igual.
    """
    for hoja in (config.HOJA_MOVILIDAD, config.HOJA_CIRCULACION):
        if clave(hoja[:31]) == clave(nombre_corto):
            return hoja
    return nombre_corto


def _asegurar_columnas(ws, fila_encabezado: int, nuevas: list[str]) -> dict[str, int]:
    """Añade las columnas de control del maestro si no existen.

    Rellena `origen='manual'` en lo que ya estaba: sin eso, la métrica de
    "convocatorias aportadas por el scraper" no tiene denominador.
    """
    encabezados = [colapsar(c.value) for c in ws[fila_encabezado]]
    indices = {h: i + 1 for i, h in enumerate(encabezados) if h}

    for columna in nuevas:
        if columna in indices:
            continue
        destino = len(encabezados) + 1
        ws.cell(row=fila_encabezado, column=destino, value=columna)
        encabezados.append(columna)
        indices[columna] = destino
        if columna == COL_ORIGEN:
            for fila in range(fila_encabezado + 1, ws.max_row + 1):
                if colapsar(ws.cell(row=fila, column=1).value):
                    ws.cell(row=fila, column=destino, value="manual")
    return indices


def _ultima_fila_con_datos(ws, fila_encabezado: int) -> int:
    ultima = fila_encabezado
    for fila in range(fila_encabezado + 1, ws.max_row + 1):
        if colapsar(ws.cell(row=fila, column=1).value):
            ultima = fila
    return ultima


def generar_dataset_front(
    ruta_maestro: Path | None,
    destinos: tuple[Path, ...] | list[Path],
    cache: dict,
    *,
    cliente=None,
    hoy: date | None = None,
) -> tuple[int, list[str]]:
    """Regenera el JSON que consumen los dos frontales desde el maestro.

    Un solo archivo para React y Angular: publicar en uno y no en el otro es
    cómo se desincronizan los datasets.

    **Las dos hojas, no una.** Hasta ahora solo se leía `CirculaciónInt.`, así
    que de las 228 filas del maestro llegaban 70 a la página y las 158 de
    `Movilidad Internacional` —becas, residencias, programas de movilidad—
    eran invisibles desde el primer día. No estaban mal cargadas ni
    descartadas: nadie las leía. Las dos hojas describen lo mismo con
    columnas distintas, y la diferencia que importa es la fecha: un evento
    transcurre entre dos días y una beca se cierra en uno.
    """
    ruta_maestro = ruta_maestro or config.MAESTRO
    hoy = hoy or config.hoy()
    libro = openpyxl.load_workbook(ruta_maestro, data_only=True)

    def col(fila: dict, *nombres: str):
        for n in nombres:
            for h, v in fila.items():
                if clave(h) == clave(n):
                    return v
        return ""

    eventos = []
    sin_coordenadas: list[str] = []

    # `clave()` ignora tildes y mayúsculas, así que «Región Geografica» de una
    # hoja y «Región Geográfica» de la otra caen en el mismo `col()`. Eso
    # ahorra un mapa de alias por hoja; lo que sí cambia es qué columnas
    # existen, y eso se resuelve abajo.
    for prefijo, hoja in (("ei", config.HOJA_CIRCULACION), ("mi", config.HOJA_MOVILIDAD)):
        ws = libro[hoja]
        _, filas = _filas_de_hoja(ws, config.FILA_ENCABEZADO[hoja])
        es_movilidad = hoja == config.HOJA_MOVILIDAD

        for i, fila in enumerate(filas, start=1):
            pais = colapsar(col(fila, "País"))
            # Movilidad no registra ciudad: la beca es del país o del
            # programa, no de un sitio. Se geocodifica por país y el pin cae
            # en su centroide, que es lo correcto y no una ciudad inventada.
            ciudad = "" if es_movilidad else colapsar(col(fila, "Ciudad"))
            punto = geo.coordenadas(pais, ciudad, cache, cliente=cliente)
            nombre = colapsar(col(fila, "Nombre"))
            if punto is None:
                sin_coordenadas.append(nombre)

            if es_movilidad:
                estado = _estado_convocatoria(
                    col(fila, "Fecha límite"),
                    hoy,
                    col(fila, "Estado Actual de las Inscripciones"),
                )
            else:
                estado = _estado_evento(
                    col(fila, "Fecha inicio evento"),
                    col(fila, "Fecha fin evento"),
                    hoy,
                    col(fila, "Estado Automatico", "Estado Actual del Evento"),
                )

            eventos.append(
                {
                    "id": f"{prefijo}-{i:03d}",
                    # De qué hoja salió. La página lo usa para saber que una
                    # beca sin fechas de evento no es un dato incompleto.
                    "origen": "movilidad" if es_movilidad else "circulacion",
                    "nombre": nombre,
                    "estado": estado,
                    "edicion": colapsar(col(fila, "Edición")),
                    "pais": pais,
                    "ciudad": ciudad,
                    "region": colapsar(col(fila, "Región Geográfica")),
                    "tipo": colapsar(col(fila, "Tipo de evento", "Tipo")),
                    "frecuencia": colapsar(col(fila, "Frecuencia")),
                    "fechaInicio": _fecha_front(col(fila, "Fecha inicio evento")),
                    "fechaFin": _fecha_front(col(fila, "Fecha fin evento")),
                    "fechaLimite": _fecha_front(
                        col(fila, "Fecha límite inscripcion", "Fecha límite")
                    ),
                    "sector": colapsar(col(fila, "Sector")),
                    "disciplina": colapsar(col(fila, "Disciplina")),
                    "organizador": colapsar(col(fila, "Organizador")),
                    "modalidad": colapsar(col(fila, "Modalidad")),
                    "web": colapsar(col(fila, "Pagina Web")),
                    "inscripcion": colapsar(col(fila, "Enlace de inscripción")),
                    # Solo en Movilidad. Se emiten siempre para que la ficha
                    # del front no tenga que mirar de qué hoja viene.
                    "idioma": colapsar(col(fila, "Idioma")),
                    "cantidad": colapsar(col(fila, "Cantidad de becas")),
                    "duracion": colapsar(col(fila, "Duración del programa")),
                    "enfoque": colapsar(col(fila, "Enfoque diferencial")),
                    "lat": punto[0] if punto else None,
                    "lng": punto[1] if punto else None,
                    "ambito": vocabulario.ambito(pais),
                }
            )

    contenido = json.dumps(eventos, ensure_ascii=False, indent=2) + "\n"
    for destino in destinos:
        destino.parent.mkdir(parents=True, exist_ok=True)
        destino.write_text(contenido, encoding="utf-8")
    return len(eventos), sin_coordenadas


def cmd_publicar(args) -> int:
    entrada = Path(args.entrada)
    if not entrada.exists():
        print(f"ERROR: no existe {entrada}")
        return 1

    ruta_maestro = Path(args.maestro) if args.maestro else config.MAESTRO
    if not ruta_maestro.exists():
        print(f"ERROR: no existe el maestro {ruta_maestro}")
        return 1

    # Un maestro abierto en Excel está bloqueado: mejor abortar con un mensaje
    # claro que fallar a mitad de escritura.
    lock = ruta_maestro.parent / f"~${ruta_maestro.name}"
    if lock.exists():
        print(f"ERROR: el maestro parece abierto en Excel ({lock.name}). Ciérralo.")
        return 1

    por_hoja, meta = leer_cola(entrada)
    hoy = config.hoy()

    aprobadas: dict[str, list[dict]] = {}
    sin_revisor: list[str] = []
    sin_destino: list[tuple[str, str]] = []
    rechazadas: list[dict] = []
    ya_publicadas: list[str] = []
    pendientes = 0

    # Correr `publicar` dos veces sobre la misma cola no debe duplicar filas en
    # el maestro: el historial de decisiones dice qué se insertó ya.
    ruta_decisiones = ruta_decisiones_para(args.maestro, args.decisiones)
    historial = decisiones.por_hash(ruta_decisiones)

    for nombre_hoja, filas in por_hoja.items():
        for fila in filas:
            estado_revision = clave(fila.get("estado_revision", ""))
            if estado_revision == "aprobada":
                hash_fila = _hash_de_fila(fila)
                fila["hash"] = hash_fila
                previa = historial.get(hash_fila)
                if previa and previa.decision == decisiones.APROBADA:
                    ya_publicadas.append(colapsar(fila.get("Nombre", ""))[:70])
                    continue
                if not colapsar(fila.get("revisor", "")) or not colapsar(
                    fila.get("fecha_decision", "")
                ):
                    sin_revisor.append(colapsar(fila.get("Nombre", ""))[:70])
                    continue
                hoja = _hoja_real(nombre_hoja)
                if hoja not in (config.HOJA_MOVILIDAD, config.HOJA_CIRCULACION):
                    sin_destino.append((colapsar(fila.get("Nombre", ""))[:60], hoja or "(vacía)"))
                    continue
                aprobadas.setdefault(hoja, []).append(fila)
            elif estado_revision == "rechazada":
                rechazadas.append(fila)
            else:
                pendientes += 1

    total_aprobadas = sum(len(v) for v in aprobadas.values())
    print(f"── Publicar desde {entrada.name} ──")
    print(f"  Aprobadas   {total_aprobadas}")
    print(f"  Rechazadas  {len(rechazadas)}")
    print(f"  Pendientes  {pendientes}  (se ignoran)")
    if ruta_decisiones != config.ARCHIVO_DECISIONES:
        print(f"  Decisiones  {ruta_decisiones.name}  (no el historial real)")
    if ya_publicadas:
        print(f"  Ya publicadas {len(ya_publicadas)}  (se omiten: están en "
              f"decisiones.jsonl)")

    # Guardia de región. La página agrupa por región, así que una fila sin
    # región —o con una fuera del catálogo— no se puede listar: su pin sale en
    # el mapa pero no aparece en ninguna lista. Insertarla deja datos
    # inservibles en el maestro sin que nadie se entere, así que se aborta.
    sin_region: list[tuple[str, str]] = []
    if aprobadas:
        vocab = maestro.leer_vocabularios(ruta_maestro)
        catalogo = vocab.get("Región Geográfica") or vocab.get("Región Geografica") or []
        validas = {clave(r) for r in catalogo}
        for filas in aprobadas.values():
            for fila in filas:
                valor = ""
                for encabezado, contenido in fila.items():
                    if clave(encabezado) == "region geografica":
                        valor = colapsar(contenido)
                        break
                if not valor or clave(valor) not in validas:
                    sin_region.append(
                        (colapsar(fila.get("Nombre", ""))[:60], valor or "(vacía)")
                    )

    if sin_region:
        print(f"\nERROR: {len(sin_region)} filas aprobadas sin una "
              f"`Región Geográfica` del catálogo. La página agrupa por región: "
              f"sin ella la convocatoria no aparece en ninguna lista.")
        for nombre, valor in sin_region[:10]:
            print(f"    - {nombre}  [{valor}]")
        print(f"  Valores válidos: {', '.join(catalogo)}")
        return 1

    if sin_revisor:
        print(f"\nERROR: {len(sin_revisor)} filas aprobadas sin `revisor` o "
              f"`fecha_decision`. DI-GSI-010 exige saber quién autorizó:")
        for nombre in sin_revisor[:10]:
            print(f"    - {nombre}")
        print("  Completa esas dos columnas y vuelve a correr.")
        return 1

    if sin_destino:
        print(f"\nERROR: {len(sin_destino)} filas aprobadas sin una `hoja_destino` "
              f"válida: no se sabe en qué hoja del maestro insertarlas.")
        for nombre, valor in sin_destino[:10]:
            print(f"    - {nombre}  [{valor}]")
        print(f"  Valores válidos: {config.HOJA_MOVILIDAD}, {config.HOJA_CIRCULACION}")
        return 1

    hash_actual = hash_archivo(ruta_maestro)
    if meta.get("hash_maestro") and meta["hash_maestro"] != hash_actual:
        print(f"\nADVERTENCIA: el maestro cambió desde la detección "
              f"(era {meta['hash_maestro']}, ahora {hash_actual}).")
        if not args.simulacro:
            print("  Revisa que nadie haya editado el archivo y vuelve a correr "
                  "la detección, o publica con --simulacro para ver el efecto.")
            return 1

    if args.simulacro:
        for hoja, filas in aprobadas.items():
            print(f"\n  {hoja}: insertaría {len(filas)} filas")
            for fila in filas[:10]:
                print(f"    + {colapsar(fila.get('Nombre', ''))[:70]}")
        print("\n  (simulacro: no se escribió nada)")
        return 0

    if not total_aprobadas:
        print("\nNada aprobado: no se toca el maestro.")
        _anotar_decisiones(aprobadas, rechazadas, meta, ruta_decisiones)
        return 0

    config.DIR_RESPALDOS.mkdir(parents=True, exist_ok=True)
    respaldo = config.DIR_RESPALDOS / f"maestro_{config.sello_corrida()}.xlsx"
    shutil.copy2(ruta_maestro, respaldo)
    print(f"\n  Respaldo    {respaldo}")

    libro = openpyxl.load_workbook(ruta_maestro)
    insertadas = 0

    for hoja, filas in aprobadas.items():
        ws = libro[hoja]
        fila_enc = config.FILA_ENCABEZADO[hoja]
        indices = _asegurar_columnas(ws, fila_enc, [COL_FECHA_REGISTRO, COL_ORIGEN])
        destino = _ultima_fila_con_datos(ws, fila_enc) + 1

        for fila in filas:
            # Por `clave` y no por el texto exacto: en NUEVAS las dos hojas
            # comparten las columnas que se llaman casi igual, y la «Pagina
            # Web» de Circulación llega como «Página Web».
            por_clave = {clave(h): v for h, v in fila.items()}
            for encabezado, columna in indices.items():
                if encabezado in (COL_FECHA_REGISTRO, COL_ORIGEN):
                    continue
                if encabezado in COLUMNAS_CONTROL:
                    continue
                valor = por_clave.get(clave(encabezado))
                if valor not in (None, ""):
                    ws.cell(row=destino, column=columna, value=valor)
            ws.cell(row=destino, column=indices[COL_FECHA_REGISTRO], value=hoy)
            ws.cell(row=destino, column=indices[COL_ORIGEN], value="scraper")
            destino += 1
            insertadas += 1

        print(f"  {hoja}: +{len(filas)} filas (desde la {destino - len(filas)})")

    libro.save(ruta_maestro)
    print(f"  Maestro     {insertadas} filas insertadas")
    print("  Nota: no se modificaron los `ref` de Tabla1/Tabla2 a propósito.")

    # Las decisiones se anotan AQUÍ, inmediatamente después de guardar el
    # maestro y antes de la geocodificación, que hace 1 petición/s y puede
    # tardar minutos. Si se anotaran al final, un Ctrl-C en medio dejaría las
    # filas en el maestro y nada en el historial: al reintentar, o aborta por
    # hash cambiado o vuelve a insertar todo.
    _anotar_decisiones(aprobadas, rechazadas, meta, ruta_decisiones)

    cache = geo.cargar_cache()
    ts_front = config.dataset_ts()
    if ts_front is None:
        # Ruidoso a propósito: sin la siembra, perder la caché significa volver
        # a geocodificar 67 filas una por segundo, o publicarlas sin pin.
        print("  AVISO: no se encontró el dataset embebido del front; no se "
              "pudieron recuperar las coordenadas hechas a mano.")
        print(f"         Buscado en: "
              f"{', '.join(str(r.relative_to(config.RAIZ_REPO)) for r in config.CANDIDATOS_DATASET_TS)}")
    else:
        sembradas = geo.sembrar_desde_dataset(ts_front, cache)
        if sembradas:
            print(f"  Geocaché    {sembradas} coordenadas recuperadas de "
                  f"{ts_front.relative_to(config.RAIZ_REPO)}")

    cliente = None
    if not args.sin_geo:
        from .red import Cliente

        cliente = Cliente()

    total, sin_coords = generar_dataset_front(
        ruta_maestro, config.DATASETS_FRONT, cache, cliente=cliente, hoy=hoy
    )
    geo.guardar_cache(cache)
    for destino in config.DATASETS_FRONT:
        print(f"  Dataset     {destino.relative_to(config.RAIZ_REPO)} ({total} eventos)")
    if sin_coords:
        print(f"  Sin coordenadas: {len(sin_coords)} "
              f"(se publican sin pin, no se inventan)")
        for nombre in sin_coords[:5]:
            print(f"    - {nombre[:70]}")

    print("\n  El commit y el despliegue los decide una persona: nada se subió.")
    return 0


def _anotar_decisiones(
    aprobadas: dict, rechazadas: list, meta: dict, ruta: Path | None = None
) -> None:
    registros = []
    for hoja, filas in aprobadas.items():
        for fila in filas:
            registros.append(
                decisiones.Decision(
                    hash=colapsar(fila.get("hash", "")),
                    decision=decisiones.APROBADA,
                    nombre=colapsar(fila.get("Nombre", "")),
                    fuente=colapsar(fila.get("fuente", "")),
                    url=colapsar(fila.get("fuente_url", "")),
                    hoja_destino=hoja,
                    corrida=meta.get("corrida", ""),
                    revisor=colapsar(fila.get("revisor", "")),
                    fecha=colapsar(fila.get("fecha_decision", "")),
                )
            )
    for fila in rechazadas:
        registros.append(
            decisiones.Decision(
                hash=_hash_de_fila(fila),
                decision=decisiones.RECHAZADA,
                nombre=colapsar(fila.get("Nombre", "")),
                fuente=colapsar(fila.get("fuente", "")),
                url=colapsar(fila.get("fuente_url", "")),
                corrida=meta.get("corrida", ""),
                revisor=colapsar(fila.get("revisor", "")),
                fecha=colapsar(fila.get("fecha_decision", "")),
            )
        )
    if registros:
        decisiones.anotar(registros, ruta)
        destino = (ruta or config.ARCHIVO_DECISIONES).name
        print(f"  Decisiones  {len(registros)} anotadas en {destino}")
