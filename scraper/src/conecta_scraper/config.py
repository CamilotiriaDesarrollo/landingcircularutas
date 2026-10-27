"""Rutas y constantes del scraper.

Todo cálculo de "futuro" usa America/Bogota explícitamente: la máquina que
corre el cron puede estar en otra zona y una convocatoria que vence hoy no
debe quedar en el pasado por un desfase de husos.
"""

from __future__ import annotations

from datetime import date, datetime
from pathlib import Path
from zoneinfo import ZoneInfo

# scraper/src/conecta_scraper/config.py -> sube 3 niveles hasta scraper/
RAIZ_SCRAPER = Path(__file__).resolve().parents[2]
RAIZ_REPO = RAIZ_SCRAPER.parent

ZONA = ZoneInfo("America/Bogota")


def hoy() -> date:
    """Hoy en Bogotá, no en la zona de la máquina que corra el cron."""
    return datetime.now(ZONA).date()


def sello_corrida() -> str:
    """Identificador de corrida, también usado como nombre de carpeta."""
    return datetime.now(ZONA).strftime("%Y-%m-%d_%H%M")

# El Excel maestro lo mantiene el equipo a mano; el scraper NUNCA lo modifica
# en la fase de detección (ver §2 del plan: tiene tablas con rangos
# descuadrados, una validación #REF! rota y comentarios con tareas asignadas).
MAESTRO = RAIZ_REPO / "Ventana internacional" / "2026_06_02_Base_de_Datos_Internacionalización_2026.xlsx"
DIR_RESPALDOS = RAIZ_REPO / "Ventana internacional" / "respaldos"

DIR_FUENTES = RAIZ_SCRAPER / "fuentes"
DIR_DATOS = RAIZ_SCRAPER / "datos"
DIR_SALIDAS = RAIZ_SCRAPER / "salidas"
DIR_SNAPSHOTS = DIR_DATOS / "snapshots"

# Caché desechable: ETag, Last-Modified, última corrida por fuente. Vive en
# scraper/datos/, que el .gitignore excluye — perderlo no pierde información.
ARCHIVO_ESTADO = DIR_DATOS / "estado.json"
ARCHIVO_GEOCACHE = DIR_DATOS / "geocache.json"

# Registro de decisiones: NO es caché, es la memoria de lo aprobado y lo
# rechazado, y lo único que impide volver a proponer cada semana lo mismo.
# Vive fuera de datos/ a propósito, para que git lo versione.
ARCHIVO_DECISIONES = RAIZ_SCRAPER / "decisiones.jsonl"

# Dataset del frontal. Fue una tupla de dos mientras convivieron el cliente
# React y el de Angular; desde la migración hay un solo `client/` (Angular),
# así que queda una sola ruta. Sigue siendo tupla porque `publicar` la itera.
DATASETS_FRONT = (RAIZ_REPO / "client" / "public" / "data" / "eventosInternacionales.json",)

# Banco de conocimiento internacional: los sitios que se enseñan al público,
# cada uno con su logo, su nombre y una descripción. Lo GENERA `fuentes-front`
# desde los dos YAML de fuentes/, `banco.yaml` (escrito a mano) e
# `identidad.json` (lo escribe `identidad`). Es un .ts y no un .json porque el
# frontal lo importa, no lo descarga, y así el compilador avisa si cambia el
# contrato.
BANCO_CONOCIMIENTO_TS = RAIZ_REPO / "client" / "src" / "app" / "data" / "bancoConocimiento.ts"
# Lo que se cuenta de cada sitio, escrito por una persona.
RUTA_BANCO = DIR_FUENTES / "banco.yaml"
# Lo que trae la máquina de cada sitio (logo, color, si abre). Se versiona: el
# generador no debe necesitar red, y los logos que referencia están en git.
RUTA_IDENTIDAD = DIR_FUENTES / "identidad.json"
# Los logos ya normalizados, servidos por el propio sitio. Se copian aquí en
# vez de enlazarlos: así quien abre la página no le avisa a 200 sitios ajenos.
DIR_LOGOS_FUENTES = RAIZ_REPO / "client" / "public" / "logos" / "fuentes"
# Lo crudo de cada sitio (HTML analizado, logos tal como se descargaron).
# Desechable, como el resto de `datos/`.
DIR_IDENTIDAD = DIR_DATOS / "identidad"

# De aquí se recuperan las 67 coordenadas que alguien geocodificó A MANO, para
# no volver a pedirlas a un servicio. Se buscan en varias ubicaciones porque la
# ruta ya cambió una vez (`src/data/` en React, `src/app/data/` en Angular) y
# el fallo era silencioso: la siembra devolvía 0 y nadie se enteraba hasta que
# se perdiera la caché.
CANDIDATOS_DATASET_TS = (
    RAIZ_REPO / "client" / "src" / "app" / "data" / "eventosInternacionales.ts",
    RAIZ_REPO / "client" / "src" / "data" / "eventosInternacionales.ts",
)


def dataset_ts() -> Path | None:
    """La primera ubicación del dataset embebido que exista, o None."""
    return next((r for r in CANDIDATOS_DATASET_TS if r.exists()), None)

# Similitud de títulos para considerar duplicado, del MISMO año. Dos ediciones
# de años distintos no son duplicados: son exactamente lo que buscamos.
UMBRAL_SIMILITUD = 90
# Dentro del mismo dominio se puede ser más laxo: 176 de los 190 dominios del
# maestro aportan una sola convocatoria, así que dos títulos parecidos del
# mismo sitio y año son casi siempre el mismo llamado con otra redacción.
UMBRAL_SIMILITUD_MISMO_DOMINIO = 75

# Tope por fuente y corrida: una fuente con el selector roto puede devolver
# cientos de bloques basura, y eso no debe inundar la cola de revisión.
MAX_CANDIDATOS_POR_FUENTE = 60

# Dos corridas seguidas sin un solo resultado = fuente para revisar.
FALLOS_PARA_REVISAR = 2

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
