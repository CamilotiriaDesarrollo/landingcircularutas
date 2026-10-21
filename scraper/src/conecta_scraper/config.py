"""Rutas y constantes del scraper.

Todo cálculo de "futuro" usa America/Bogota explícitamente: la máquina que
corre el cron puede estar en otra zona y una convocatoria que vence hoy no
debe quedar en el pasado por un desfase de husos.
"""

from __future__ import annotations

from pathlib import Path
from zoneinfo import ZoneInfo

# scraper/src/conecta_scraper/config.py -> sube 3 niveles hasta scraper/
RAIZ_SCRAPER = Path(__file__).resolve().parents[2]
RAIZ_REPO = RAIZ_SCRAPER.parent

ZONA = ZoneInfo("America/Bogota")

# El Excel maestro lo mantiene el equipo a mano; el scraper NUNCA lo modifica
# en la fase de detección (ver §2 del plan: tiene tablas con rangos
# descuadrados, una validación #REF! rota y comentarios con tareas asignadas).
MAESTRO = RAIZ_REPO / "Ventana internacional" / "2026_06_02_Base_de_Datos_Internacionalización_2026.xlsx"
DIR_RESPALDOS = RAIZ_REPO / "Ventana internacional" / "respaldos"

DIR_FUENTES = RAIZ_SCRAPER / "fuentes"
DIR_DATOS = RAIZ_SCRAPER / "datos"
DIR_SALIDAS = RAIZ_SCRAPER / "salidas"
ARCHIVO_ESTADO = DIR_DATOS / "estado.json"
ARCHIVO_GEOCACHE = DIR_DATOS / "geocache.json"

# Identificable a propósito: si una fuente quiere que dejemos de consultarla,
# tiene a quién escribir.
USER_AGENT = "MinCulturas-CONECTA/1.0 (+servicioalciudadano@mincultura.gov.co)"

SEGUNDOS_ENTRE_PETICIONES = 1.0
TIMEOUT_SEGUNDOS = 20
MAX_REINTENTOS = 3

# Nombres de hoja tal como están en el archivo. Ojo con 'CirculaciónInt.':
# sin espacio y con punto final.
HOJA_MOVILIDAD = "Movilidad Internacional"
HOJA_CIRCULACION = "CirculaciónInt."
HOJA_CAT_MOVILIDAD = "Categorias_Movilidad"
HOJA_CAT_CIRCULACION = "Categoria_Circula"

# Fila donde está el encabezado de cada hoja (1-indexada, como en Excel).
# En Movilidad la fila 1 es un título ("Matriz de becas, investigación,
# movilidades y prácticas."), por eso el encabezado está en la 2.
FILA_ENCABEZADO = {
    HOJA_MOVILIDAD: 2,
    HOJA_CIRCULACION: 1,
}
