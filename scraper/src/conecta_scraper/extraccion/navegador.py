"""Chromium, el último recurso: lo que `requests` no alcanza.

Hay dos usos y los dos pasan por `red.Cliente`, que es donde viven las reglas
de conducta (robots.txt, una petición por segundo, identificación):

1. **Transporte alternativo.** Algunos sitios no abren con `requests` y sí con
   un navegador: certificados con la cadena incompleta (Chromium descarga el
   intermedio que falta, OpenSSL no) o servidores que dejan sin contestar a un
   cliente Python. El extractor es el mismo de siempre —feed, wp-json,
   sitemap—; solo cambia quién trae los bytes.
2. **Renderizado.** Páginas que no sirven nada sin ejecutar su JavaScript
   (FilmFreeway, el Portafolio de Estímulos del Ministerio: una app Angular).

Este módulo solo sabe manejar el navegador. No decide a qué sitios ir ni si se
puede ir. Antes sí lo hacía —`cascada` llamaba a `contenido()` directamente—, y
era el único camino del scraper sin guardarraíles: no consultaba robots.txt ni
respetaba el límite de tasa.

Dos líneas que no se cruzan, y que quedan escritas aquí porque la tentación
sería cruzarlas:

- **Nunca se ignoran los errores de certificado.** Un certificado vencido o
  con el nombre equivocado es un problema del sitio; saltárselo sería
  entregarle a un tercero una conexión que el propio navegador marca como
  insegura, y desde un sistema de gobierno.
- **El navegador no se usa para saltarse un rechazo.** Se prueba cuando la
  conexión falla (TLS, tiempo de espera), nunca tras un 403, un 429 o un
  robots.txt que prohíbe. Eso es el servidor diciendo que no; cambiar de
  cliente para insistir sería evadir una negativa, no resolver un fallo.

El navegador ya está descargado en la máquina (`ms-playwright/chromium`), así
que no hace falta `playwright install`.
"""

from __future__ import annotations

from .. import config

# Una navegación que tarda más de esto se da por perdida.
TIMEOUT_MS = 25000


class Navegador:
    """Un Chromium compartido por toda la corrida, que se abre al primer uso.

    Arrancarlo cuesta uno o dos segundos y bastante memoria, y la mayoría de
    las corridas no lo necesitan: por eso no se abre hasta que alguien lo pide.
    """

    def __init__(self) -> None:
        self._pw = None
        self._nav = None
        self._ctx = None

    @staticmethod
    def disponible() -> bool:
        try:
            import playwright.sync_api  # noqa: F401
        except ImportError:
            return False
        return True

    def _contexto(self):
        if self._ctx is not None and self._nav is not None and self._nav.is_connected():
            return self._ctx

        # Si Chromium murió a mitad de corrida se arranca otro en vez de
        # fallar todas las navegaciones que quedan.
        self.cerrar()
        from playwright.sync_api import sync_playwright

        self._pw = sync_playwright().start()
        self._nav = self._pw.chromium.launch(headless=True)
        self._ctx = self._nav.new_context(
            # El mismo User-Agent identificable que usa `requests`, con el
            # correo de contacto. No se finge ser una persona.
            user_agent=config.USER_AGENT,
            viewport={"width": 1280, "height": 1024},
            ignore_https_errors=False,
        )
        return self._ctx

    def ir(
        self,
        url: str,
        *,
        renderizar: bool = False,
        espera_selector: str = "",
        timeout_ms: int = TIMEOUT_MS,
    ) -> tuple[int, str, dict[str, str]]:
        """(estado HTTP, cuerpo, cabeceras en minúscula). Lanza si no hay conexión.

        Sin `renderizar` devuelve el cuerpo tal como lo mandó el servidor —lo
        que se necesita para un feed, un sitemap o un JSON—. Con él, el HTML
        después de ejecutar el JavaScript de la página.
        """
        pagina = self._contexto().new_page()
        # Todo lo que haga Playwright con esta página, acotado por el mismo
        # tiempo. Sin esto solo `goto` tenía límite, y una página de spam con
        # JavaScript en bucle dejaba colgada una corrida entera.
        pagina.set_default_timeout(timeout_ms)
        try:
            resp = pagina.goto(url, timeout=timeout_ms, wait_until="domcontentloaded")
            if resp is None:
                raise RuntimeError("el navegador no recibió respuesta")
            estado = resp.status
            cabeceras = {k.lower(): v for k, v in resp.headers.items()}
            if estado >= 400:
                return estado, "", cabeceras

            if renderizar:
                if espera_selector:
                    try:
                        pagina.wait_for_selector(espera_selector, timeout=timeout_ms)
                    except Exception:  # noqa: BLE001 — se devuelve lo que haya
                        pass
                else:
                    pagina.wait_for_timeout(1500)
                # Una página que redirige con JavaScript justo ahora está
                # navegando, y `content()` falla con «the page is navigating».
                # Se espera a que asiente y se reintenta, en vez de dar por
                # caído un sitio que solo cambia de dirección.
                for _ in range(2):
                    try:
                        return estado, pagina.content(), cabeceras
                    except Exception:  # noqa: BLE001
                        pagina.wait_for_load_state("domcontentloaded", timeout=timeout_ms)
                        pagina.wait_for_timeout(1000)
                return estado, pagina.content(), cabeceras
            return estado, resp.text(), cabeceras
        finally:
            try:
                pagina.close()
            except Exception:  # noqa: BLE001
                pass

    def ir_binario(
        self, url: str, *, timeout_ms: int = TIMEOUT_MS
    ) -> tuple[int, bytes, dict[str, str]]:
        """Como `ir`, pero con los bytes sin decodificar: para imágenes.

        Existe porque el navegador es, para algunos sitios, la única vía de
        entrada (un certificado con la cadena incompleta que solo Chromium
        sabe completar), y ahí un logo tampoco se baja con `requests`.
        """
        pagina = self._contexto().new_page()
        pagina.set_default_timeout(timeout_ms)
        try:
            resp = pagina.goto(url, timeout=timeout_ms, wait_until="domcontentloaded")
            if resp is None:
                raise RuntimeError("el navegador no recibió respuesta")
            cabeceras = {k.lower(): v for k, v in resp.headers.items()}
            return resp.status, (resp.body() if resp.status < 400 else b""), cabeceras
        finally:
            try:
                pagina.close()
            except Exception:  # noqa: BLE001
                pass

    def cerrar(self) -> None:
        for objeto, metodo in ((self._ctx, "close"), (self._nav, "close"), (self._pw, "stop")):
            if objeto is None:
                continue
            try:
                getattr(objeto, metodo)()
            except Exception:  # noqa: BLE001 — cerrar no debe fallar la corrida
                pass
        self._pw = self._nav = self._ctx = None
