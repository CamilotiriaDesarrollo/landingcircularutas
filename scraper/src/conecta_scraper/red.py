"""Capa HTTP: robots.txt, límite de tasa por dominio y reintentos.

Guardarraíles del plan (§10), implementados aquí para que ninguna otra parte
del scraper pueda saltárselos:

- `robots.txt` se consulta ANTES de cada dominio y se cachea por corrida. Si
  prohíbe la ruta, no se pide.
- 1 petición por segundo y por dominio.
- Timeout de 20 s, 3 reintentos con backoff.
- User-Agent identificable, con correo de contacto.

**El navegador entra por aquí y por ningún otro sitio.** Cuando `requests` no
consigue conectar —certificado con la cadena incompleta, servidor que no
contesta a un cliente Python— se prueba con Chromium, y esa prueba pasa por
los mismos guardarraíles: robots.txt, el reloj de una petición por segundo y
el mismo User-Agent. Antes el navegador se llamaba directamente desde
`cascada` y no tenía ninguno de los tres.

Solo se recurre a él cuando la conexión FALLA, nunca cuando el servidor
RECHAZA. Un 403, un 429 o un robots.txt que prohíbe son una negativa; probar
con otro cliente para insistir sería evadirla.
"""

from __future__ import annotations

import time
import urllib.robotparser
from dataclasses import dataclass, field
from urllib.parse import urlparse

import requests
from tenacity import retry, retry_if_not_exception_type, stop_after_attempt, wait_exponential

from . import config
from .normalizar.enlaces import dominio_de

# Fallos de conexión, no negativas del servidor: son los únicos que justifican
# probar con el navegador. `ConnectTimeout` es a la vez ConnectionError y
# Timeout; `ReadTimeout` solo Timeout.
_ERRORES_DE_CONEXION = (
    requests.exceptions.SSLError,
    requests.exceptions.ConnectionError,
    requests.exceptions.Timeout,
)

# De ellos, los que dicen algo del HOST y no de una URL concreta. Un
# `ReadTimeout` puede ser una página lenta; un certificado roto o un servidor
# que no acepta la conexión afecta a todas las páginas del sitio.
_ERRORES_DE_HOST = (
    requests.exceptions.SSLError,
    requests.exceptions.ConnectionError,
)


def _netloc(url: str) -> str:
    """Origen exacto (host y puerto) SIN quitar `www.`.

    No es `dominio_de`, que sí lo quita. Para el límite de tasa el sitio es el
    mismo, y ahí sirve. Pero para saber si se puede CONECTAR, o qué dice su
    robots.txt, `ispa.org` y `www.ispa.org` son servidores distintos: pueden
    tener certificados distintos (uno con el nombre equivocado, el otro bien) y
    cada uno su propio robots.txt, que según el RFC 9309 vale solo para el host
    donde se sirve. Indexarlo por `dominio_de` hacía que un `ispa.org` con el
    certificado roto diera por caído a `www.ispa.org`, que sí abría.
    """
    return urlparse(url).netloc.lower()


def _texto_de(r) -> str:
    """El cuerpo de una respuesta como texto, sin el mojibake de `requests`.

    `requests` decodifica como ISO-8859-1 todo `text/*` cuyo servidor no
    declare `charset` en la cabecera (así lo manda el RFC 2616), aunque la
    página sea UTF-8 y lo diga en su `<meta>`. El resultado: «Fundación» llega
    como «FundaciÃ³n» y «Foundation®» como «FoundationÂ®». Pasó de verdad: una
    convocatoria de la Latin GRAMMY Cultural Foundation entró en la cola con
    «Â®» en el nombre, y de haberse aprobado habría acabado así en el maestro.

    Si el servidor declara charset se respeta. Si no, UTF-8 primero —es lo que
    sirve casi toda la web, y XML sin declaración también es UTF-8 por
    defecto—, y solo si no es UTF-8 válido se recurre a la detección. `-sig`
    para que un BOM no quede como un `\\ufeff` delante del XML.
    """
    if "charset" in (r.headers.get("Content-Type") or "").lower():
        return r.text
    try:
        return r.content.decode("utf-8-sig")
    except UnicodeDecodeError:
        r.encoding = r.apparent_encoding or "utf-8"
        return r.text


@dataclass
class Respuesta:
    url: str
    ok: bool
    estado: int = 0
    texto: str = ""
    etag: str = ""
    last_modified: str = ""
    motivo: str = ""  # por qué falló, si falló
    # Quién trajo los bytes: "" para `requests`, "navegador" si hizo falta
    # Chromium. El reporte lo enseña, porque una fuente que depende del
    # navegador es más frágil y conviene saberlo.
    via: str = ""
    # Dónde terminó la petición tras las redirecciones. Los enlaces relativos de
    # una página se resuelven contra ESTA dirección y no contra la pedida: con
    # `/` → `/en/`, `logo.svg` apunta a `/en/logo.svg`. Vacío si no se sabe.
    url_final: str = ""
    # Solo con `binario=True` (imágenes): lo que declaró el servidor y los bytes.
    tipo: str = ""
    cuerpo: bytes = b""

    @property
    def contenido(self) -> str:
        return self.texto


@dataclass
class Cliente:
    """Cliente HTTP con los guardarraíles puestos.

    Una instancia por corrida: cachea robots.txt y lleva el reloj del límite
    de tasa por dominio. Si abrió un navegador, hay que llamar a `cerrar()`.
    """

    sesion: requests.Session = field(default_factory=requests.Session)
    _robots: dict[str, urllib.robotparser.RobotFileParser | None] = field(
        default_factory=dict
    )
    _ultimo_golpe: dict[str, float] = field(default_factory=dict)
    bloqueados: set[str] = field(default_factory=set)

    # Se puede apagar para medir qué aporta, o si Playwright no está.
    usar_navegador: bool = True
    # Hosts que solo se alcanzaron con el navegador. El sondeo lo lee para
    # dejar apuntado en el YAML que esa fuente lo necesita, y así la corrida
    # no paga cada vez los 60 s que tarda `requests` en rendirse.
    hosts_navegador: set[str] = field(default_factory=set)
    _via_host: dict[str, str] = field(default_factory=dict)
    _motivo_host: dict[str, str] = field(default_factory=dict)
    # robots.txt leído con el navegador, por host: (parser, "") si se pudo
    # leer, (None, motivo) si ni el navegador llegó a conectar.
    _robots_nav: dict[str, tuple[urllib.robotparser.RobotFileParser | None, str]] = field(
        default_factory=dict
    )
    _navegador: object | None = None

    def __post_init__(self) -> None:
        self.sesion.headers.update({"User-Agent": config.USER_AGENT})

    # ── robots.txt ────────────────────────────────────────────────
    def permitido(self, url: str) -> bool:
        origen = _netloc(url)
        if self._via_host.get(origen) == "navegador":
            # Un host que se alcanza con el navegador no puede leer su
            # robots.txt con `requests`: se lee con el mismo navegador.
            return self._permitido_navegador(url)[0]
        if origen not in self._robots:
            self._robots[origen] = self._cargar_robots(url)
        rp = self._robots[origen]
        if rp is None:
            # Sin robots.txt legible se asume permitido: es el comportamiento
            # estándar, un 404 en robots.txt no prohíbe nada.
            return True
        permitido = rp.can_fetch(config.USER_AGENT, url)
        if not permitido:
            self.bloqueados.add(dominio_de(url))
        return permitido

    def _cargar_robots(self, url: str):
        """robots.txt del ORIGEN de `url`, no del dominio sin `www.`.

        Antes se pedía `https://{dominio sin www}/robots.txt` aunque la URL
        fuera de `www.`: si ese otro host no contestaba, el fallo se leía como
        «sin robots.txt» y se asumía permitido. Se estaba decidiendo si se
        podía rastrear un sitio mirando las reglas de otro.
        """
        partes = urlparse(url)
        rp = urllib.robotparser.RobotFileParser()
        for esquema in dict.fromkeys((partes.scheme or "https", "https", "http")):
            try:
                r = self.sesion.get(
                    f"{esquema}://{partes.netloc}/robots.txt",
                    timeout=config.TIMEOUT_SEGUNDOS,
                )
                if r.status_code == 200:
                    rp.parse(r.text.splitlines())
                    return rp
                if r.status_code in (401, 403):
                    # Acceso denegado al propio robots.txt: se trata como
                    # "todo prohibido", que es lo que dice el estándar.
                    rp.disallow_all = True
                    return rp
                if r.status_code >= 400:
                    return None
            except requests.RequestException:
                continue
        return None

    # ── límite de tasa ────────────────────────────────────────────
    def _esperar_turno(self, host: str) -> None:
        ultimo = self._ultimo_golpe.get(host)
        if ultimo is not None:
            falta = config.SEGUNDOS_ENTRE_PETICIONES - (time.monotonic() - ultimo)
            if falta > 0:
                time.sleep(falta)
        self._ultimo_golpe[host] = time.monotonic()

    # ── petición ──────────────────────────────────────────────────
    def obtener(
        self,
        url: str,
        *,
        etag: str = "",
        last_modified: str = "",
        solo_cabeceras: bool = False,
        navegador: bool = False,
        binario: bool = False,
    ) -> Respuesta:
        """GET (o HEAD) con todos los guardarraíles aplicados.

        `etag` / `last_modified` de la corrida anterior permiten que el
        servidor conteste 304 y no se descargue nada.

        `navegador=True` salta `requests` y va directo a Chromium. Es lo que
        usa una fuente que ya se sabe que lo necesita (`via_navegador` en el
        YAML), para no esperar a que `requests` falle cada corrida.

        `binario=True` trae los bytes sin decodificarlos (`cuerpo`), para
        imágenes. Pasa por el mismo robots.txt, el mismo reloj y el mismo
        criterio sobre cuándo recurrir al navegador.
        """
        host = dominio_de(url)
        origen = _netloc(url)

        if self._via_host.get(origen) == "muerto":
            # Ya falló en esta corrida por los dos caminos: no se espera otra
            # vez. Sin esto, un sitio caído con 25 páginas por descargar
            # costaba 25 veces lo que tarda en rendirse. Por ORIGEN, no por
            # dominio: que `ispa.org` no valga no dice nada de `www.ispa.org`.
            return Respuesta(
                url, False, motivo=self._motivo_host.get(origen, "host sin conexión")
            )

        if navegador and self.usar_navegador:
            self._via_host[origen] = "navegador"

        if self._via_host.get(origen) == "navegador":
            r = self.obtener_navegador(url, binario=binario)
            # Sin conexión ni por el navegador (estado 0) y sin que sea una
            # negativa de robots: el host está caído para esta corrida, y las
            # demás URLs suyas no tienen que esperar lo mismo.
            if not r.ok and not r.estado and r.motivo != "bloqueada_por_robots":
                self._marcar_muerto(origen, r.motivo)
            return r

        if not self.permitido(url):
            return Respuesta(url, False, motivo="bloqueada_por_robots")

        self._esperar_turno(host)

        cabeceras: dict[str, str] = {}
        if etag:
            cabeceras["If-None-Match"] = etag
        if last_modified:
            cabeceras["If-Modified-Since"] = last_modified

        try:
            r = self._pedir(url, cabeceras, solo_cabeceras)
        except Exception as e:  # noqa: BLE001 — se reporta, no se propaga
            motivo = f"{type(e).__name__}: {e}"
            if isinstance(e, _ERRORES_DE_CONEXION) and not solo_cabeceras:
                rescate = self._rescatar(url, origen, motivo, binario=binario)
                if rescate is not None:
                    return rescate
            if isinstance(e, _ERRORES_DE_HOST):
                self._marcar_muerto(origen, motivo)
            return Respuesta(url, False, motivo=motivo)

        if r.status_code == 304:
            return Respuesta(url, False, estado=304, motivo="sin_cambios")
        if r.status_code >= 400:
            return Respuesta(url, False, estado=r.status_code, motivo=f"HTTP {r.status_code}")

        return Respuesta(
            url=url,
            ok=True,
            estado=r.status_code,
            texto="" if solo_cabeceras or binario else _texto_de(r),
            etag=r.headers.get("ETag", ""),
            last_modified=r.headers.get("Last-Modified", ""),
            url_final=r.url,
            tipo=r.headers.get("Content-Type", "") if binario else "",
            cuerpo=r.content if binario else b"",
        )

    # `SSLError` no se reintenta: es determinista. Un certificado que no
    # verifica no verifica a la tercera, y los dos reintentos solo añadían
    # segundos de espera antes de poder probar otra cosa.
    @retry(
        stop=stop_after_attempt(config.MAX_REINTENTOS),
        wait=wait_exponential(multiplier=1, min=1, max=10),
        retry=retry_if_not_exception_type(requests.exceptions.SSLError),
        reraise=True,
    )
    def _pedir(self, url: str, cabeceras: dict[str, str], solo_cabeceras: bool):
        metodo = self.sesion.head if solo_cabeceras else self.sesion.get
        return metodo(
            url,
            headers=cabeceras,
            timeout=config.TIMEOUT_SEGUNDOS,
            allow_redirects=True,
        )

    # ── navegador ─────────────────────────────────────────────────
    def _marcar_muerto(self, host: str, motivo: str) -> None:
        self._via_host[host] = "muerto"
        self._motivo_host[host] = motivo

    def _chromium(self):
        if self._navegador is None:
            from .extraccion.navegador import Navegador

            self._navegador = Navegador()
        return self._navegador

    def _navegador_disponible(self) -> bool:
        if not self.usar_navegador:
            return False
        from .extraccion.navegador import Navegador

        return Navegador.disponible()

    def _rescatar(
        self, url: str, origen: str, motivo_previo: str, *, binario: bool = False
    ) -> Respuesta | None:
        """`requests` no conectó: se prueba con el navegador.

        Devuelve la respuesta del navegador si da algo que contar —éxito, o
        un rechazo que merece reportarse tal cual—, y None si no hay nada que
        añadir al fallo original.
        """
        if not self._navegador_disponible():
            return None

        r = self.obtener_navegador(url, binario=binario)
        if r.ok:
            self._via_host[origen] = "navegador"
            # Aquí sí por dominio: lo lee el sondeo para apuntar en el YAML que
            # ESA FUENTE necesita el navegador, y una fuente es un dominio.
            self.hosts_navegador.add(dominio_de(url))
            return r
        if r.motivo == "bloqueada_por_robots":
            return r
        if r.estado:
            # Contestó con un código de error: la página no existe o está
            # prohibida. Eso es más informativo que el fallo de conexión.
            return r
        # Tampoco el navegador conecta: el host está caído para esta corrida.
        self._marcar_muerto(origen, f"{motivo_previo} · el navegador tampoco: {r.motivo}")
        return Respuesta(url, False, motivo=self._motivo_host[origen])

    def obtener_navegador(
        self,
        url: str,
        *,
        renderizar: bool = False,
        espera_selector: str = "",
        binario: bool = False,
    ) -> Respuesta:
        """La misma petición, con Chromium como transporte y las mismas reglas."""
        host = dominio_de(url)
        if not self._navegador_disponible():
            return Respuesta(url, False, motivo="navegador no disponible", via="navegador")
        permitido, motivo = self._permitido_navegador(url)
        if not permitido:
            # Dos casos con el mismo «no se pide» y que no deben confundirse:
            # robots.txt que prohíbe, y robots.txt que no se pudo leer porque
            # no hay conexión. Llamar «bloqueada por robots» a lo segundo
            # mandaba a buscar el problema en la política del sitio cuando es
            # que el sitio no contesta.
            return Respuesta(url, False, motivo=motivo, via="navegador")

        self._esperar_turno(host)
        cuerpo = b""
        try:
            if binario:
                estado, cuerpo, cabeceras = self._chromium().ir_binario(url)
                texto = ""
            else:
                estado, texto, cabeceras = self._chromium().ir(
                    url, renderizar=renderizar, espera_selector=espera_selector
                )
        except Exception as e:  # noqa: BLE001 — se reporta, no se propaga
            return Respuesta(url, False, motivo=_motivo_navegador(e), via="navegador")

        if estado >= 400:
            return Respuesta(
                url, False, estado=estado, motivo=f"HTTP {estado}", via="navegador"
            )
        return Respuesta(
            url=url,
            ok=True,
            estado=estado,
            texto=texto,
            etag=cabeceras.get("etag", ""),
            last_modified=cabeceras.get("last-modified", ""),
            via="navegador",
            url_final=url,
            tipo=cabeceras.get("content-type", "") if binario else "",
            cuerpo=cuerpo,
        )

    def _permitido_navegador(self, url: str) -> tuple[bool, str]:
        """(¿se puede pedir?, motivo si no)."""
        origen = _netloc(url)
        if origen not in self._robots_nav:
            self._robots_nav[origen] = self._robots_con_navegador(url)
        rp, fallo = self._robots_nav[origen]
        if rp is None:
            return False, fallo
        if not rp.can_fetch(config.USER_AGENT, url):
            self.bloqueados.add(dominio_de(url))
            return False, "bloqueada_por_robots"
        return True, ""

    def _robots_con_navegador(
        self, url: str
    ) -> tuple[urllib.robotparser.RobotFileParser | None, str]:
        """robots.txt leído con el propio navegador: (parser, "") o (None, motivo).

        Aquí el criterio es más estricto que el de `_cargar_robots`, y con
        motivo: este camino solo se recorre con hosts a los que `requests` no
        pudo ni conectar, así que su robots.txt tampoco se pudo leer. Para un
        host así «no he podido leerlo» no autoriza nada. Si ni el navegador lo
        consigue por un fallo de red, no se pide, que es lo que manda el
        estándar (RFC 9309) para un robots.txt inalcanzable.
        """
        partes = urlparse(url)
        rp = urllib.robotparser.RobotFileParser()
        host = dominio_de(url)
        ultimo_fallo = "navegador: sin respuesta"
        for esquema in dict.fromkeys((partes.scheme or "https", "https", "http")):
            self._esperar_turno(host)
            try:
                estado, texto, _ = self._chromium().ir(
                    f"{esquema}://{partes.netloc}/robots.txt"
                )
            except Exception as e:  # noqa: BLE001
                ultimo_fallo = _motivo_navegador(e)
                continue
            if estado == 200:
                rp.parse(texto.splitlines())
                return rp, ""
            if estado in (401, 403):
                rp.disallow_all = True
                return rp, ""
            if estado >= 400:
                # No hay robots.txt: nada que respetar.
                rp.allow_all = True
                return rp, ""
        return None, f"sin conexión, no se pudo leer robots.txt ({ultimo_fallo})"

    def cerrar(self) -> None:
        if self._navegador is not None:
            self._navegador.cerrar()
            self._navegador = None


# Firmas de fallo de red y su explicación en una frase. Vive aquí, junto a
# quien produce esos fallos, y la usan el catálogo del frontal y el informe de
# cobertura: sin esto cada uno traducía por su cuenta, y los volcados de
# excepción (host, puerto, `_ssl.c:1010`) acababan en una celda de Excel o en
# el tooltip de una tarjeta.
#
# El orden importa: `NameResolutionError` llega envuelto en un
# `ConnectionError`, y un fallo combinado («requests… · el navegador
# tampoco: …») se explica por la primera firma que case.
_FALLOS_DE_RED = (
    ("bloqueada_por_robots", "su robots.txt no permite rastrearla"),
    ("NameResolutionError", "el dominio ya no resuelve"),
    ("ERR_NAME_NOT_RESOLVED", "el dominio ya no resuelve"),
    ("SSLError", "su certificado HTTPS no valida"),
    ("ERR_CERT_", "su certificado HTTPS no valida"),
    ("ConnectTimeout", "no respondió a tiempo"),
    ("ReadTimeout", "no respondió a tiempo"),
    ("ERR_CONNECTION_TIMED_OUT", "no respondió a tiempo"),
    ("ERR_TIMED_OUT", "no respondió a tiempo"),
    ("ConnectionError", "rechazó la conexión"),
    ("ERR_CONNECTION_REFUSED", "rechazó la conexión"),
    ("ERR_CONNECTION_RESET", "cortó la conexión"),
    ("sin conexión, no se pudo leer robots.txt", "no se pudo conectar"),
)


def explicar_fallo(motivo: str) -> str:
    """El fallo de red en una frase; si no se reconoce, el motivo tal cual."""
    for firma, explicacion in _FALLOS_DE_RED:
        if firma in (motivo or ""):
            return explicacion
    return motivo or ""


def _motivo_navegador(e: Exception) -> str:
    """El código de red de Chromium (`ERR_CONNECTION_TIMED_OUT`) y no el volcado."""
    texto = str(e)
    if "net::" in texto:
        codigo = texto.split("net::", 1)[1].split()[0].rstrip(".,:;")
        return f"navegador: {codigo}"
    return f"navegador: {type(e).__name__}: {texto[:120]}"
