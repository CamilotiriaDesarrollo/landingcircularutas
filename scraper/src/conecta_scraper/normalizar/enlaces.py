"""Separa URL / email / teléfono de las celdas de enlace.

Esto no es cosmética: 29 celdas del maestro mezclan varias cosas en el mismo
campo (p. ej. "Email \\n jury@bibu.se \\n Sitio web \\n https://bibu.se/"),
31 no traen URL, 7 traen varias y algunas son dominios desnudos sin esquema.
Además openpyxl expone el hipervínculo real de la celda aparte del texto, y
a veces el enlace bueno solo está ahí.

La página del front filtra con `ev.web?.startsWith('http')`: una URL sucia
simplemente no renderiza el enlace, en silencio.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from urllib.parse import parse_qsl, urlencode, urlparse, urlunparse

from .texto import colapsar

_URL =re.compile(r"https?://[^\s,;\]\)\"'<>]+", re.I)
_EMAIL = re.compile(r"[\w.+-]+@[\w-]+\.[\w.-]+", re.I)
# Dominio desnudo: 'agoracivica.cat', 'bfny.org'. Exige un TLD alfabético de
# 2+ letras para no capturar números con punto ni nombres de archivo.
_DESNUDO = re.compile(
    r"\b(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}(?:/[^\s,;\]\)\"'<>]*)?",
    re.I,
)
_TELEFONO = re.compile(r"(?:\+?\d[\d\s().-]{7,}\d)")

# Extensiones que delatan un archivo, no un dominio.
_NO_DOMINIO = {"xlsx", "docx", "pdf", "jpg", "png", "gif", "com)", "html", "php"}


@dataclass
class Enlaces:
    urls: list[str] = field(default_factory=list)
    emails: list[str] = field(default_factory=list)
    telefonos: list[str] = field(default_factory=list)

    @property
    def canonica(self) -> str:
        """La URL que se publica. Prefiere la que no sea red social ni formulario."""
        if not self.urls:
            return ""
        for u in self.urls:
            if not es_no_vigilable(u):
                return u
        return self.urls[0]


# Dominios que no tiene sentido vigilar: no son scrapeables de forma fiable.
NO_VIGILABLES = (
    "instagram.com",
    "facebook.com",
    "twitter.com",
    "x.com",
    "linkedin.com",
    "docs.google.com",
    "forms.gle",
    "typeform.com",
    "wufoo.com",
    "awardsplatform.com",
)


def dominio_de(url: str) -> str:
    """Host de una URL, sin `www.` y en minúscula."""
    u = url.strip().lower()
    if "://" in u:
        u = u.split("://", 1)[1]
    u = u.split("/", 1)[0].split("?", 1)[0].split("#", 1)[0]
    if "@" in u:  # por si entra un email
        u = u.rsplit("@", 1)[1]
    return u.removeprefix("www.")


def es_no_vigilable(url: str) -> bool:
    """Compara por LÍMITE de dominio, no por substring.

    Con `in` plano, 'x.com' marcaba a 'womex.com' como red social y silenciaba
    una fuente real (WOMEX es una feria de música del mundo).
    """
    host = dominio_de(url)
    return any(host == d or host.endswith("." + d) for d in NO_VIGILABLES)


# Parámetros de seguimiento que no aportan nada a un enlace que se va a abrir
# a mano, y que a veces apuntan a una página de la tienda del sitio.
_SEGUIMIENTO = {
    "srsltid", "fbclid", "gclid", "mc_cid", "mc_eid",
    "utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content",
}


def limpiar_url(url: str) -> str:
    """El enlace sin seguimiento ni fragmento de texto resaltado.

    Solo para mostrar y abrir a mano. Quita lo que no cambia la página
    —`srsltid`, `utm_*`, `#:~:text=`— y deja el resto de la consulta intacta.
    Algo que no es http(s) se descarta: un enlace en una hoja de cálculo o en
    una tarjeta pública se abre con un clic, y `file:` o `javascript:` no deben
    llegar ahí.
    """
    url = colapsar(url)
    p = urlparse(url)
    if p.scheme not in ("http", "https") or not p.netloc:
        return ""
    consulta = [(k, v) for k, v in parse_qsl(p.query, keep_blank_values=True)
                if k.lower() not in _SEGUIMIENTO]
    fragmento = "" if p.fragment.startswith(":~:") else p.fragment
    return urlunparse((p.scheme, p.netloc, p.path, p.params, urlencode(consulta), fragmento))


def extraer(texto: object, hipervinculo: str | None = None) -> Enlaces:
    """Saca todo lo que haya en una celda, más el hipervínculo real si existe."""
    crudo = "" if texto is None else str(texto)
    fuentes = [crudo]
    if hipervinculo:
        fuentes.append(str(hipervinculo))
    completo = "\n".join(fuentes)

    emails = _unicos(_EMAIL.findall(completo))

    urls = _unicos(_URL.findall(completo))

    # Dominios desnudos: solo se buscan en lo que queda tras quitar URLs y
    # emails, si no se re-capturaría el dominio de esos mismos.
    resto = _EMAIL.sub(" ", _URL.sub(" ", completo))
    for d in _DESNUDO.findall(resto):
        limpio = d.rstrip(".,;)")
        if limpio.rsplit(".", 1)[-1].lower() in _NO_DOMINIO:
            continue
        candidata = f"https://{limpio}"
        if candidata not in urls:
            urls.append(candidata)

    telefonos = _unicos(t.strip() for t in _TELEFONO.findall(resto))

    return Enlaces(urls=urls, emails=emails, telefonos=telefonos)


def _unicos(it) -> list[str]:
    vistos: dict[str, None] = {}
    for x in it:
        limpio = str(x).strip().rstrip(".,;")
        if limpio:
            vistos.setdefault(limpio, None)
    return list(vistos)
