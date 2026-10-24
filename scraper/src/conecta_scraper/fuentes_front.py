"""Catálogo de fuentes para la grilla del frontal.

La página principal muestra las 210 fuentes que se vigilan para que una persona
pueda entrar al sitio y hacerle seguimiento. Ese catálogo NO se escribe a mano:
se genera desde los dos YAML de `fuentes/`, que son la única fuente de verdad
sobre qué se vigila y cómo. Mantener una copia a mano garantizaba que se
desincronizara con la primera corrida de `fuentes-init`.

Dos cosas que el YAML no trae listas para enseñar y aquí se resuelven:

- **El nombre.** Las 190 fuentes de Nivel B se generan desde los dominios del
  Excel maestro y nunca tuvieron nombre. Se deriva del dominio partiéndolo en
  palabras; no se inventa ningún nombre de organización que no esté en el
  dominio, así que un dominio opaco queda feo pero legible, y eso es preferible
  a esconderlo.
- **El enlace.** `url_listado` es la unidad de vigilancia del scraper, y en 81
  de las 210 fuentes es un feed RSS o un `/wp-json/`: mandar ahí a una persona
  le muestra XML crudo. Para la grilla se prefiere una página de verdad.
"""

from __future__ import annotations

import argparse
import re
from functools import lru_cache
from pathlib import Path

from . import config, registro
from .red import explicar_fallo
from .normalizar.texto import clave

# Palabras que aparecen PEGADAS dentro de estos dominios, más unas pocas del
# mismo campo semántico para cuando el maestro crezca. No es un diccionario
# general: solo sirve para saber dónde cortar. Lo que no esté aquí se queda
# junto, que es feo pero nunca inventa una palabra que el dominio no tenga.
VOCABULARIO = frozenset(
    # Convocatorias y eventos
    "festival festiwal fest fringe fiesta feria feira fira fair mercado market "
    "bienal biennale biennial congreso congress conference encuentro expo "
    "showcase prize premio award awards scholarship scholarships scholars "
    "fellowship fellowships becas residency residencia convocatoria "
    "week weekend days dias "
    # Disciplinas
    "art arts arte artes artesania artesanato film filmmakers cine cinema "
    "doc docs foto photo photography music jazz sound dance danse indie "
    "theatre theater teatro book books poetry media gallery museum museo "
    "design graphic folk opera grammy celtic "
    # Instituciones
    "foundation fundacion fondation fund council centre center centro casa "
    "studio atelier company instituto institute universidad university campus "
    "academy academia connection research history service "
    # Adjetivos, lugares y palabras sueltas del corpus
    "international internacional iberoamericano nacional national mundial "
    "global cultural cultura kultur culture creative debuts choice chinese "
    "british irish aid young new next classical great escape midsummer summer "
    "winter inverno invierno primavera online public series mania sunny side "
    "roots showing show visions reel ventana sur bici ojo pescado laguna solar "
    "farm aqua women childrens latin panorama agora civica contexto trad tango "
    "fleadh dublin barcelona montreal lyon huelva miami scotland china france "
    "egypt bologna thailand london ireland "
    # Palabras completas que el resto del vocabulario partiría mal: sin ellas
    # salen «Face Book», «Fest Home», «Doc Encia», «Film Makers», «La Tir».
    "facebook festhome docencia filmmakers latir "
    # Conectores: van en minúscula cuando no abren el nombre.
    "de del la el en du of the for at y".split()
)

CONECTORES = frozenset("de del la el en du of the for at y".split())

# Un trozo sin reconocer de 1 o 2 letras casi nunca es una palabra: es el
# vocabulario cortando donde no debía («Fest I Cine» por festicine, «Of Ff»
# por offf). Por debajo de esto se prefiere dejarlo pegado.
MIN_DESCONOCIDO = 3

_DIGITOS_INICIO = re.compile(r"^(\d+)([a-z]+)$")
_DIGITOS_FINAL = re.compile(r"^([a-z]+)(\d+)$")

# Las URL que el scraper consulta pero una persona no debería abrir.
#
# Cada alternativa lleva su límite de segmento (`/`, fin o `?`) para no
# confundir una página con un feed: `/feedback/` y `/feed-the-world/` son
# páginas. Y admite parámetros, que es donde fallaba: con el ancla `$`, un feed
# como `/feeds/posts/rss/?post_category_id=23` o `/?feed=rss2` se colaba como
# «página» y la ficha pública abría XML crudo.
_ENDPOINT = re.compile(
    r"/wp-json/"
    r"|/feeds?(/|$|\?)"
    r"|/rss(/|\.xml|$|\?)"
    r"|/atom(/|\.xml|$|\?)"
    r"|[?&]feed="
    # Joomla: `?format=feed&type=rss`. Lo producía `eventos.unad.edu.co`, y su
    # ficha pública enlazaba a XML crudo.
    r"|[?&]format=(?:feed|rss|atom)(?:&|$)"
    r"|[?&]type=(?:rss|atom)(?:&|$)"
    r"|\.xml($|\?)",
    re.I,
)

# `printWidth` de .prettierrc. El archivo se genera ya formateado como lo
# dejaría Prettier, para que `prettier --write` no lo cambie.
ANCHO_PRETTIER = 100

@lru_cache(maxsize=1)
def _extractor():
    """Separa dominio registrable y sufijo con la Public Suffix List.

    Import tardío: el CLI carga este módulo para TODOS los comandos, y que
    falte una dependencia no debe tumbar `diagnostico`, que es justo el comando
    que sirve para detectarlo. `suffix_list_urls=()` usa la lista empaquetada:
    sin red y con el mismo resultado en cada corrida, que es lo que hace que
    regenerar sin cambios no produzca diff.
    """
    import tldextract

    return tldextract.TLDExtract(suffix_list_urls=())


def _segmentar(trozo: str) -> list[str]:
    """Parte una palabra pegada en palabras del vocabulario.

    Gana la partición con menos trozos SIN reconocer; a igualdad, la que deja
    menos letras sueltas, y luego la de menos piezas. Ese orden es el que hace
    que 'ibermusicas' se quede entero en vez de salir «Iber Music As»: partirlo
    costaría dos trozos desconocidos y dejarlo quieto solo cuesta uno.
    """
    n = len(trozo)
    if not n:
        return []
    memo: dict[tuple[int, bool, bool], tuple[tuple[int, int, int], list[str]]] = {}

    def mejor(i: int, gastado: bool, tras_desconocido: bool):
        if i == n:
            return (0, 0, 0), []
        if (i, gastado, tras_desconocido) in memo:
            return memo[(i, gastado, tras_desconocido)]
        ganador: tuple[tuple[int, int, int], list[str]] | None = None
        # De la pieza más larga a la más corta: a igualdad de coste gana la
        # larga, que es la que respeta la marca ('Festi Cine', no 'Fest Icine').
        for j in range(n, i, -1):
            pieza = trozo[i:j]
            conocida = pieza in VOCABULARIO
            if not conocida and (gastado or j - i < MIN_DESCONOCIDO):
                continue
            # Un conector detrás de un trozo sin reconocer siempre es un corte
            # mal hecho: 'abertay' no es «Aberta y», ni 'goethe' «Goe the».
            # Delante sí vale, que ahí introduce lo que viene ('del Chaco').
            if conocida and tras_desconocido and pieza in CONECTORES:
                continue
            coste, resto = mejor(j, gastado or not conocida, not conocida)
            candidato = (
                coste[0] + (0 if conocida else 1),
                coste[1] + (0 if conocida else j - i),
                coste[2] + 1,
            )
            if ganador is None or candidato < ganador[0]:
                ganador = (candidato, [pieza, *resto])
        # Nada encaja: lo que queda se deja tal cual, pero con un coste que
        # pierde contra cualquier partición de verdad. Si no, un resto de dos
        # letras se colaba como pieza y 'offf' salía «Of Ff».
        memo[(i, gastado, tras_desconocido)] = ganador or ((99, 99, 99), [trozo[i:]])
        return memo[(i, gastado, tras_desconocido)]

    return mejor(0, False, False)[1]


def _palabras(etiqueta: str) -> list[str]:
    """Las palabras de una etiqueta de dominio: 'a2imindieweek' -> a2im indie week."""
    palabras: list[str] = []
    for trozo in re.split(r"[-_]+", etiqueta):
        if not trozo:
            continue
        # '30diasenbici' y 'congreso2025' se parten por el número; 'a2im' no,
        # porque ahí el dígito está dentro de la palabra y partirlo la destroza.
        delante = detras = ""
        inicio = _DIGITOS_INICIO.match(trozo)
        final = _DIGITOS_FINAL.match(trozo)
        if inicio:
            delante, trozo = inicio.group(1), inicio.group(2)
        elif final:
            trozo, detras = final.group(1), final.group(2)
        if delante:
            palabras.append(delante)
        palabras.extend(_segmentar(trozo))
        if detras:
            palabras.append(detras)
    return palabras


def derivar_nombre(dominio: str) -> str:
    """Nombre legible a partir del dominio, sin inventar nada que no esté en él.

    'fundacionbotin.org' -> 'Fundacion Botin'
    'a2imindieweek.org'  -> 'A2im Indie Week'
    '911v6nzp0bv.typeform.com' -> '911v6nzp0bv Typeform'  (feo, pero no oculto)
    """
    partes = _extractor()(dominio.strip().lower())
    etiquetas = [e for e in (*partes.subdomain.split("."), partes.domain) if e and e != "www"]
    if not etiquetas:
        return dominio

    palabras: list[str] = []
    for etiqueta in etiquetas:
        palabras.extend(_palabras(etiqueta))
    return " ".join(
        p if i and p in CONECTORES else p.capitalize() for i, p in enumerate(palabras)
    )


def url_publica(f: registro.Fuente) -> str:
    """La URL que se le enseña a una persona, no la que consulta el scraper."""
    if f.url_listado and not _ENDPOINT.search(f.url_listado):
        return f.url_listado
    return f.url or (f"https://{f.dominio}" if f.dominio else "")


def _motivo_legible(f: registro.Fuente) -> str:
    """Por qué no se puede vigilar. Vacío cuando sí se vigila: no hay nada que explicar."""
    if f.vigilable:
        return ""
    motivo = f.motivo
    if motivo == "bloqueada_por_robots":
        return "su robots.txt no permite rastrearla"
    if motivo.startswith("feed sin entradas"):
        return "su feed no publica entradas"
    # Los volcados de excepción del sondeo no dicen nada en la ficha de una
    # fuente: lo que importa es si el sitio se puede volver a intentar.
    return explicar_fallo(motivo)


def catalogo() -> list[dict]:
    """Las 210 fuentes tal como las consume el frontal, ya ordenadas.

    El orden (nivel, nombre) es parte del contrato: es lo que hace que
    regenerar sin tocar los YAML no produzca ni una línea de diff.
    """
    fichas = [
        {
            "id": f.id,
            "nombre": f.nombre or derivar_nombre(f.dominio),
            "dominio": f.dominio,
            "url": url_publica(f),
            "nivel": f.nivel,
            "acceso": f.acceso,
            "idioma": f.idioma,
            "destino": f.hoja_destino,
            "activa": f.activa,
            "motivo": _motivo_legible(f),
        }
        for f in registro.cargar_todas()
    ]
    # El id desempata: dos dominios distintos pueden derivar el mismo nombre.
    fichas.sort(key=lambda d: (d["nivel"], clave(d["nombre"]), d["id"]))
    return fichas


def _ts(valor: object) -> str:
    """Literal TypeScript entre comillas simples, como el resto de `app/data/`."""
    if isinstance(valor, bool):
        return "true" if valor else "false"
    texto = str(valor).replace("\\", "\\\\").replace("'", "\\'")
    for crudo, escapado in (("\n", "\\n"), ("\r", "\\r"), ("\t", "\\t"),
                            ("\u2028", "\\u2028"), ("\u2029", "\\u2029")):
        texto = texto.replace(crudo, escapado)
    return f"'{texto}'"


CABECERA = """\
// ARCHIVO GENERADO — no lo edites a mano, se reescribe entero.
//
// Sale de los dos registros de fuentes del scraper:
//   scraper/fuentes/agregadores.yaml   (Nivel A, escrito a mano)
//   scraper/fuentes/vigilancia.yaml    (Nivel B, generado desde el Excel maestro)
//
// Para regenerarlo, desde `scraper/` y con PYTHONPATH=src:
//   python -m conecta_scraper fuentes-front
//
// A propósito no lleva fecha de generación: así regenerarlo sin que los YAML
// hayan cambiado no produce diff y el ruido en git significa algo.

export interface FuenteCatalogo {
  id: string
  nombre: string
  /** Dominio desnudo, sin esquema ni `www.`. */
  dominio: string
  /** La página que se abre al pulsar la ficha, nunca un feed ni una API. */
  url: string
  /** A: portal de convocatorias. B: sitio suelto que ya está en el maestro. */
  nivel: 'A' | 'B'
  /** html | feed | wpjson | api | sitemap | no_vigilable | desconocido */
  acceso: string
  /** Vacíos en Nivel B: solo el Nivel A declara idioma y hoja de destino. */
  idioma: string
  destino: string
  activa: boolean
  /** Por qué no se puede vigilar. Vacío cuando sí se vigila. */
  motivo: string
}

export const FUENTES: FuenteCatalogo[] = [
"""


def escribir(ruta: Path | None = None) -> tuple[Path, list[dict]]:
    destino = ruta or config.CATALOGO_FUENTES_TS
    fichas = catalogo()

    lineas = [CABECERA]
    for ficha in fichas:
        lineas.append("  {\n")
        for campo, valor in ficha.items():
            linea = f"    {campo}: {_ts(valor)},\n"
            # Lo que Prettier haría con un valor que no cabe en printWidth. Si
            # no lo hacemos aquí, el primer `prettier --write` del repo deja el
            # archivo distinto de lo que genera el comando, y la siguiente
            # regeneración vuelve a cambiarlo: ruido eterno en git. Una URL
            # larga la deja en su línea aunque se pase, porque bajarla no la
            # hace caber; solo baja el texto, que sí tiene por dónde partirse.
            if len(linea) - 1 > ANCHO_PRETTIER and " " in str(valor):
                linea = f"    {campo}:\n      {_ts(valor)},\n"
            lineas.append(linea)
        lineas.append("  },\n")
    lineas.append("]\n")

    destino.parent.mkdir(parents=True, exist_ok=True)
    # newline='\n': el repo normaliza a LF (.gitattributes) y Prettier lo exige;
    # con el salto de Windows, cada regeneración tocaría las 2.000 líneas.
    destino.write_text("".join(lineas), encoding="utf-8", newline="\n")
    return destino, fichas


def cmd_fuentes_front(args: argparse.Namespace) -> int:
    ruta = Path(args.salida) if args.salida else None
    destino, fichas = escribir(ruta)

    try:
        mostrada = destino.relative_to(config.RAIZ_REPO)
    except ValueError:  # --salida fuera del repo, en pruebas
        mostrada = destino
    print(f"── {mostrada} ──")
    print(f"  Fuentes            {len(fichas)}")
    for nivel in ("A", "B"):
        print(f"    Nivel {nivel}          {sum(1 for f in fichas if f['nivel'] == nivel)}")
    print(f"  Nombre derivado    {sum(1 for f in fichas if f['nivel'] == 'B')}"
          f"  (los de Nivel A vienen del YAML)")
    print(f"  No vigilables      {sum(1 for f in fichas if f['motivo'])}")
    print(f"  Con enlace         {sum(1 for f in fichas if f['url'])}")

    derivados = [f for f in fichas if f["nivel"] == "B"]
    print("\n  Muestra de nombres derivados del dominio:")
    for f in derivados[:: max(1, len(derivados) // 10)][:10]:
        print(f"    {f['dominio']:44} {f['nombre']}")
    return 0
