"""Capa HTTP: robots.txt, límite de tasa por dominio y reintentos.

Guardarraíles del plan (§10), implementados aquí para que ninguna otra parte
del scraper pueda saltárselos:

- `robots.txt` se consulta ANTES de cada dominio y se cachea por corrida. Si
  prohíbe la ruta, no se pide.
- 1 petición por segundo y por dominio.
- Timeout de 20 s, 3 reintentos con backoff.
- User-Agent identificable, con correo de contacto.
"""

from __future__ import annotations

import time
import urllib.robotparser
from dataclasses import dataclass, field

import requests
from tenacity import retry, stop_after_attempt, wait_exponential

from . import config
from .normalizar.enlaces import dominio_de


@dataclass
class Respuesta:
    url: str
    ok: bool
    estado: int = 0
    texto: str = ""
    etag: str = ""
    last_modified: str = ""
    motivo: str = ""  # por qué falló, si falló

    @property
    def contenido(self) -> str:
        return self.texto


@dataclass
class Cliente:
    """Cliente HTTP con los guardarraíles puestos.

    Una instancia por corrida: cachea robots.txt y lleva el reloj del límite
    de tasa por dominio.
    """

    sesion: requests.Session = field(default_factory=requests.Session)
    _robots: dict[str, urllib.robotparser.RobotFileParser | None] = field(
        default_factory=dict
    )
    _ultimo_golpe: dict[str, float] = field(default_factory=dict)
    bloqueados: set[str] = field(default_factory=set)

    def __post_init__(self) -> None:
        self.sesion.headers.update({"User-Agent": config.USER_AGENT})

    # ── robots.txt ────────────────────────────────────────────────
    def permitido(self, url: str) -> bool:
        host = dominio_de(url)
        if host not in self._robots:
            self._robots[host] = self._cargar_robots(host)
        rp = self._robots[host]
        if rp is None:
            # Sin robots.txt legible se asume permitido: es el comportamiento
            # estándar, un 404 en robots.txt no prohíbe nada.
            return True
        permitido = rp.can_fetch(config.USER_AGENT, url)
        if not permitido:
            self.bloqueados.add(host)
        return permitido

    def _cargar_robots(self, host: str):
        rp = urllib.robotparser.RobotFileParser()
        for esquema in ("https", "http"):
            try:
                r = self.sesion.get(
                    f"{esquema}://{host}/robots.txt",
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
    ) -> Respuesta:
        """GET (o HEAD) con todos los guardarraíles aplicados.

        `etag` / `last_modified` de la corrida anterior permiten que el
        servidor conteste 304 y no se descargue nada.
        """
        if not self.permitido(url):
            return Respuesta(url, False, motivo="bloqueada_por_robots")

        self._esperar_turno(dominio_de(url))

        cabeceras: dict[str, str] = {}
        if etag:
            cabeceras["If-None-Match"] = etag
        if last_modified:
            cabeceras["If-Modified-Since"] = last_modified

        try:
            r = self._pedir(url, cabeceras, solo_cabeceras)
        except Exception as e:  # noqa: BLE001 — se reporta, no se propaga
            return Respuesta(url, False, motivo=f"{type(e).__name__}: {e}")

        if r.status_code == 304:
            return Respuesta(url, False, estado=304, motivo="sin_cambios")
        if r.status_code >= 400:
            return Respuesta(url, False, estado=r.status_code, motivo=f"HTTP {r.status_code}")

        return Respuesta(
            url=url,
            ok=True,
            estado=r.status_code,
            texto="" if solo_cabeceras else r.text,
            etag=r.headers.get("ETag", ""),
            last_modified=r.headers.get("Last-Modified", ""),
        )

    @retry(
        stop=stop_after_attempt(config.MAX_REINTENTOS),
        wait=wait_exponential(multiplier=1, min=1, max=10),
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
