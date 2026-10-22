"""Playwright, solo para las fuentes que no sirven nada sin ejecutar JS.

Es el último recurso a propósito: arrancar un navegador cuesta segundos y
memoria, y una fuente que exige JS es una fuente que se romperá más seguido.
En la validación resultaron así el 18 % de los dominios de la cola larga y
portales grandes como FilmFreeway o el Portafolio de Estímulos del propio
Ministerio (una app Angular).

El navegador ya está descargado en la máquina (`ms-playwright/chromium`), así
que no hace falta `playwright install`.
"""

from __future__ import annotations

from .. import config


def contenido(url: str, *, espera_selector: str = "", timeout_ms: int = 25000) -> str:
    """HTML de la página después de ejecutar su JS. '' si no se pudo obtener."""
    try:
        from playwright.sync_api import sync_playwright
    except ImportError:
        return ""

    try:
        with sync_playwright() as p:
            navegador = p.chromium.launch(headless=True)
            try:
                pagina = navegador.new_page(
                    user_agent=config.USER_AGENT,
                    viewport={"width": 1280, "height": 1024},
                )
                pagina.goto(url, timeout=timeout_ms, wait_until="domcontentloaded")
                if espera_selector:
                    try:
                        pagina.wait_for_selector(espera_selector, timeout=timeout_ms)
                    except Exception:  # noqa: BLE001 — se devuelve lo que haya
                        pass
                else:
                    pagina.wait_for_timeout(1500)
                return pagina.content()
            finally:
                navegador.close()
    except Exception:  # noqa: BLE001 — el reporte lo registra como fuente sin datos
        return ""
