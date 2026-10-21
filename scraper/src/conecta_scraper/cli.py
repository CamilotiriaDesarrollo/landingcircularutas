"""CLI del scraper.

    python -m conecta_scraper diagnostico      # entorno y lectura del maestro
    python -m conecta_scraper fuentes-init     # genera fuentes/vigilancia.yaml
    python -m conecta_scraper fuentes-init --sondear --limite 20
"""

from __future__ import annotations

import argparse
import sys
from collections import Counter

from . import config, maestro, registro
from .normalizar import enlaces as mod_enlaces
from .normalizar.texto import slug


def _cmd_diagnostico(_args: argparse.Namespace) -> int:
    import importlib.metadata as md

    print("── Entorno ──────────────────────────────────────────")
    print(f"  Python            {sys.version.split()[0]}")
    for paquete in (
        "playwright", "pandas", "beautifulsoup4", "lxml", "requests",
        "pydantic", "tenacity", "openpyxl", "xlsxwriter",
        "dateparser", "feedparser", "rapidfuzz", "tldextract", "trafilatura",
    ):
        try:
            print(f"  {paquete:18}{md.version(paquete)}")
        except md.PackageNotFoundError:
            print(f"  {paquete:18}FALTA")

    print("\n── Excel maestro ────────────────────────────────────")
    print(f"  Ruta   {config.MAESTRO}")
    if not config.MAESTRO.exists():
        print("  ERROR: no existe")
        return 1

    registros = maestro.leer()
    por_hoja = Counter(r.hoja for r in registros)
    print(f"  Registros          {len(registros)}")
    for hoja, n in por_hoja.items():
        print(f"    {hoja:26}{n}")
    print(f"  Con URL            {sum(1 for r in registros if r.url)}")
    print(f"  Sin URL            {sum(1 for r in registros if not r.url)}")
    print(f"  Con fecha límite   {sum(1 for r in registros if r.fecha_limite)}")
    print(f"  Verificados (Si)   {sum(1 for r in registros if r.verificado == 'Si')}")

    vocab = maestro.leer_vocabularios()
    print(f"\n  Catálogos de vocabulario: {len(vocab)}")
    for nombre, valores in list(vocab.items())[:6]:
        print(f"    {nombre:30}{len(valores)} valores")

    return 0


def _cmd_fuentes_init(args: argparse.Namespace) -> int:
    registros = maestro.leer()

    # Un dominio puede alimentar varias filas y las dos hojas.
    por_dominio: dict[str, list] = {}
    for r in registros:
        if r.dominio:
            por_dominio.setdefault(r.dominio, []).append(r)

    ruta = registro.ruta_vigilancia()
    previo = registro.cargar(ruta).por_dominio()

    fuentes: list[registro.Fuente] = []
    for dominio, filas in sorted(por_dominio.items()):
        anterior = previo.get(dominio)
        no_vigilable = mod_enlaces.es_no_vigilable(f"https://{dominio}")
        fuentes.append(
            registro.Fuente(
                id=slug(dominio) or dominio,
                dominio=dominio,
                url=filas[0].url,
                # Si ya se sondeó antes, se respeta lo detectado.
                acceso=(
                    "no_vigilable" if no_vigilable
                    else (anterior.acceso if anterior else "desconocido")
                ),
                url_feed=anterior.url_feed if anterior else "",
                url_api=anterior.url_api if anterior else "",
                js=anterior.js if anterior else False,
                hojas=sorted({f.hoja for f in filas}),
                ejemplos=[f.nombre for f in filas][:5],
                motivo=(
                    "red social o formulario: no es scrapeable de forma fiable"
                    if no_vigilable else (anterior.motivo if anterior else "")
                ),
                activa=anterior.activa if anterior else True,
            )
        )

    if args.sondear:
        from .red import Cliente
        from .sondeo import actualizar_fuente

        cliente = Cliente()
        objetivo = [f for f in fuentes if f.vigilable]
        if args.limite:
            objetivo = objetivo[: args.limite]
        print(f"Sondeando {len(objetivo)} dominios "
              f"(1 petición/s por dominio, respetando robots.txt)…\n")
        for i, f in enumerate(objetivo, 1):
            actualizar_fuente(cliente, f)
            print(f"  [{i:>3}/{len(objetivo)}] {f.dominio:42} {f.acceso}"
                  f"{'  ' + f.motivo if f.motivo else ''}")

    registro.guardar(registro.RegistroFuentes(fuentes=fuentes), ruta)

    print(f"\n── {ruta.relative_to(config.RAIZ_REPO)} ──")
    print(f"  Dominios          {len(fuentes)}")
    conteo = Counter(f.acceso for f in fuentes)
    for acceso, n in conteo.most_common():
        print(f"    {acceso:16}{n}")
    print(f"  Vigilables        {sum(1 for f in fuentes if f.vigilable)}")
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="conecta_scraper",
        description="Detección de convocatorias nuevas para la Ventana Internacional.",
    )
    sub = parser.add_subparsers(dest="comando", required=True)

    sub.add_parser("diagnostico", help="Verifica entorno y lectura del Excel maestro")

    p_init = sub.add_parser(
        "fuentes-init", help="Genera fuentes/vigilancia.yaml desde el Excel maestro"
    )
    p_init.add_argument(
        "--sondear", action="store_true",
        help="Además, consulta cada dominio para detectar feed/API/sitemap",
    )
    p_init.add_argument(
        "--limite", type=int, default=0,
        help="Sondear solo los primeros N dominios (para probar sin esperar)",
    )

    args = parser.parse_args(argv)
    return {
        "diagnostico": _cmd_diagnostico,
        "fuentes-init": _cmd_fuentes_init,
    }[args.comando](args)


if __name__ == "__main__":
    raise SystemExit(main())
