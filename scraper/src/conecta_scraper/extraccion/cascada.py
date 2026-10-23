"""Una fuente, una corrida: descarga, extrae y aplica el criterio de novedad.

El criterio de "convocatoria nueva" se cumple con **las tres** condiciones, y
está aquí porque es la única parte del scraper que decide qué llega a la cola
de revisión:

1. El texto contiene una palabra de convocatoria.
2. Se extrajo al menos una fecha futura respecto al día de la corrida.
3. La clave no existe ni en el Excel maestro ni en el historial de decisiones.

Sin las tres, no se reporta. Es lo que separa "detectó una convocatoria" de
"cambió el banner de cookies".
"""

from __future__ import annotations

import hashlib
from dataclasses import dataclass, field

from .. import config, dedup
from ..modelo import Candidato, Contexto
from ..normalizar import vocabulario
from ..normalizar.enlaces import dominio_de
from . import feeds, html as mod_html, jsonld, sitemap, wpjson
from .sitemap import MAX_VISTAS

LIMITE_SNAPSHOT = 400_000


@dataclass
class Resultado:
    fuente_id: str
    encontrados: int = 0
    nuevos: list[Candidato] = field(default_factory=list)
    descartados: list[tuple[str, str]] = field(default_factory=list)
    error: str = ""
    sin_cambios: bool = False
    via: str = ""
    recortado: int = 0
    # Solo sitemap: páginas que se pidieron y no contestaron. No son un error
    # de la fuente —el sitemap sí abrió—, pero conviene que el reporte las
    # cuente, porque una fuente que pierde la mitad de sus páginas está mal.
    paginas_fallidas: int = 0
    # Lo que el informe debe decir de esta fuente cuando «0 items» necesita
    # explicación. Un sitemap sin ninguna URL reciente que parezca convocatoria
    # no está roto, y «5 corridas sin devolver nada» sonaba a que sí.
    nota: str = ""

    @property
    def resumen(self) -> str:
        if self.error:
            return f"error: {self.error}"
        if self.sin_cambios:
            return "sin cambios (304)"
        return f"{self.encontrados} encontrados, {len(self.nuevos)} nuevos"


def _guardar_snapshot(corrida: str, fuente_id: str, texto: str) -> None:
    """Deja el crudo en disco para poder auditar por qué el scraper dijo lo que dijo."""
    carpeta = config.DIR_SNAPSHOTS / corrida
    carpeta.mkdir(parents=True, exist_ok=True)
    (carpeta / f"{fuente_id}.txt").write_text(
        texto[:LIMITE_SNAPSHOT], encoding="utf-8", errors="replace"
    )


def _extraer(acceso: str, texto: str, fuente, ctx: Contexto) -> tuple[list[Candidato], str]:
    """Elige extractor por vía de acceso, con JSON-LD como red de seguridad."""
    if acceso == "feed":
        return feeds.extraer(texto, fuente, ctx), "feed"
    if acceso in ("wpjson", "api"):
        return wpjson.extraer(texto, fuente, ctx), acceso
    if acceso == "jsonld":
        return jsonld.extraer(texto, fuente, ctx), "jsonld"

    # html / playwright / sitemap: primero los selectores declarados; si la
    # fuente no los tiene (o ya no casan), el JSON-LD de la misma página.
    por_selectores = mod_html.extraer(texto, fuente, ctx)
    if por_selectores:
        return por_selectores, "html"
    return jsonld.extraer(texto, fuente, ctx), "jsonld"


def procesar(
    fuente,
    cliente,
    ctx: Contexto,
    estado,
    indice: dedup.Indice,
    corrida: str,
    *,
    guardar_snapshot: bool = True,
) -> Resultado:
    resultado = Resultado(fuente_id=fuente.id)

    if not fuente.extraible:
        resultado.error = fuente.motivo or f"sin vía de extracción ({fuente.acceso})"
        return resultado

    urls = fuente.urls_a_consultar()
    if not urls:
        resultado.error = "sin URL que consultar"
        return resultado

    salud = estado.salud(fuente.id)
    partes: list[str] = []

    es_sitemap = fuente.usa_sitemap

    for i, url in enumerate(urls):
        if fuente.js:
            # Por el cliente y no directo: así el navegador pasa por robots.txt
            # y por el límite de una petición por segundo, que antes se
            # saltaba.
            respuesta = cliente.obtener_navegador(
                url,
                renderizar=True,
                espera_selector=(fuente.selectores or {}).get("item", ""),
            )
            if not respuesta.ok or not respuesta.texto:
                resultado.error = respuesta.motivo or "el navegador no devolvió contenido"
                break
            partes.append(respuesta.texto)
            continue

        # El GET condicional solo tiene sentido en la primera página: es la
        # que no cambia cuando no hay novedades. Salvo en un sitemap: allí un
        # 304 pararía el trabajo pendiente, porque cada corrida solo descarga
        # un tope de páginas y el resto espera a la siguiente.
        condicional = i == 0 and not es_sitemap
        respuesta = cliente.obtener(
            url,
            etag=salud.etag if condicional else "",
            last_modified=salud.last_modified if condicional else "",
            navegador=fuente.via_navegador,
        )
        if respuesta.motivo == "sin_cambios":
            resultado.sin_cambios = True
            estado.registrar(fuente.id, salud.items_ultima_corrida)
            return resultado
        if not respuesta.ok:
            if i == 0:
                resultado.error = respuesta.motivo
                estado.registrar(fuente.id, 0, respuesta.motivo)
                return resultado
            break  # una página siguiente que falla no invalida la primera

        if i == 0:
            salud.etag = respuesta.etag
            salud.last_modified = respuesta.last_modified
        partes.append(respuesta.texto)

    texto = "\n".join(partes)
    if not texto:
        resultado.error = resultado.error or "respuesta vacía"
        estado.registrar(fuente.id, 0, resultado.error)
        return resultado

    # Un selector mal escrito o un HTML corrupto no puede tumbar la corrida:
    # sin esto, una sola fuente mala se llevaba el Excel de cola, los reportes,
    # los ETag y la salud de todas las fuentes ya procesadas.
    try:
        if es_sitemap:
            # El sitemap solo da URLs: hay que descargar las páginas, y para
            # eso hace falta el cliente (robots, tasa, navegador).
            sm = sitemap.extraer(texto, fuente, ctx, cliente, set(salud.urls_vistas))
            candidatos, via = sm.candidatos, "sitemap"
        else:
            sm = None
            candidatos, via = _extraer(fuente.acceso, texto, fuente, ctx)
    except Exception as e:  # noqa: BLE001 — se reporta por fuente, no se propaga
        resultado.error = f"fallo al extraer: {type(e).__name__}: {e}"
        estado.registrar(fuente.id, 0, resultado.error)
        return resultado

    if sm is not None:
        resultado.paginas_fallidas = sm.fallidas
        if sm.urls_candidatas == 0:
            resultado.nota = (
                f"el sitemap abrió con {sm.urls_total} URLs y ninguna parece una "
                "convocatoria reciente"
            )
        if sm.sin_novedades:
            # Todo lo candidato ya se descargó en corridas anteriores. Es lo
            # mismo que un 304: una fuente al día, no una fuente muda.
            resultado.sin_cambios = True
            resultado.via = "sitemap"
            estado.registrar(fuente.id, salud.items_ultima_corrida)
            return resultado
        # Lo visto se acumula, con tope: el estado se reescribe en cada
        # corrida y no puede crecer sin límite.
        salud.urls_vistas = (salud.urls_vistas + sorted(sm.vistas_nuevas))[-MAX_VISTAS:]

        if sm.descargadas == 0 and sm.fallidas > 0:
            # El sitemap abrió pero no se pudo leer ni una página. Sin esto
            # quedaba como «sin resultados» y, a las dos corridas, «para
            # revisar»: una fuente que parece muda cuando en realidad el
            # problema son sus páginas (un WAF que rechaza con 412, un host
            # que corta las conexiones).
            resultado.error = (
                f"el sitemap abrió, pero ninguna de las {sm.fallidas} páginas contestó"
            )
            estado.registrar(fuente.id, 0, resultado.error)
            return resultado

    resultado.encontrados = len(candidatos)
    resultado.via = via + (
        " · navegador" if dominio_de(fuente.objetivo) in cliente.hosts_navegador else ""
    )
    salud.hash_contenido = hashlib.sha1(texto.encode("utf-8", "replace")).hexdigest()[:16]

    for candidato in candidatos:
        if not candidato.palabra_disparo:
            resultado.descartados.append((candidato.nombre, "sin palabra de convocatoria"))
            continue
        # Antes de la fecha, no después: una nota de ganadores con fecha vieja
        # debe quedar como «anuncia resultados» y no como «sin fecha futura»,
        # que es lo que diría de una convocatoria cerrada.
        if vocabulario.anuncia_resultado(candidato.nombre):
            resultado.descartados.append((candidato.nombre, vocabulario.MOTIVO_RESULTADO))
            continue
        if not candidato.vence_en_el_futuro(ctx.hoy):
            resultado.descartados.append((candidato.nombre, "sin fecha futura"))
            continue
        motivo = dedup.motivo_descarte(candidato, indice)
        if motivo:
            resultado.descartados.append((candidato.nombre, motivo))
            continue
        indice.agregar_candidato(candidato)
        resultado.nuevos.append(candidato)

    if len(resultado.nuevos) > config.MAX_CANDIDATOS_POR_FUENTE:
        resultado.recortado = len(resultado.nuevos) - config.MAX_CANDIDATOS_POR_FUENTE
        resultado.nuevos = resultado.nuevos[: config.MAX_CANDIDATOS_POR_FUENTE]

    # La salud se mide por lo EXTRAÍDO, no por lo nuevo: una fuente puede
    # extraer bien y no traer nada nuevo durante semanas sin estar rota.
    estado.registrar(fuente.id, resultado.encontrados)

    if guardar_snapshot and resultado.nuevos:
        _guardar_snapshot(corrida, fuente.id, texto)

    return resultado
