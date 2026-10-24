"""Qué aportó cada fuente del catálogo, incluidas las que no se consultaron.

El reporte de corrida solo habla de las fuentes que se llegaron a pedir. En la
corrida 2026-10-22_1209 eso eran 138 de 210: las otras 72 no aparecían en
ningún sitio, así que una fuente podía llevar meses sin consultarse —porque el
sondeo la marcó `no_vigilable` o no supo clasificarla— sin que nadie lo notara.

Esta hoja es una **lista de trabajo**. Su pregunta es práctica: *¿qué fuentes
tengo que ir a mirar yo a mano, porque el sistema no las cubre?* Por eso cada
fuente cae en uno de cuatro grupos que se leen sin saber cómo funciona el
scraper, y el estado técnico (el que usan el reporte y el JSON) queda aparte,
en una columna de detalle.

Se parte del catálogo completo y no de los resultados: las fuentes que faltan
son justo las que hay que mirar.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import parse_qsl, urlencode, urlparse, urlunparse

from ..fuentes_front import derivar_nombre, url_publica
from ..normalizar.texto import colapsar
from ..red import explicar_fallo

# ── Los cuatro grupos ───────────────────────────────────────────────────────
# Dos son para consultar a mano, y se distinguen porque lo que hace una persona
# con cada una es distinto: la primera quizá ni siquiera abra (se prueba y, si
# no abre, se avisa a su administrador o se descarta); la segunda abre bien y
# es donde mirar a mano rinde.
ACCESO_NO = "No se pudo acceder"
NO_SE_LEE = "Se abre, pero no se lee"
NOVEDADES = "Con novedades"
SIN_NOVEDADES = "Sin novedades"

GRUPOS = (ACCESO_NO, NO_SE_LEE, NOVEDADES, SIN_NOVEDADES)
A_MANO = (ACCESO_NO, NO_SE_LEE)

# Lo que dice cada grupo en el resumen de la cabecera.
SIGNIFICADO_GRUPO = {
    ACCESO_NO: (
        "Consultar a mano. El sistema no consigue abrirla: sitio caído, "
        "certificado roto o acceso rechazado."
    ),
    NO_SE_LEE: (
        "Consultar a mano. Abre en el navegador, pero el sistema no puede "
        "leerla: su robots.txt lo prohíbe o no tiene un listado."
    ),
    NOVEDADES: "Ya tienen convocatorias nuevas en las hojas de arriba.",
    SIN_NOVEDADES: "El sistema las revisa; esta vez no trajeron nada nuevo.",
}

# El estado técnico, que es el que usan reporte.md y reporte.json. Va en orden
# de «más urgente» a «menos»: una fuente que falla es trabajo pendiente y una
# que aporta es solo una confirmación.
ORDEN = (
    "error",
    "sin resultados",
    "no consultada",
    "desactivada",
    "sin novedad",
    "sin cambios",
    "aporta",
)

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

# Qué es el error cuando el servidor SÍ contestó. Solo para la forma exacta
# `HTTP NNN` que produce `red.Cliente`; el resto de motivos pasa por
# `explicar_fallo`.
_HTTP = {
    401: "el sitio exige acceso y no deja entrar al sistema (HTTP 401)",
    403: "el sitio rechaza al sistema (HTTP 403)",
    404: "esa página ya no existe (HTTP 404)",
    412: "el sitio rechaza al sistema (HTTP 412)",
    429: "el sitio limita las peticiones (HTTP 429)",
    500: "error del servidor (HTTP 500)",
    502: "error del servidor (HTTP 502)",
    503: "el servidor no estaba disponible (HTTP 503)",
    504: "el servidor tardó demasiado en responder (HTTP 504)",
}

# Parámetros de seguimiento que no aportan nada a un enlace que se va a abrir
# a mano, y que a veces apuntan a una página de la tienda del sitio.
_SEGUIMIENTO = {
    "srsltid", "fbclid", "gclid", "mc_cid", "mc_eid",
    "utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content",
}


@dataclass
class FilaFuente:
    id: str
    nivel: str
    dominio: str
    estado: str  # el estado TÉCNICO: error, sin resultados, aporta…
    detalle: str  # el motivo técnico, para reporte.md y reporte.json
    encontrados: int
    nuevos: int
    descartados: int
    via: str
    corridas_sin_aportar: int
    url_consultada: str  # la que lee el scraper (un feed, un wp-json…)

    # Lo que lee una persona. Todo con valor por defecto: así se pueden seguir
    # construyendo filas con solo lo técnico.
    nombre: str = ""
    grupo: str = SIN_NOVEDADES
    novedad: str = ""
    enlace: str = ""  # la página a la que ir a consultar
    sitio: str = ""  # el origen del sitio
    en_base: int = 0  # cuántas convocatorias de esta fuente hay en la base
    ya_tenemos: str = ""  # cuáles, por nombre: qué buscar al consultarla
    va_en: str = ""  # a qué hoja del maestro iría lo que se encuentre

    @property
    def a_mano(self) -> bool:
        return self.grupo in A_MANO

    @property
    def peso(self) -> int:
        return ORDEN.index(self.estado) if self.estado in ORDEN else len(ORDEN)


# ── Enlaces ─────────────────────────────────────────────────────────────────
def limpiar_url(url: str) -> str:
    """El enlace sin seguimiento ni fragmento de texto resaltado.

    Solo para mostrar y abrir a mano. Quita lo que no cambia la página
    —`srsltid`, `utm_*`, `#:~:text=`— y deja el resto de la consulta intacta.
    Algo que no es http(s) se descarta: un enlace en una hoja de cálculo se
    abre con un clic, y `file:` o `javascript:` no deben llegar ahí.
    """
    url = colapsar(url)
    p = urlparse(url)
    if p.scheme not in ("http", "https") or not p.netloc:
        return ""
    consulta = [(k, v) for k, v in parse_qsl(p.query, keep_blank_values=True)
                if k.lower() not in _SEGUIMIENTO]
    fragmento = "" if p.fragment.startswith(":~:") else p.fragment
    return urlunparse((p.scheme, p.netloc, p.path, p.params, urlencode(consulta), fragmento))


def _origen(url: str) -> str:
    p = urlparse(url)
    return f"{p.scheme}://{p.netloc}" if p.scheme in ("http", "https") and p.netloc else ""


# ── Qué le decimos a la persona ─────────────────────────────────────────────
def _frase_error(error: str, racha: int) -> str:
    """El error de una consulta, dicho para una persona y con su historia.

    `racha` son las corridas seguidas con error, esta incluida. Una sola vez
    suele ser pasajero —de las 5 caídas de la corrida 2026-10-23_0759, tres
    eran 503 y 401 de sitios que el día anterior respondían bien—, y decirlo
    evita que alguien dé por muerto un sitio que solo estaba ocupado.
    """
    texto = colapsar(error)
    if texto.startswith("HTTP ") and texto[5:].isdigit():
        texto = _HTTP.get(int(texto[5:]), f"el sitio respondió con un error ({texto})")
    else:
        texto = explicar_fallo(texto)
    if racha <= 1:
        return f"{texto} (primera vez: suele ser pasajero, el sistema reintenta en la próxima corrida)"
    return f"{texto} (lleva {racha} corridas seguidas fallando)"


def _frase_no_leida(motivo: str, acceso: str) -> str:
    """Por qué el sistema no lee una fuente que sí abre."""
    m = colapsar(motivo)
    if "robots" in m:
        return "su robots.txt no permite rastrearla automáticamente"
    if "red social" in m or "formulario" in m:
        return "es una red social o un formulario: no se puede leer de forma fiable"
    if m.startswith("sin página de listado"):
        return "no se encontró una página de convocatorias que el sistema pueda leer"
    if m.startswith("feed sin entradas"):
        return "su feed está vacío: no publica entradas"
    return explicar_fallo(m) or f"el sistema no encontró por dónde leerla ({acceso})"


def _hoja_destino(f) -> str:
    hojas = [h for h in (f.hojas or ([f.hoja_destino] if f.hoja_destino else [])) if h]
    cortas = {"Movilidad Internacional": "Movilidad", "CirculaciónInt.": "Circulación"}
    nombres = sorted({cortas.get(h, h) for h in hojas})
    if len(nombres) > 1:
        return "Ambas"
    return nombres[0] if nombres else "Movilidad"


def clasificar(f, r, racha: int) -> tuple[str, str, str, str]:
    """(estado técnico, grupo, novedad, detalle técnico) de una fuente.

    `r` es el resultado de la corrida, o None si la fuente no se consultó.
    """
    if r is None:
        # El sondeo apunta `desconocido` a lo que nunca consiguió abrir; es la
        # marca estable de «no hay conexión», con la fuente activa o apagada.
        sin_conexion = f.acceso == "desconocido"
        if not f.activa:
            # Apagada a mano. Si lo que no se pudo fue conectar, es «no se pudo
            # acceder»; si la desactivó una persona por otra razón (un listado
            # sin fecha límite, un robots.txt), el sitio abre y es «no se lee».
            motivo = colapsar(f.motivo) or "apagada a mano en el catálogo"
            grupo = ACCESO_NO if sin_conexion else NO_SE_LEE
            return "desactivada", grupo, f"Desactivada: {motivo}", f.curada or motivo
        if sin_conexion:
            return ("no consultada", ACCESO_NO,
                    f"No se pudo abrir: {explicar_fallo(f.motivo) or 'sin respuesta'}",
                    colapsar(f.motivo))
        return ("no consultada", NO_SE_LEE,
                f"Consultar a mano: {_frase_no_leida(f.motivo, f.acceso)}",
                colapsar(f.motivo) or f.acceso)

    nuevos, desc = len(r.nuevos), len(r.descartados)
    fallidas = getattr(r, "paginas_fallidas", 0)

    if r.error:
        return ("error", ACCESO_NO, f"No se pudo acceder: {_frase_error(r.error, racha)}",
                colapsar(r.error))
    if r.sin_cambios:
        via = (getattr(r, "via", "") or "")
        det = ("ninguna página nueva en el sitemap" if via.startswith("sitemap")
               else "el sitio respondió 304")
        return "sin cambios", SIN_NOVEDADES, "Sin cambios desde la última revisión", det
    if r.encontrados == 0:
        nota = getattr(r, "nota", "")
        return ("sin resultados", NO_SE_LEE,
                "Consultar a mano: " + (nota or "se abre, pero el sistema no encontró "
                                        "ninguna convocatoria que leer"),
                nota or "0 items")
    if nuevos:
        plural = "convocatoria nueva" if nuevos == 1 else "convocatorias nuevas"
        extra = f" · {fallidas} páginas no respondieron" if fallidas else ""
        return ("aporta", NOVEDADES, f"{nuevos} {plural} para revisar{extra}",
                f"{nuevos} nuevas de {r.encontrados} items{extra}")
    extra = f" · {fallidas} páginas no respondieron" if fallidas else ""
    return ("sin novedad", SIN_NOVEDADES,
            f"Revisada: {r.encontrados} publicaciones, ninguna convocatoria nueva{extra}",
            f"{r.encontrados} items, los {desc} descartados{extra}")


# ── Historia ────────────────────────────────────────────────────────────────
def errores_previos(carpeta_salidas: Path, corrida: str, n: int = 6) -> dict[str, int]:
    """Cuántas corridas seguidas, ANTES de `corrida`, falló cada fuente.

    Sale de los `reporte.json` de las corridas anteriores, que ya guardan el
    resultado de cada fuente. No hace falta una columna más en el estado: lo
    que se quiere saber es lo que realmente pasó en cada corrida, y eso ya está
    escrito. Si la carpeta no existe o un reporte no se lee, esa corrida
    simplemente no cuenta: peor caso, una caída se presenta como «primera vez».
    """
    if not carpeta_salidas.exists():
        return {}
    carpetas = sorted(
        (p for p in carpeta_salidas.iterdir() if p.is_dir() and p.name < corrida),
        key=lambda p: p.name,
        reverse=True,
    )[:n]
    previas: list[dict[str, str]] = []
    for c in carpetas:
        try:
            datos = json.loads((c / "reporte.json").read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            continue
        previas.append({f["id"]: f.get("error", "") for f in datos.get("fuentes", [])})

    racha: dict[str, int] = {}
    for fuente in {i for corrida_previa in previas for i in corrida_previa}:
        seguidas = 0
        for corrida_previa in previas:
            if fuente not in corrida_previa or not corrida_previa[fuente]:
                break  # no se consultó o respondió bien: se corta la racha
            seguidas += 1
        racha[fuente] = seguidas
    return racha


# ── Construcción ────────────────────────────────────────────────────────────
def construir(todas, resultados, estado, registros=None, previos=None) -> list[FilaFuente]:
    """Una fila por fuente del catálogo, consultada o no, lista para trabajar.

    `todas` es `registro.cargar_todas()` —el catálogo entero—, no la lista
    filtrada que recibe la corrida: ahí está la diferencia entre las 210 y
    las 138, que es el dato que se busca.

    `registros` son las filas del maestro: con ellas se cuenta cuántas
    convocatorias de la base vienen de cada fuente, que es lo que ordena el
    trabajo a mano (más vale mirar primero la fuente que ya te dio cinco que la
    que te dio una). `previos` es el resultado de `errores_previos`.
    """
    por_id = {r.fuente_id: r for r in resultados}
    previos = previos or {}

    por_dominio: dict[str, list] = {}
    for reg in registros or []:
        if reg.dominio:
            por_dominio.setdefault(reg.dominio, []).append(reg)

    filas: list[FilaFuente] = []
    for f in todas:
        r = por_id.get(f.id)
        salud = estado.fuentes.get(f.id) if estado else None
        sin_aportar = salud.corridas_sin_resultados if salud else 0

        racha = previos.get(f.id, 0) + 1 if (r is not None and r.error) else 0
        est, grupo, novedad, detalle = clasificar(f, r, racha)

        propias = por_dominio.get(f.dominio, [])
        nombres = [colapsar(p.nombre) for p in propias if colapsar(p.nombre)]
        ya = " · ".join(nombres[:3]) + (f" (+{len(nombres) - 3} más)" if len(nombres) > 3 else "")

        enlace = limpiar_url(url_publica(f)) or limpiar_url(f"https://{f.dominio}")
        sitio = _origen(limpiar_url(f.url)) or _origen(enlace)

        filas.append(FilaFuente(
            id=f.id, nivel=f.nivel, dominio=f.dominio, estado=est, detalle=detalle,
            encontrados=r.encontrados if r else 0,
            nuevos=len(r.nuevos) if r else 0,
            descartados=len(r.descartados) if r else 0,
            via=(r.via if r else "") or "",
            corridas_sin_aportar=sin_aportar,
            url_consultada=f.objetivo if r else "",
            nombre=f.nombre or derivar_nombre(f.dominio) or f.id,
            grupo=grupo, novedad=novedad, enlace=enlace, sitio=sitio,
            en_base=len(propias), ya_tenemos=ya, va_en=_hoja_destino(f),
        ))

    # El orden de trabajo: lo que hay que mirar a mano primero y, dentro de
    # cada grupo, lo que más peso tiene en la base. Quien filtre o reordene lo
    # hará encima de este punto de partida.
    filas.sort(key=lambda x: (
        GRUPOS.index(x.grupo),
        -x.en_base if x.a_mano else -x.nuevos,
        x.nombre.lower(),
    ))
    return filas


def resumen(filas: list[FilaFuente]) -> dict[str, int]:
    """Las cifras de cabecera, en el orden en que se leen."""
    cuenta = {e: sum(1 for f in filas if f.estado == e) for e in ORDEN}
    grupos = {g: sum(1 for f in filas if f.grupo == g) for g in GRUPOS}
    return {
        "configuradas": len(filas),
        "consultadas": sum(
            1 for f in filas if f.estado not in ("no consultada", "desactivada")
        ),
        "aportaron": cuenta["aporta"],
        "trajeron_items": sum(1 for f in filas if f.encontrados > 0),
        "a_mano": sum(1 for f in filas if f.a_mano),
        "grupos": grupos,
        **cuenta,
    }
