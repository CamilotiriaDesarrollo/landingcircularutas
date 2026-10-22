"""Vocabulario controlado: los catálogos del propio Excel, más los alias.

Los catálogos (hojas `Categorias_Movilidad` y `Categoria_Circula`) son la
fuente de verdad y se leen en cada corrida: si el equipo añade un valor, el
scraper lo respeta sin tocar código. Los alias de aquí existen porque el
maestro está lejos de sus propios catálogos — 12 valores de región para 9
catalogados, 52 de tipo para 8, y `Hibrido` sin tilde en el catálogo contra
`Híbrido`/`Híbrida` en los datos.
"""

from __future__ import annotations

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
PALABRAS_CONVOCATORIA = (
    "convocatoria", "open call", "call for", "postula", "inscripci", "apply",
    "deadline", "beca", "residenc", "fellowship", "submission", "premio",
    "concurso", "subvenci", "ayudas", "grant", "edital", "appel", "bourse",
    "scholarship", "aplicaciones abiertas", "candidaturas",
)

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
    todo = clave(" ".join(t for t in textos if t))
    for palabra in PALABRAS_CONVOCATORIA:
        if palabra in todo:
            return palabra
    return ""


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
