"""El banco de conocimiento internacional, listo para el frontal.

La página muestra los sitios de referencia que se vigilan, cada uno con su logo,
su nombre y una descripción, para que una persona que crea sepa a dónde ir. El
catálogo NO se escribe a mano: se genera juntando

- `agregadores.yaml` y `vigilancia.yaml`: qué sitios hay (los 210 que se
  vigilan, sobre 203 dominios). Son la única fuente de verdad de eso, y
  mantener una copia a mano garantizaba que se desincronizara con la primera
  corrida de `fuentes-init`.
- `banco.yaml`: qué se cuenta de cada sitio. Lo escribe una persona.
- `identidad.json`: su logo y su color. Lo escribe `identidad`.

Un sitio entra al banco solo si las tres cosas coinciden: está en el registro,
alguien le escribió una ficha y abre. Lo que falta no se rellena inventando: se
queda fuera y el comando dice cuántos y cuáles, porque una tarjeta a medias en
una página pública es peor que ninguna.

Aquí no viaja NADA de cómo el scraper lee cada sitio (tipo de acceso, estado,
hoja de destino, si se pudo vigilar). Eso es del Excel de la corrida; en la
página pública solo estorba, y publicar «no vigilable» al lado de un sitio
que una persona puede abrir sin problema era confundir.

Dos cosas de este módulo se usan aparte, en el Excel y en los informes: el
nombre derivado del dominio (`derivar_nombre`) y la URL con la que se vigila
(`url_publica`).
"""

from __future__ import annotations

import argparse
import re
from dataclasses import dataclass, field
from functools import lru_cache
from pathlib import Path
from urllib.parse import urlparse

from . import banco, config, registro
from .normalizar.enlaces import limpiar_url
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


def dominio_registrable(host: str) -> str:
    """El dominio que se compra, sin subdominios: 'www.baboro.ie' -> 'baboro.ie'.

    Sirve para saber si dos hosts son «el mismo sitio»: una portada que redirige
    de `ispa.org` a `www.ispa.org` lo es; una que redirige a una página de venta
    de dominios no.
    """
    return _extractor()(host.strip().lower()).top_domain_under_public_suffix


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


def enlace_banco(f: registro.Fuente) -> str:
    """A dónde lleva la tarjeta: la portada del sitio, sin seguimiento.

    No el listado que lee el scraper (un feed, un `/wp-json/`, o una página de
    resultados que cambia) ni la URL que trajo el Excel, que en 105 de 218 casos
    es el enlace a UNA convocatoria concreta y envejece con ella. La portada no
    envejece, y es lo que se espera al pulsar un logo. Si en un sitio conviene
    otra página —una universidad cuya portada no habla de becas—, la ficha de
    `banco.yaml` lo dice con `url`.
    """
    origen = urlparse(url_publica(f))
    return f"{origen.scheme}://{origen.netloc}/" if origen.netloc else ""


MOTIVO_AJENA = "es una página de otro (red social, formulario, boletín)"
MOTIVO_EXCLUIDO = "excluido a propósito (ver «excluidos» en banco.yaml)"
MOTIVO_SIN_FICHA = "falta su ficha en banco.yaml"
MOTIVO_SIN_IDENTIDAD = "falta correr `identidad`"
MOTIVO_NO_ABRE = "no abre, o ya no es el sitio que se registró"

# Dónde sirve el frontal los logos: `client/public/` cuelga de la raíz.
RUTA_PUBLICA_LOGOS = "/logos/fuentes"


# La tinta de la casa: con ella se oscurece un color de marca que no se lee.
_TINTA = (0x16, 0x10, 0x3A)


def _luminancia(rgb: tuple[int, int, int]) -> float:
    def canal(c: int) -> float:
        c = c / 255
        return c / 12.92 if c <= 0.03928 else ((c + 0.055) / 1.055) ** 2.4

    r, g, b = (canal(v) for v in rgb)
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


def texto_legible(color: str, minimo: float = 4.5) -> str:
    """El color de la marca, oscurecido SOLO lo necesario para leerse sobre blanco.

    Se usa donde el color es texto o va detrás de texto blanco (la etiqueta del
    tipo, la inicial de un sitio sin logo): el amarillo de una marca, tal cual,
    da 1,5:1 sobre blanco. Se mezcla con la tinta de la casa en pasos del 5 %
    hasta llegar al 4,5:1 de WCAG AA, así que un color que ya contrasta no se
    toca y uno claro conserva su tono mientras se puede.
    """
    if not color:
        return ""
    base = tuple(int(color[i:i + 2], 16) for i in (1, 3, 5))
    for paso in range(21):
        k = paso * 0.05
        mezcla = tuple(round(c * (1 - k) + t * k) for c, t in zip(base, _TINTA))
        if 1.05 / (_luminancia(mezcla) + 0.05) >= minimo:
            break
    return "#%02x%02x%02x" % mezcla


@dataclass
class Catalogo:
    sitios: list[dict]
    # Quién se quedó fuera y por qué: motivo -> dominios.
    fuera: dict[str, list[str]]
    # Dominios de banco.yaml que no están en el registro: casi siempre un typo.
    desconocidos: list[str]
    # Logos que la identidad menciona y ya no están en disco.
    logos_perdidos: list[str] = field(default_factory=list)


def catalogo() -> Catalogo:
    """Los sitios del banco, ya ordenados, y los que quedaron fuera con su motivo.

    El orden (nombre, id) es parte del contrato: es lo que hace que regenerar
    sin tocar nada no produzca ni una línea de diff.
    """
    fichas = banco.cargar_banco()
    excluidos = banco.cargar_excluidos()
    identidad = banco.cargar_identidad()
    registrados = banco.sitios_por_dominio()
    fuera: dict[str, list[str]] = {
        MOTIVO_AJENA: [], MOTIVO_EXCLUIDO: [], MOTIVO_SIN_FICHA: [],
        MOTIVO_SIN_IDENTIDAD: [], MOTIVO_NO_ABRE: [],
    }

    sitios = []
    logos_perdidos: list[str] = []
    for host, f in registrados.items():
        if banco.es_pagina_ajena(f):
            fuera[MOTIVO_AJENA].append(host)
            continue
        if host in excluidos:
            fuera[MOTIVO_EXCLUIDO].append(f"{host} — {excluidos[host]}")
            continue
        ident = identidad.get(host)
        # Lo que no abre se aparta ANTES de mirar si tiene ficha: a un sitio
        # muerto no hay que escribirle nada, y mezclarlo con los pendientes
        # hacía que «falta su ficha» dejara de significar «hay trabajo».
        # «bloqueado» (un 403, un robots.txt) no es «caído»: la persona con
        # navegador entra igual, y el sitio sigue siendo una referencia válida.
        if ident is not None and ident.get("acceso") not in ("abre", "bloqueado"):
            fuera[MOTIVO_NO_ABRE].append(f"{host} — {ident.get('motivo', '')}")
            continue
        ficha = fichas.get(host)
        if ficha is None:
            fuera[MOTIVO_SIN_FICHA].append(host)
            continue
        if ident is None:
            fuera[MOTIVO_SIN_IDENTIDAD].append(host)
            continue

        logo = "" if ficha.sin_logo else (ficha.logo_archivo or ident.get("logo", ""))
        if logo and not (config.DIR_LOGOS_FUENTES / logo).exists():
            # El archivo ya no está (`identidad` descartó ese logo, o alguien lo
            # borró). Una ruta rota pintaba una imagen rota en la tarjeta; sin
            # logo, la tarjeta usa la inicial.
            logos_perdidos.append(f"{host} — {logo}")
            logo = ""
        sitios.append({
            "id": banco.slug_de(host),
            "nombre": ficha.nombre,
            "descripcion": ficha.descripcion,
            "url": limpiar_url(ficha.url) or ident.get("portada") or enlace_banco(f),
            "dominio": host,
            "tipo": ficha.tipo,
            "disciplinas": ficha.disciplinas,
            "pais": ficha.pais,
            "idioma": banco.IDIOMAS.get(ficha.idioma or ident.get("idioma", ""), ""),
            "enEspanol": (
                ficha.en_espanol if ficha.en_espanol is not None
                else bool(ident.get("en_espanol"))
            ),
            "color": ficha.color or ident.get("color", ""),
            "colorTexto": texto_legible(ficha.color or ident.get("color", "")),
            "logo": f"{RUTA_PUBLICA_LOGOS}/{logo}" if logo else "",
            # Un logo puesto a mano no se mide: 0 le dice al frontal que no
            # reserve tamaño y lo deje a lo que mande el CSS.
            "logoAncho": 0 if ficha.logo_archivo or not logo else ident.get("logo_ancho", 0),
            "logoAlto": 0 if ficha.logo_archivo or not logo else ident.get("logo_alto", 0),
            "plato": ficha.plato or ident.get("plato", "") or "claro",
        })
    sitios.sort(key=lambda d: (clave(d["nombre"]), d["id"]))
    desconocidos = sorted((set(fichas) | set(excluidos)) - set(registrados))
    return Catalogo(sitios, fuera, desconocidos, logos_perdidos)


def _ts(valor: object) -> str:
    """Literal TypeScript entre comillas simples, como el resto de `app/data/`."""
    if isinstance(valor, bool):
        return "true" if valor else "false"
    if isinstance(valor, (int, float)):
        return str(valor)
    if isinstance(valor, list):
        return "[" + ", ".join(_ts(v) for v in valor) + "]"
    texto = str(valor).replace("\\", "\\\\")
    for crudo, escapado in (("\n", "\\n"), ("\r", "\\r"), ("\t", "\\t"),
                            ("\u2028", "\\u2028"), ("\u2029", "\\u2029")):
        texto = texto.replace(crudo, escapado)
    # Como Prettier con `singleQuote`: comillas simples, salvo que el texto lleve
    # m\u00e1s simples que dobles (\u00abChildren's\u00bb) y las dobles ahorren escapes. Sin
    # esto, \u00abBelfast Children's Festival\u00bb sal\u00eda con `\'` y Prettier lo
    # reescrib\u00eda: cada regeneraci\u00f3n dejaba un diff que no significaba nada.
    if texto.count("'") > texto.count('"'):
        return '"' + texto.replace('"', '\\"') + '"'
    return "'" + texto.replace("'", "\\'") + "'"


def _union(nombre: str, valores: list[str]) -> str:
    """`export type X = 'a' | 'b'`, partido como lo haría Prettier si no cabe.

    Su regla tiene dos escalones: si la unión no cabe tras el `=`, baja ENTERA a
    la línea siguiente; solo si ni así cabe se parte con un `|` por línea.
    """
    miembros = " | ".join(_ts(v) for v in valores)
    if len(f"export type {nombre} = {miembros}") <= ANCHO_PRETTIER:
        return f"export type {nombre} = {miembros}\n"
    if len(f"  {miembros}") <= ANCHO_PRETTIER:
        return f"export type {nombre} =\n  {miembros}\n"
    return f"export type {nombre} =\n" + "".join(f"  | {_ts(v)}\n" for v in valores)


def _lista(nombre: str, valores: list[str]) -> str:
    """`export const X: string[] = [...]`, en una línea si cabe y, si no, uno por línea."""
    miembros = ", ".join(_ts(v) for v in valores)
    una_linea = f"export const {nombre}: string[] = [{miembros}]"
    if len(una_linea) <= ANCHO_PRETTIER:
        return una_linea + "\n"
    return (
        f"export const {nombre}: string[] = [\n"
        + "".join(f"  {_ts(v)},\n" for v in valores)
        + "]\n"
    )


CABECERA = """\
// ARCHIVO GENERADO — no lo edites a mano, se reescribe entero.
//
// Banco de conocimiento internacional: los sitios que se enseñan al público.
// Sale de cuatro lugares:
//   scraper/fuentes/agregadores.yaml   qué sitios hay (nivel A, escrito a mano)
//   scraper/fuentes/vigilancia.yaml    qué sitios hay (nivel B, generado del Excel maestro)
//   scraper/fuentes/banco.yaml         qué se cuenta de cada uno (escrito a mano)
//   scraper/fuentes/identidad.json     su logo y su color (lo escribe `identidad`)
//
// Para regenerarlo, desde `scraper/` y con PYTHONPATH=src:
//   python -m conecta_scraper fuentes-front
//
// A propósito no lleva fecha de generación: así regenerarlo sin que nada haya
// cambiado no produce diff y el ruido en git significa algo.

"""

INTERFAZ = """
export interface SitioBanco {
  /** Slug del dominio: sirve de clave en las listas y de nombre del logo. */
  id: string
  nombre: string
  /** Una frase de qué se puede consultar allí, escrita para quien crea. */
  descripcion: string
  /** A dónde lleva la tarjeta: la portada del sitio, nunca un feed ni una API. */
  url: string
  /** Dominio desnudo, sin esquema ni `www.`. */
  dominio: string
  tipo: TipoSitio
  /** Vacío en un sitio multidisciplinar: filtrar por una disciplina no lo trae. */
  disciplinas: Disciplina[]
  /** Dónde está la organización, en español: «Irlanda», «Europa», «Internacional». */
  pais: string
  /** Idioma principal de la página, en español. Vacío si no se sabe. */
  idioma: string
  /** ¿Se puede leer en español? Incluye los sitios que ya están en español. */
  enEspanol: boolean
  /** `#rrggbb` de la marca. Vacío si no se pudo determinar. */
  color: string
  /** El mismo color, oscurecido lo justo para leerse sobre blanco (AA, 4,5:1). */
  colorTexto: string
  /** Ruta pública del logo. Vacío si no hay: la tarjeta pinta una inicial. */
  logo: string
  /** Tamaño del archivo en píxeles, para reservar el hueco. 0 si no se midió. */
  logoAncho: number
  logoAlto: number
  /** Fondo del logo: `oscuro` para los logos blancos, que sobre blanco no se ven. */
  plato: 'claro' | 'oscuro'
}

"""


def escribir(ruta: Path | None = None) -> tuple[Path, Catalogo]:
    destino = ruta or config.BANCO_CONOCIMIENTO_TS
    cat = catalogo()

    lineas = [CABECERA]
    lineas.append(_union("TipoSitio", [t for t, _ in banco.TIPOS]))
    lineas.append(_union("Disciplina", [d for d, _ in banco.DISCIPLINAS]))
    lineas.append(INTERFAZ)
    for nombre, tipo, vocab in (("TIPOS", "TipoSitio", banco.TIPOS),
                                ("DISCIPLINAS", "Disciplina", banco.DISCIPLINAS)):
        if nombre == "TIPOS":
            lineas.append("/** En el orden de la lista desplegable del filtro. */\n")
        lineas.append(f"export const {nombre}: {{ id: {tipo}; label: string }}[] = [\n")
        for id_, etiqueta in vocab:
            lineas.append(f"  {{ id: {_ts(id_)}, label: {_ts(etiqueta)} }},\n")
        lineas.append("]\n\n")
    lineas.append(
        "/** Valores de `pais` que son un alcance y no un país: el filtro los agrupa aparte. */\n"
    )
    lineas.append(_lista("ALCANCES", list(banco.ALCANCES)))
    lineas.append("\n")
    lineas.append("export const SITIOS: SitioBanco[] = [\n")
    for sitio in cat.sitios:
        lineas.append("  {\n")
        for campo, valor in sitio.items():
            linea = f"    {campo}: {_ts(valor)},\n"
            # Lo que Prettier haría con un valor que no cabe en printWidth. Si
            # no lo hacemos aquí, el primer `prettier --write` del repo deja el
            # archivo distinto de lo que genera el comando, y la siguiente
            # regeneración vuelve a cambiarlo: ruido eterno en git. Una URL
            # larga la deja en su línea aunque se pase, porque bajarla no la
            # hace caber; solo baja el texto, que sí tiene por dónde partirse.
            if len(linea) - 1 > ANCHO_PRETTIER and isinstance(valor, str) and " " in valor:
                linea = f"    {campo}:\n      {_ts(valor)},\n"
            lineas.append(linea)
        lineas.append("  },\n")
    lineas.append("]\n")

    destino.parent.mkdir(parents=True, exist_ok=True)
    # newline='\n': el repo normaliza a LF (.gitattributes) y Prettier lo exige;
    # con el salto de Windows, cada regeneración tocaría todas las líneas.
    destino.write_text("".join(lineas), encoding="utf-8", newline="\n")
    return destino, cat


def cmd_fuentes_front(args: argparse.Namespace) -> int:
    ruta = Path(args.salida) if args.salida else None
    cat = catalogo()
    if cat.desconocidos:
        # Un dominio de banco.yaml que no está en el registro es casi seguro un
        # typo, y su ficha no saldría nunca sin que nadie se enterara.
        print("ERROR: banco.yaml tiene fichas de dominios que no están en el registro:")
        for d in cat.desconocidos:
            print(f"  {d}")
        return 1

    destino, cat = escribir(ruta)
    try:
        mostrada = destino.relative_to(config.RAIZ_REPO)
    except ValueError:  # --salida fuera del repo, en pruebas
        mostrada = destino
    sitios = cat.sitios
    print(f"── {mostrada} ──")
    print(f"  Sitios en el banco   {len(sitios)}")
    print(f"    Con logo           {sum(1 for s in sitios if s['logo'])}")
    print(f"    Con color          {sum(1 for s in sitios if s['color'])}")
    print(f"    En español         {sum(1 for s in sitios if s['enEspanol'])}")
    if cat.logos_perdidos:
        print(f"  Logos que faltan en disco ({len(cat.logos_perdidos)}): corre `identidad --sin-red` para rehacerlos")
        for l in cat.logos_perdidos[:12]:
            print(f"           {l}")
    for motivo, hosts in cat.fuera.items():
        if hosts:
            print(f"  Fuera: {len(hosts):3} — {motivo}")
            for h in sorted(hosts)[:12]:
                print(f"           {h}")
            if len(hosts) > 12:
                print(f"           … y {len(hosts) - 12} más")
    return 0
