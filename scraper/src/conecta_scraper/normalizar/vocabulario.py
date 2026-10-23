"""Vocabulario controlado: los catálogos del propio Excel, más los alias.

Los catálogos (hojas `Categorias_Movilidad` y `Categoria_Circula`) son la
fuente de verdad y se leen en cada corrida: si el equipo añade un valor, el
scraper lo respeta sin tocar código. Los alias de aquí existen porque el
maestro está lejos de sus propios catálogos — 12 valores de región para 9
catalogados, 52 de tipo para 8, y `Hibrido` sin tilde en el catálogo contra
`Híbrido`/`Híbrida` en los datos.
"""

from __future__ import annotations

import re

from .texto import clave

# Región: el catálogo tiene 9; estos son los valores reales fuera de catálogo.
ALIAS_REGION = {
    "norteamerica": "América del Norte",
    "america del norte": "América del Norte",
    "america latina": "América del Sur",
    "america latina y el caribe": "América del Sur",
    "latinoamerica": "América del Sur",
    "sudamerica": "América del Sur",
    "suramerica": "América del Sur",
    "america del sur": "América del Sur",
    "america central": "América Central",
    "centroamerica": "América Central",
    "el caribe": "América Central",
    "europa": "Europa",
    "asia": "Asia",
    "africa": "África",
    "oceania": "Oceanía",
    "online": "Online",
    "virtual": "Online",
    "a distancia": "Online",
    "internacional": "Internacional",
}

ALIAS_MODALIDAD = {
    "presencial": "Presencial",
    "virtual": "Virtual",
    "online": "Virtual",
    "en linea": "Virtual",
    "hibrido": "Hibrido",
    "hibrida": "Hibrido",
    "presencial/hibrida": "Hibrido",
    "mixta": "Hibrido",
    "semipresencial": "Semipresencial",
}

# «Países» que no son lugares: Nominatim nunca los va a geocodificar, y
# mandarlos al encuadre mundial del mapa es peor que listarlos sin pin.
AMBITO_POR_PAIS = {
    "a distancia": "remoto",
    "online": "remoto",
    "virtual": "remoto",
    "remoto": "remoto",
    "internacional": "multipais",
    "varios paises": "multipais",
    "rotativo": "rotativo",
    "europa (rotativo)": "rotativo",
}

# Palabras que delatan una convocatoria. Si ninguna aparece, no se reporta:
# es la primera de las tres condiciones del criterio de novedad (§3 del plan).
#
# El criterio para que un término entre aquí: tiene que AFIRMAR QUE SE PUEDE
# PARTICIPAR, no solo nombrar una cosa. Suena a matiz y no lo es. Medido sobre
# los 368 descartes de la corrida 2026-10-22_1209: «festival» habría dejado
# pasar 34 items y ninguno era un llamado —son titulares de ASSITEJ nombrando
# festivales—; «biennale» 18, todos noticias de la Biennale; «participa» 8,
# entre ellos «SOUNDS FROM SPAIN PARTICIPA DE NUEVO EN LA FERIA BIME». Por eso
# los congresos, ferias y talleres entran por su forma de llamado («call for
# papers», «inscripciones abiertas») y no por su nombre. Las 26 candidatas
# medidas y descartadas habrían metido 96 items de ruido en la cola de revisión.
#
# Orden: por familia, no alfabético. Al añadir un término conviene medirlo
# antes contra los descartes de la última corrida y mirar qué arrastra.
# Prefijos: casan con la palabra y sus flexiones. «residenc» coge residencia,
# residencias y residency; «inscripci» coge inscripción e inscripciones.
PREFIJOS_CONVOCATORIA = (
    # ── El llamado en sí ──────────────────────────────────────────────
    "convocatoria", "convoca a", "llamado a", "llamamiento",
    "open call", "call for", "calls for",
    "chamada", "chamamento", "edital", "avviso pubblico",
    "ausschreibung", "aufruf", "oproep", "konkurs",
    "appel", "appels",
    # ── Postularse ────────────────────────────────────────────────────
    "postula", "postulaci", "aplicar a",
    "inscripci", "inscric", "inscription", "iscrizion", "anmeldung",
    "candidatur", "bewerbung", "bewerben",
    "applications", "apply now", "how to apply", "accepting applications",
    "now accepting", "submission", "submit your", "entries open",
    "registration open", "registro abierto", "inscripciones abiertas",
    "aplicaciones abiertas", "plazo de inscripcion", "abre el plazo",
    "plazo abierto", "deadline",
    # ── Becas, ayudas y fondos ────────────────────────────────────────
    "becas", "bolsa de estudo", "bolsas de estudo",
    "scholarship", "fellowship", "bourse", "stipendi", "stipendium",
    "subvenci", "ayudas para", "ayuda para",
    "grants for", "grant program", "funding opportunit",
    "fondo concursable", "fondos concursables", "foerderung", "beihilfe",
    # ── Residencias ───────────────────────────────────────────────────
    "residenc", "residency", "artist in residence",
    # ── Concursos ─────────────────────────────────────────────────────
    "concurso", "wettbewerb", "competition for", "call for entries",
    "prize for", "award for",
    # ── Congresos y encuentros, por su forma de llamado ───────────────
    "call for papers", "call for abstracts", "call for proposals",
    "call for projects", "call for artists", "call for participants",
    "convocatoria de ponencias", "envio de ponencias", "envio de resumenes",
)

# Palabra exacta: estas NO admiten sufijo porque la flexión cambia el sentido
# o engancha otra palabra. Cada una lleva el caso real que la condena.
PALABRAS_EXACTAS_CONVOCATORIA = (
    "bando",    # como prefijo engancha «bandoneón»; como subcadena, «abandono»
    "bandi",
    "nabor",
    "beca",     # «becas» está arriba; «beca» suelto no debe coger «becario»
    "grant",    # como prefijo engancha «granted permission»
    "grants",
    "apply",    # «applying the policy» no es postularse
)

# «premio» y «premios» NO están, aunque parezca lo obvio. Medido sobre la
# corrida 2026-10-22_1209: rescatan 0 convocatorias de los 60 aceptados y de
# los 125 de control, y aparecen 6 veces, las 6 en crónicas de premiados
# («recibe el Premio», «Al regista Luca Guadagnino il premio Cartier»). Un
# premio con postulación abierta dice además «convocatoria», «concurso»,
# «bases» o trae fecha límite, y eso sí está cubierto.

# Una sola expresión compilada al importar el módulo: `palabra_convocatoria`
# se llama una vez por candidato y hay cientos por corrida.
#
# `\b` delante de cada término es lo que arregla el fallo de fondo: la
# comparación era por subcadena suelta, así que «residenc» hacía pasar
# «PRESIDENCIA de la República» y «grant» hacía pasar «migrante». Verificado
# que el cambio no pierde nada: sobre los 125 items que ya pasaban el filtro
# en esa corrida, la subcadena acertaba 52 y la frontera acierta los mismos 52.
#
# Los términos van de más largo a más corto para que la alternancia devuelva
# «call for papers» y no «call for»: lo que se devuelve se escribe en la
# columna `nota_scraper` del Excel y el revisor lo lee.
_RE_CONVOCATORIA = re.compile(
    "|".join(
        [
            r"\b(?:" + "|".join(
                re.escape(p)
                for p in sorted(PREFIJOS_CONVOCATORIA, key=len, reverse=True)
            ) + r")",
            r"\b(?:" + "|".join(
                re.escape(p)
                for p in sorted(PALABRAS_EXACTAS_CONVOCATORIA, key=len, reverse=True)
            ) + r")\b",
        ]
    )
)

# Se conserva el nombre antiguo: `listado.py` lo importa para decidir si una
# página es un listado de convocatorias, y ahí la comparación por subcadena
# sobre el texto entero de la página sigue siendo la adecuada.
PALABRAS_CONVOCATORIA = PREFIJOS_CONVOCATORIA + PALABRAS_EXACTAS_CONVOCATORIA

# Tipo de evento / de apoyo, hacia los valores que ya usa el maestro.
_REGLAS_TIPO = (
    ("Residencia", ("residen",)),
    ("Beca", ("beca", "scholarship", "bourse", "stipend", "fellowship")),
    ("Premio", ("premio", "award", "prize", "concurso", "competition")),
    ("Festival", ("festival", "festiwal")),
    ("Feria", ("feria", "book fair", "art fair", "feira", " fair")),
    ("Mercado", ("mercado", "market", "marche")),
    ("Congreso", ("congreso", "conference", "congress", "symposium", "simposio")),
    ("Encuentro", ("encuentro", "meeting", "networking", "foro", "forum")),
    ("Formación", ("formacion", "training", "curso", "workshop", "taller", "master")),
    ("Subvención", ("subvenci", "grant", "funding", "ayuda", "fondo", "edital")),
)


def canonizar(
    valor: str, alias: dict[str, str], catalogo: list[str] | None = None
) -> str:
    """El valor del catálogo, o '' si no se puede afirmar cuál es."""
    k = clave(valor)
    if not k:
        return ""
    if k in alias:
        return alias[k]
    for opcion in catalogo or []:
        if clave(opcion) == k:
            return str(opcion).strip()
    return ""


def region(valor: str, catalogo: list[str] | None = None) -> str:
    return canonizar(valor, ALIAS_REGION, catalogo)


def modalidad(valor: str, catalogo: list[str] | None = None) -> str:
    return canonizar(valor, ALIAS_MODALIDAD, catalogo)


def pais(valor: str, catalogo: list[str] | None = None) -> str:
    return canonizar(valor, {}, catalogo)


def ambito(nombre_pais: str) -> str:
    return AMBITO_POR_PAIS.get(clave(nombre_pais), "pais")


def tipo_por_palabras(*textos: str) -> str:
    """Clasifica por palabra clave. Devuelve '' antes que arriesgar un tipo."""
    todo = clave(" ".join(t for t in textos if t))
    for etiqueta, agujas in _REGLAS_TIPO:
        if any(aguja in todo for aguja in agujas):
            return etiqueta
    return ""


def palabra_convocatoria(*textos: str) -> str:
    """La palabra que disparó la detección, o '' si ninguna aparece."""
    m = _RE_CONVOCATORIA.search(clave(" ".join(t for t in textos if t)))
    return m.group(0) if m else ""


# Títulos que anuncian el DESENLACE de una convocatoria y no la convocatoria:
# «Announces Winners of its 2026 … Grant Program», «Scholarship Recipients».
# Tienen palabra de convocatoria («grant», «scholarship») y a menudo una fecha
# futura, así que pasaban las dos primeras puertas de `cascada`.
#
# Es un filtro NEGATIVO, y los negativos son peligrosos: lo que tiran se pierde
# sin rastro. Por eso se midió antes de escribirlo, contra datos con verdad
# conocida: sobre las 228 convocatorias que el equipo ya verificó en el maestro
# da 0 falsos positivos; no toca ninguna de las 3 que aprobaron; y de los 449
# nombres distintos que han pasado por la cola en 13 corridas quita 3, los 3
# notas de resultados («2026 International Folk Music Awards Winners» y dos
# «Scholarship Recipient(s)» de IAFOR).
#
# Se aplica solo al TÍTULO. En el cuerpo, «winners» o «results» aparecen en
# cualquier convocatoria que cuente quién ganó el año pasado.
#
# Deliberadamente corto. Se dejó fuera `beneficiari` (hay convocatorias
# «para beneficiarios de…»), `seleccion` a secas (la «Selección Oficial» de
# un festival) y `contemplad`. Si una nota de resultados se cuela, es más barato
# que la descarte la persona que revisa que perder una convocatoria real.
PREFIJOS_RESULTADO = (
    # español
    "ganador", "premiad", "seleccionad", "adjudicatari",
    "fallo del jurado", "fallo de jurado", "acta del jurado",
    # portugués
    "vencedor",
    # inglés
    "winner", "shortlist", "recipient", "awardee", "congratulat",
    # francés, italiano, alemán
    "laureat", "gagnant", "palmares", "vincitor", "gewinner", "preistrager",
)

# Palabra completa: sin el límite final, `result` casaría con «resultante».
PALABRAS_EXACTAS_RESULTADO = (
    "results", "result", "resultados", "resultado", "resultats", "resultat",
    "risultati", "ergebnisse", "ergebnis", "honored", "honoured",
)

_RE_RESULTADO = re.compile(
    r"\b(?:" + "|".join(
        re.escape(p) for p in sorted(PREFIJOS_RESULTADO, key=len, reverse=True)
    ) + r")"
    r"|\b(?:" + "|".join(re.escape(p) for p in PALABRAS_EXACTAS_RESULTADO) + r")\b"
)


# El motivo con el que `cascada` descarta, y la clave con la que lo agrupa el
# informe de descartes. Un solo sitio, para que no se desincronicen.
MOTIVO_RESULTADO = "anuncia resultados, no una convocatoria"


def anuncia_resultado(titulo: str) -> str:
    """La palabra que delata una nota de resultados en el título, o '' si no hay."""
    m = _RE_RESULTADO.search(clave(titulo or ""))
    return m.group(0) if m else ""


# Las fuentes de mayor rendimiento están en inglés y dicen "Greece" donde el
# catálogo del Excel dice "Grecia". Sin esta tabla, el país se perdería en
# justo las fuentes que más convocatorias aportan.
PAIS_EN_ES = {
    "afghanistan": "Afganistán", "albania": "Albania", "algeria": "Argelia",
    "argentina": "Argentina", "armenia": "Armenia", "australia": "Australia",
    "austria": "Austria", "azerbaijan": "Azerbaiyán", "bahrain": "Baréin",
    "bangladesh": "Bangladés", "barbados": "Barbados", "belarus": "Bielorrusia",
    "belgium": "Bélgica", "belize": "Belice", "benin": "Benín",
    "bolivia": "Bolivia", "bosnia and herzegovina": "Bosnia y Herzegovina",
    "botswana": "Botsuana", "brazil": "Brasil", "bulgaria": "Bulgaria",
    "burkina faso": "Burkina Faso", "cambodia": "Camboya", "cameroon": "Camerún",
    "canada": "Canadá", "chad": "Chad", "chile": "Chile", "china": "China",
    "colombia": "Colombia", "costa rica": "Costa Rica", "croatia": "Croacia",
    "cuba": "Cuba", "cyprus": "Chipre", "czech republic": "República Checa",
    "czechia": "República Checa", "denmark": "Dinamarca",
    "dominican republic": "República Dominicana", "ecuador": "Ecuador",
    "egypt": "Egipto", "el salvador": "El Salvador", "estonia": "Estonia",
    "ethiopia": "Etiopía", "finland": "Finlandia", "france": "Francia",
    "georgia": "Georgia", "germany": "Alemania", "ghana": "Ghana",
    "greece": "Grecia", "guatemala": "Guatemala", "haiti": "Haití",
    "honduras": "Honduras", "hong kong": "China", "hungary": "Hungría",
    "iceland": "Islandia", "india": "India", "indonesia": "Indonesia",
    "iran": "Irán", "iraq": "Irak", "ireland": "Irlanda", "israel": "Israel",
    "italy": "Italia", "ivory coast": "Costa de Marfil", "jamaica": "Jamaica",
    "japan": "Japón", "jordan": "Jordania", "kazakhstan": "Kazajistán",
    "kenya": "Kenia", "kuwait": "Kuwait", "latvia": "Letonia",
    "lebanon": "Líbano", "libya": "Libia", "lithuania": "Lituania",
    "luxembourg": "Luxemburgo", "malaysia": "Malasia", "mali": "Malí",
    "malta": "Malta", "mexico": "México", "moldova": "Moldavia",
    "mongolia": "Mongolia", "montenegro": "Montenegro", "morocco": "Marruecos",
    "mozambique": "Mozambique", "myanmar": "Myanmar", "nepal": "Nepal",
    "netherlands": "Países Bajos", "new zealand": "Nueva Zelanda",
    "nicaragua": "Nicaragua", "nigeria": "Nigeria", "north macedonia": "Macedonia del Norte",
    "norway": "Noruega", "pakistan": "Pakistán", "palestine": "Palestina",
    "panama": "Panamá", "paraguay": "Paraguay", "peru": "Perú",
    "philippines": "Filipinas", "poland": "Polonia", "portugal": "Portugal",
    "qatar": "Catar", "romania": "Rumania", "russia": "Rusia",
    "saudi arabia": "Arabia Saudita", "senegal": "Senegal", "serbia": "Serbia",
    "singapore": "Singapur", "slovakia": "Eslovaquia", "slovenia": "Eslovenia",
    "south africa": "Sudáfrica", "south korea": "Corea del Sur",
    "korea": "Corea del Sur", "spain": "España", "sri lanka": "Sri Lanka",
    "sweden": "Suecia", "switzerland": "Suiza", "syria": "Siria",
    "taiwan": "China", "tanzania": "Tanzania", "thailand": "Tailandia",
    "tunisia": "Túnez", "turkey": "Turquía", "turkiye": "Turquía",
    "uganda": "Uganda", "ukraine": "Ucrania",
    "united arab emirates": "Emiratos Árabes Unidos",
    "united kingdom": "Reino Unido", "uk": "Reino Unido",
    "great britain": "Reino Unido", "england": "Reino Unido",
    "scotland": "Reino Unido", "wales": "Reino Unido",
    "united states": "Estados Unidos", "usa": "Estados Unidos",
    "united states of america": "Estados Unidos", "uruguay": "Uruguay",
    "uzbekistan": "Uzbekistán", "venezuela": "Venezuela", "vietnam": "Vietnam",
    "zambia": "Zambia", "zimbabwe": "Zimbabue",
    # Portugués y francés, por las fuentes brasileñas y francófonas.
    "alemanha": "Alemania", "espanha": "España", "estados unidos": "Estados Unidos",
    "frança": "Francia", "allemagne": "Alemania", "espagne": "España",
    "royaume-uni": "Reino Unido", "etats-unis": "Estados Unidos",
    "bresil": "Brasil", "brésil": "Brasil",
}


# País -> región del catálogo de 9. Sin esta tabla, la extracción sacaba el
# país correcto y dejaba la región vacía: las filas llegaban al maestro sin
# región y la página no sabía en qué grupo listarlas.
_PAISES_POR_REGION = {
    "Europa": (
        "Albania Alemania Andorra Armenia Austria Azerbaiyán Bélgica Bielorrusia "
        "Bosnia y Herzegovina Bulgaria Chipre Croacia Dinamarca Eslovaquia "
        "Eslovenia España Estonia Finlandia Francia Georgia Grecia Hungría "
        "Irlanda Islandia Italia Kosovo Letonia Liechtenstein Lituania "
        "Luxemburgo Macedonia del Norte Malta Moldavia Mónaco Montenegro "
        "Noruega Países Bajos Polonia Portugal Reino Unido República Checa "
        "Rumania Rusia San Marino Serbia Suecia Suiza Turquía Ucrania "
        "Ciudad del Vaticano"
    ),
    "América del Norte": "Canadá Estados Unidos México",
    "América Central": (
        "Antigua y Barbuda Bahamas Barbados Belice Costa Rica Cuba Dominica "
        "El Salvador Granada Guatemala Haití Honduras Jamaica Nicaragua Panamá "
        "República Dominicana Santa Lucía Trinidad y Tobago"
    ),
    "América del Sur": (
        "Argentina Bolivia Brasil Chile Colombia Ecuador Guyana Paraguay Perú "
        "Surinam Uruguay Venezuela"
    ),
    "Asia": (
        "Afganistán Arabia Saudita Bangladés Baréin Birmania Myanmar Brunéi "
        "Bután Camboya Catar China Corea del Norte Corea del Sur "
        "Emiratos Árabes Unidos Filipinas India Indonesia Irak Irán Israel "
        "Japón Jordania Kazajistán Kirguistán Kuwait Laos Líbano Malasia "
        "Maldivas Mongolia Nepal Omán Pakistán Palestina Singapur Siria "
        "Sri Lanka Tailandia Tayikistán Timor Oriental Turkmenistán Uzbekistán "
        "Vietnam Yemen"
    ),
    "África": (
        "Angola Argelia Benín Botsuana Burkina Faso Burundi Cabo Verde Camerún "
        "Chad Comoras Congo Costa de Marfil Egipto Eritrea Esuatini Etiopía "
        "Gabón Gambia Ghana Guinea Guinea-Bisáu Guinea Ecuatorial Kenia Lesoto "
        "Liberia Libia Madagascar Malaui Malí Marruecos Mauricio Mauritania "
        "Mozambique Namibia Níger Nigeria República Centroafricana "
        "República Democrática del Congo Ruanda Senegal Seychelles Sierra Leona "
        "Somalia Sudáfrica Sudán Sudán del Sur Tanzania Togo Túnez Uganda "
        "Yibuti Zambia Zimbabue"
    ),
    "Oceanía": (
        "Australia Fiyi Islas Marshall Islas Salomón Kiribati Micronesia Nauru "
        "Nueva Zelanda Palaos Papúa Nueva Guinea Samoa Tonga Tuvalu Vanuatu"
    ),
}

# Los nombres compuestos obligan a listarlos aparte: partir por espacios
# rompería "Costa Rica" o "Reino Unido".
_COMPUESTOS = (
    "Bosnia y Herzegovina", "Macedonia del Norte", "Ciudad del Vaticano",
    "Países Bajos", "Reino Unido", "República Checa", "San Marino",
    "Costa Rica", "El Salvador", "República Dominicana", "Santa Lucía",
    "Trinidad y Tobago", "Antigua y Barbuda", "Estados Unidos",
    "Arabia Saudita", "Corea del Norte", "Corea del Sur",
    "Emiratos Árabes Unidos", "Sri Lanka", "Timor Oriental", "Burkina Faso",
    "Cabo Verde", "Costa de Marfil", "Guinea Ecuatorial", "Guinea-Bisáu",
    "República Centroafricana", "República Democrática del Congo",
    "Sierra Leona", "Sudán del Sur", "Islas Marshall", "Islas Salomón",
    "Nueva Zelanda", "Papúa Nueva Guinea", "Santo Tomé y Príncipe",
    "San Cristóbal y Nieves", "San Vicente y las Granadinas",
)


def _construir_region_por_pais() -> dict[str, str]:
    """Primero los nombres compuestos, y lo que sobra son países de una palabra.

    El orden importa: si se partiera por espacios sin sacar antes los
    compuestos, «Costa Rica» daría «Costa» y «Rica».
    """
    tabla: dict[str, str] = {}
    for region_nombre, texto in _PAISES_POR_REGION.items():
        resto = texto
        for compuesto in _COMPUESTOS:
            if compuesto in resto:
                tabla[clave(compuesto)] = region_nombre
                resto = resto.replace(compuesto, " ")
        for simple in resto.split():
            tabla[clave(simple)] = region_nombre
    return tabla


REGION_POR_PAIS = _construir_region_por_pais()


def region_por_pais(nombre_pais: str) -> str:
    """La región del catálogo que corresponde al país, o '' si no se sabe."""
    return REGION_POR_PAIS.get(clave(nombre_pais), "")


# Segmentos donde una fuente declara el lugar de verdad. Buscar el país en
# TODO el texto del item sacaba países citados de pasada: un artículo del
# Festival de Huelva (España) salía como Estados Unidos porque el cuerpo
# mencionaba ese país. Un pin en el país equivocado es peor que ningún pin.
_RE_PAIS_ETIQUETADO = re.compile(
    r"(?:countr(?:y|ies)|pa[ií]s(?:es)?|location|ubicaci[oó]n|sede|lugar|"
    r"venue|where|held\s+in|celebra\s+en)\s*:?\s*([^\n|·;]{2,60})",
    re.IGNORECASE,
)


def pais_etiquetado(texto: str, catalogo: list[str]) -> str:
    """País tomado solo de un segmento que lo declara explícitamente."""
    for encontrado in _RE_PAIS_ETIQUETADO.finditer(texto or ""):
        hallado = pais_por_catalogo(encontrado.group(1), catalogo)
        if hallado:
            return hallado
    return ""


def pais_por_catalogo(texto: str, catalogo: list[str]) -> str:
    """Busca un país del catálogo mencionado dentro de un texto libre.

    Muchas fuentes ponen el país en el título ("… 2027 (China)") y no en un
    campo propio. Se exige coincidencia de palabra completa para que `Chad` no
    aparezca dentro de `Chadwick`.
    """
    import re

    plano = clave(texto)
    if not plano:
        return ""

    mejor = ""
    for opcion in catalogo:
        k = clave(opcion)
        if len(k) < 4:
            continue
        if re.search(rf"\b{re.escape(k)}\b", plano) and len(k) > len(clave(mejor)):
            mejor = str(opcion).strip()
    if mejor:
        return mejor

    # El catálogo está en español; estas fuentes están en inglés. Se queda con
    # la coincidencia más larga para que "korea" no gane a "south korea".
    largo = 0
    for extranjero, espanol in PAIS_EN_ES.items():
        if len(extranjero) < 4 or len(extranjero) <= largo:
            continue
        if re.search(rf"\b{re.escape(extranjero)}\b", plano):
            mejor, largo = espanol, len(extranjero)
    return mejor
