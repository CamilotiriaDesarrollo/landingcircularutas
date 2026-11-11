"""CLI del scraper.

    python -m conecta_scraper diagnostico       # entorno y lectura del maestro
    python -m conecta_scraper fuentes-init      # genera fuentes/vigilancia.yaml
    python -m conecta_scraper fuentes-init --sondear
    python -m conecta_scraper identidad         # logo y color de cada sitio del banco
    python -m conecta_scraper fuentes-front     # genera el catálogo del frontal
    python -m conecta_scraper scrape            # corrida completa
    python -m conecta_scraper scrape --nivel A --solo res-artis
    python -m conecta_scraper publicar --entrada <xlsx> [--simulacro]
    python -m conecta_scraper pendientes --archivo <json> [--cola <xlsx>]
    python -m conecta_scraper revision-web --archivo <json> --revisor <nombre> --decisiones <json>
"""

from __future__ import annotations

import argparse
import sys
import time
from collections import Counter
from pathlib import Path

from . import (
    bloqueo, config, dedup, decisiones, estado as mod_estado, fuentes_front,
    maestro, registro,
)
from .modelo import Contexto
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
        # Solo para `identidad` (los logos del banco de conocimiento).
        "Pillow", "numpy",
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

    print("\n── Fuentes ──────────────────────────────────────────")
    for ruta in (registro.ruta_agregadores(), registro.ruta_vigilancia()):
        reg = registro.cargar(ruta)
        conteo = Counter(f.acceso for f in reg.fuentes)
        print(f"  {ruta.name:20}{len(reg.fuentes):>4} fuentes  "
              f"{dict(conteo.most_common(5))}")

    print("\n── Memoria ──────────────────────────────────────────")
    vistos = decisiones.hashes_vistos()
    est = mod_estado.cargar()
    print(f"  decisiones.jsonl   {len(vistos)} hashes ya propuestos")
    print(f"  estado.json        {len(est.fuentes)} fuentes con historial"
          f"  (última corrida: {est.ultima_corrida or '—'})")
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
                nivel="B",
                url=filas[0].url,
                url_listado=anterior.url_listado if anterior else "",
                acceso=(
                    "no_vigilable" if no_vigilable
                    else (anterior.acceso if anterior else "desconocido")
                ),
                url_feed=anterior.url_feed if anterior else "",
                url_api=anterior.url_api if anterior else "",
                url_sitemap=anterior.url_sitemap if anterior else "",
                js=anterior.js if anterior else False,
                # Sin esto, regenerar el registro borraba lo que el sondeo
                # había descubierto sobre qué sitios solo abren con navegador.
                via_navegador=anterior.via_navegador if anterior else False,
                curada=anterior.curada if anterior else "",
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
        if not args.resondear:
            objetivo = [f for f in objetivo if f.acceso == "desconocido"]
        if args.limite:
            objetivo = objetivo[: args.limite]
        print(f"Sondeando {len(objetivo)} dominios "
              f"(1 petición/s por dominio, respetando robots.txt)…\n")
        try:
            for i, f in enumerate(objetivo, 1):
                actualizar_fuente(cliente, f)
                print(f"  [{i:>3}/{len(objetivo)}] {f.dominio:42} {f.acceso:14}"
                      f"{'[navegador] ' if f.via_navegador else ''}"
                      f"{f.url_listado or f.url_feed or f.url_api or ''}"
                      f"{'  ' + f.motivo if f.motivo else ''}", flush=True)
        finally:
            cliente.cerrar()

    registro.guardar(
        registro.RegistroFuentes(nivel="B", fuentes=fuentes), ruta
    )

    print(f"\n── {ruta.relative_to(config.RAIZ_REPO)} ──")
    print(f"  Dominios          {len(fuentes)}")
    conteo = Counter(f.acceso for f in fuentes)
    for acceso, n in conteo.most_common():
        print(f"    {acceso:16}{n}")
    print(f"  Vigilables        {sum(1 for f in fuentes if f.vigilable)}")
    print(f"  Extraíbles        {sum(1 for f in fuentes if f.extraible)}")
    print(f"  Con url_listado   {sum(1 for f in fuentes if f.url_listado)}")
    return 0


def _elegir_fuentes(args: argparse.Namespace) -> list[registro.Fuente]:
    fuentes = registro.cargar_todas()
    if args.nivel:
        fuentes = [f for f in fuentes if f.nivel == args.nivel.upper()]
    if args.solo:
        agujas = [a.strip().lower() for a in args.solo.split(",") if a.strip()]
        fuentes = [
            f for f in fuentes
            if any(a in f.id.lower() or a in (f.dominio or "").lower() for a in agujas)
        ]
    fuentes = [f for f in fuentes if f.extraible]
    if args.limite:
        fuentes = fuentes[: args.limite]
    return fuentes


def _cmd_scrape(args: argparse.Namespace) -> int:
    from .extraccion import cascada
    from .red import Cliente
    from .salida import cobertura, excel, reporte

    inicio = time.monotonic()
    hoy = config.hoy()
    corrida = config.sello_corrida()
    ruta_maestro = Path(args.maestro) if args.maestro else None

    fuentes = _elegir_fuentes(args)
    if not fuentes:
        print("No hay fuentes extraíbles con ese filtro. "
              "¿Corriste `fuentes-init --sondear`?")
        return 1

    print(f"── Corrida {corrida} ──")
    print(f"  Hoy ({config.ZONA}): {hoy}")
    print(f"  Fuentes: {len(fuentes)}  "
          f"(nivel A: {sum(1 for f in fuentes if f.nivel == 'A')}, "
          f"nivel B: {sum(1 for f in fuentes if f.nivel == 'B')})\n")

    registros = maestro.leer(ruta_maestro)
    indice = dedup.construir(registros)
    ctx = Contexto.desde_vocabularios(maestro.leer_vocabularios(ruta_maestro), hoy)
    cliente = Cliente()
    est = mod_estado.cargar()

    resultados = []
    try:
        for i, fuente in enumerate(fuentes, 1):
            try:
                resultado = cascada.procesar(
                    fuente, cliente, ctx, est, indice, corrida,
                    guardar_snapshot=not args.sin_snapshots,
                )
            except Exception as e:  # noqa: BLE001
                # Último cortafuegos: perder una fuente es aceptable, perder la
                # corrida entera (Excel, reportes, ETag, decisiones) no lo es.
                resultado = cascada.Resultado(
                    fuente_id=fuente.id,
                    error=f"excepción no prevista: {type(e).__name__}: {e}",
                )
                est.registrar(fuente.id, 0, resultado.error)
            resultados.append(resultado)
            print(f"  [{i:>3}/{len(fuentes)}] {fuente.id:36} {resultado.resumen}",
                  flush=True)
    finally:
        # Chromium, si se abrió, es un proceso hijo: dejarlo vivo tras una
        # corrida que falla lo deja ocupando memoria hasta reiniciar.
        cliente.cerrar()

    nuevos = [c for r in resultados for c in r.nuevos]
    descartes = [
        (r.fuente_id, nombre, motivo)
        for r in resultados
        for nombre, motivo in r.descartados
    ]
    # El catálogo ENTERO, no `fuentes`: esa ya viene filtrada por `extraible`,
    # y las que se quedaron fuera —72 de 210 en la corrida 2026-10-22_1209— son
    # justo las que nadie estaba mirando.
    #
    # Con el maestro, para contar cuántas convocatorias de la base vienen de
    # cada fuente; y con las corridas anteriores, para saber si una caída es la
    # primera o lleva semanas (un 503 de una vez no es un sitio muerto).
    filas_cobertura = cobertura.construir(
        registro.cargar_todas(), resultados, est,
        registros=registros,
        previos=cobertura.errores_previos(config.DIR_SALIDAS, corrida),
    )

    carpeta = config.DIR_SALIDAS / corrida
    ruta_excel = None
    if nuevos or not args.solo_si_hay:
        ruta_excel = excel.escribir(
            nuevos,
            carpeta / f"Convocatorias_nuevas_{corrida}.xlsx",
            corrida=corrida, hoy=hoy, ruta_maestro=ruta_maestro,
            descartes=descartes, cobertura=filas_cobertura,
        )

    ruta_md, _ = reporte.escribir(
        resultados, carpeta=carpeta, corrida=corrida, hoy=hoy,
        estado_corrida=est, ruta_excel=ruta_excel, cobertura=filas_cobertura,
        duracion_s=time.monotonic() - inicio,
    )

    if nuevos and not args.en_seco:
        decisiones.registrar_propuestas(nuevos, corrida)
    if not args.en_seco:
        mod_estado.guardar(est)

    print(f"\n── Resultado ──")
    print(f"  Nuevos para revisar  {len(nuevos)}")
    print(f"  Descartados          {sum(len(r.descartados) for r in resultados)}")
    print(f"  Fuentes con error    {sum(1 for r in resultados if r.error)}")
    if ruta_excel:
        print(f"  Excel de cola        {ruta_excel}")
    print(f"  Reporte              {ruta_md}")
    if args.en_seco:
        print("  (en seco: no se escribió estado.json ni decisiones.jsonl)")

    # Código de salida distinto de cero si TODAS las fuentes fallaron: así la
    # tarea de Windows lo marca como fallido y queda visible.
    return 1 if resultados and all(r.error for r in resultados) else 0


def main(argv: list[str] | None = None) -> int:
    _forzar_utf8()
    parser = argparse.ArgumentParser(
        prog="conecta_scraper",
        description="Detección de convocatorias nuevas para la Ventana Internacional.",
    )
    sub = parser.add_subparsers(dest="comando", required=True)

    sub.add_parser("diagnostico", help="Verifica entorno, maestro, fuentes y memoria")

    p_init = sub.add_parser(
        "fuentes-init", help="Genera fuentes/vigilancia.yaml desde el Excel maestro"
    )
    p_init.add_argument(
        "--sondear", action="store_true",
        help="Además, consulta cada dominio para detectar feed/API/sitemap/listado",
    )
    p_init.add_argument(
        "--resondear", action="store_true",
        help="Volver a sondear también los dominios ya clasificados",
    )
    p_init.add_argument(
        "--limite", type=int, default=0,
        help="Sondear solo los primeros N dominios (para probar sin esperar)",
    )

    p_front = sub.add_parser(
        "fuentes-front",
        help="Genera client/src/app/data/bancoConocimiento.ts (banco de conocimiento internacional)",
    )
    p_front.add_argument(
        "--salida", default="",
        help="Escribir el .ts en otra ruta (para probar sin tocar el cliente)",
    )

    p_ident = sub.add_parser(
        "identidad",
        help="Trae el logo y el color de cada sitio del banco de conocimiento",
    )
    p_ident.add_argument("--solo", default="",
                         help="Solo los dominios que contengan estos textos (separados por coma)")
    p_ident.add_argument("--sin-red", action="store_true", dest="sin_red",
                         help="No pedir nada: volver a decidir con lo ya descargado")
    p_ident.add_argument("--rehacer", action="store_true",
                         help="Volver a descargar también los sitios que ya se trajeron")
    p_ident.add_argument("--workers", type=int, default=8, help="Sitios consultados a la vez")
    p_ident.add_argument("--sin-navegador", action="store_true", dest="sin_navegador",
                         help="No hacer la segunda vuelta con Chromium")

    p_scrape = sub.add_parser("scrape", help="Corrida completa: detecta y deja el Excel de cola")
    p_scrape.add_argument("--nivel", choices=["A", "B", "a", "b"], default="",
                          help="Solo Nivel A (descubrimiento) o solo Nivel B (vigilancia)")
    p_scrape.add_argument("--solo", default="",
                          help="Filtra fuentes por id o dominio (separados por coma)")
    p_scrape.add_argument("--limite", type=int, default=0, help="Primeras N fuentes")
    p_scrape.add_argument("--maestro", default="",
                          help="Usar otra copia del Excel maestro (obligatorio en pruebas)")
    p_scrape.add_argument("--en-seco", action="store_true", dest="en_seco",
                          help="No escribe estado.json ni decisiones.jsonl")
    p_scrape.add_argument("--sin-snapshots", action="store_true", dest="sin_snapshots",
                          help="No guarda el HTML crudo de auditoría")
    p_scrape.add_argument("--solo-si-hay", action="store_true", dest="solo_si_hay",
                          help="No crear el Excel si no hubo nada nuevo")

    p_pub = sub.add_parser("publicar", help="Pasa las filas aprobadas al maestro y al front")
    p_pub.add_argument("--entrada", required=True, help="Excel de cola ya revisado")
    p_pub.add_argument("--maestro", default="", help="Otra copia del maestro")
    p_pub.add_argument("--simulacro", action="store_true",
                       help="Informa qué haría, sin escribir nada")
    p_pub.add_argument("--decisiones", default="",
                       help="Otro archivo de decisiones. Con --maestro se usa "
                            "uno junto a esa copia, para que las pruebas no "
                            "contaminen el historial real")
    p_pub.add_argument("--sin-geo", action="store_true", dest="sin_geo",
                       help="No geocodificar (más rápido; deja sin coordenadas lo nuevo)")

    p_pend = sub.add_parser("pendientes",
                            help="Actualiza la cola que la página ofrece para revisar")
    p_pend.add_argument("--archivo", required=True, help="pendientes.json (rama corridas)")
    p_pend.add_argument("--cola", action="append",
                        help="Excel de cola cuyas filas sin decidir se suman (repetible)")

    p_rev = sub.add_parser("revision-web",
                           help="Publica lo que el equipo decidió en la página")
    p_rev.add_argument("--archivo", required=True, help="pendientes.json (rama corridas)")
    p_rev.add_argument("--revisor", required=True, help="Quién decidió")
    p_rev.add_argument("--decisiones", required=True,
                       help='JSON: [{"hash", "decision", "region"?, "pais"?}]')
    p_rev.add_argument("--salida", required=True,
                       help="Dónde dejar el Excel de cola que se publica, para auditar")
    p_rev.add_argument("--resultado", required=True,
                       help="JSON con el resultado, que lee la página")
    p_rev.add_argument("--origen", default="manual", help="Quién lo pidió")
    p_rev.add_argument("--sin-geo", action="store_true", dest="sin_geo")

    args = parser.parse_args(argv)

    if args.comando in ("scrape", "publicar", "revision-web"):
        from .publicar import cmd_publicar
        from .revision import cmd_revision_web

        try:
            with bloqueo.tomar():
                return {
                    "scrape": _cmd_scrape,
                    "publicar": cmd_publicar,
                    "revision-web": cmd_revision_web,
                }[args.comando](args)
        except bloqueo.CorridaEnCurso as e:
            print(f"ERROR: {e}")
            return 2

    if args.comando == "identidad":
        # Import tardío: arrastra Pillow y numpy, y que falten no debe tumbar
        # `scrape`, que es la tarea semanal.
        from .identidad import cmd_identidad

        return cmd_identidad(args)

    if args.comando == "pendientes":
        from .revision import cmd_pendientes

        return cmd_pendientes(args)

    return {
        "diagnostico": _cmd_diagnostico,
        "fuentes-init": _cmd_fuentes_init,
        "fuentes-front": fuentes_front.cmd_fuentes_front,
    }[args.comando](args)


def _forzar_utf8() -> None:
    """Task Scheduler lanza el proceso con la codificación ANSI del sistema.

    En es-CO eso es cp1252, y el primer `print` con caracteres de caja (──)
    mataba la corrida semanal con UnicodeEncodeError antes de hacer nada.
    """
    for flujo in (sys.stdout, sys.stderr):
        try:
            flujo.reconfigure(encoding="utf-8", errors="replace")
        except (AttributeError, ValueError):  # flujo redirigido o ya cerrado
            pass


if __name__ == "__main__":
    raise SystemExit(main())
