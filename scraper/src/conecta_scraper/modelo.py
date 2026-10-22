"""El candidato: una convocatoria detectada, antes de que nadie la apruebe.

Es el único objeto que viaja de la extracción al Excel de cola.
Deliberadamente plano y casi todo opcional: una fuente que solo da nombre, URL
y fecha límite produce un candidato válido con `confianza: baja` y los huecos
declarados en `campos_faltantes`, en vez de descartarse. Completar huecos es
trabajo del revisor; inventarlos no es trabajo de nadie.
"""

from __future__ import annotations

import hashlib
from dataclasses import dataclass, field
from datetime import date

from .normalizar.texto import slug

# Lo que el revisor necesita para decidir sin abrir la página.
CAMPOS_MINIMOS = ("nombre", "url_web", "fecha_limite")


def clave_estable(dominio: str, nombre: str, anio: str) -> str:
    """Identidad de una convocatoria concreta de un año concreto.

    La usan igual el candidato recién detectado y las filas del Excel maestro,
    para que comparar unos con otros sea comparar la misma cosa.
    """
    crudo = f"{dominio}|{slug(nombre)}|{anio}"
    return hashlib.sha1(crudo.encode("utf-8")).hexdigest()[:16]


@dataclass
class Contexto:
    """Lo que toda extracción necesita saber, cargado una vez por corrida.

    Los catálogos vienen del propio Excel maestro: si el equipo añade un país
    o una disciplina, la extracción lo reconoce sin tocar código.
    """

    hoy: date
    paises: list[str] = field(default_factory=list)
    regiones: list[str] = field(default_factory=list)
    modalidades: list[str] = field(default_factory=list)
    disciplinas: list[str] = field(default_factory=list)

    @classmethod
    def desde_vocabularios(cls, vocab: dict[str, list[str]], hoy: date) -> Contexto:
        def cat(*nombres: str) -> list[str]:
            for n in nombres:
                if vocab.get(n):
                    return vocab[n]
            return []

        return cls(
            hoy=hoy,
            paises=cat("País"),
            regiones=cat("Región Geográfica", "Región Geografica"),
            modalidades=cat("Modalidad"),
            disciplinas=cat("Disciplina"),
        )


@dataclass
class Candidato:
    # Procedencia
    fuente: str
    nivel: str  # "A" descubrimiento, "B" vigilancia
    url_origen: str
    hoja_destino: str

    # Contenido
    nombre: str = ""
    descripcion: str = ""
    pais: str = ""
    ciudad: str = ""
    region: str = ""
    tipo: str = ""
    sector: str = ""
    disciplina: str = ""
    organizador: str = ""
    modalidad: str = ""
    idioma: str = ""
    edicion: str = ""
    frecuencia: str = ""
    duracion: str = ""
    cantidad: str = ""
    enfoque: str = ""

    # Fechas
    fecha_apertura: date | None = None
    fecha_limite: date | None = None
    fecha_inicio: date | None = None
    fecha_fin: date | None = None

    # Enlaces
    url_web: str = ""
    url_inscripcion: str = ""
    emails: list[str] = field(default_factory=list)

    # Control
    ambito: str = "pais"  # pais | remoto | rotativo | multipais
    via: str = ""  # feed | wpjson | api | jsonld | html | playwright
    palabra_disparo: str = ""
    nota: str = ""
    # True solo si la fecha salió de un campo o una etiqueta que dice que es la
    # fecha límite. Si se dedujo de la prosa, puede ser la fecha de
    # publicación: 6 filas de la primera corrida real traían como límite el
    # día de la corrida.
    fecha_explicita: bool = False

    @property
    def dominio(self) -> str:
        from .normalizar.enlaces import dominio_de

        return dominio_de(self.url_web or self.url_origen)

    @property
    def anio(self) -> str:
        """Año de la convocatoria: lo que distingue una edición de la siguiente."""
        for f in (self.fecha_limite, self.fecha_inicio, self.fecha_apertura):
            if f:
                return str(f.year)
        return (self.edicion or "").strip()

    @property
    def hash(self) -> str:
        """Clave estable; sobrevive a cambios de www., de subdominio y de redacción.

        No incluye la ruta de la URL a propósito: la edición siguiente de una
        convocatoria vive en otra URL, y queremos reconocerla como la misma
        familia pero de otro año. De ahí el año en la clave y no la ruta.
        """
        return clave_estable(self.dominio, self.nombre, self.anio)

    @property
    def campos_faltantes(self) -> list[str]:
        faltan = [c for c in CAMPOS_MINIMOS if not getattr(self, c)]
        if self.ambito == "pais" and not self.pais:
            faltan.append("pais")
        # La región es obligatoria para que la página sepa en qué grupo
        # listar la convocatoria. Sin esto, llegaban filas sin región y el
        # revisor no tenía ninguna señal de que faltara algo.
        if not self.region:
            faltan.append("region")
        return faltan

    @property
    def confianza(self) -> str:
        """Alta: estructurada, completa y con la fecha límite declarada.

        Antes bastaba con que la vía fuera estructurada, y eso marcaba como
        «alta» justo las filas que resultaron ser noticias y no llamados: el
        campo no predecía utilidad. Ahora exige además que la fecha venga de
        un campo o etiqueta de fecha límite, no deducida de la prosa.
        """
        if self.campos_faltantes:
            return "baja"
        if self.via in ("jsonld", "api", "wpjson", "feed") and self.fecha_explicita:
            return "alta"
        return "media"

    def vence_en_el_futuro(self, hoy: date) -> bool:
        return any(
            f and f >= hoy
            for f in (self.fecha_limite, self.fecha_inicio, self.fecha_fin)
        )
