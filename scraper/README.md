# Scraper de convocatorias — Ventana Internacional

Detecta convocatorias nuevas y las deja en una cola para que **una persona las
apruebe**. Nada llega a la web sin esa aprobación.

Diseño completo: [`docs/PLAN-AUTOSCRAPER-CONVOCATORIAS.md`](../docs/PLAN-AUTOSCRAPER-CONVOCATORIAS.md).

## Estado

| Fase | Qué entrega | Estado |
|---|---|---|
| F0 | Paquete, dependencias, configuración | ✅ |
| F1 | Lectura del Excel maestro + normalización de enlaces | ✅ 225 registros (158 + 67) |
| F2 | `vigilancia.yaml` generado desde los dominios del maestro | ✅ 190 dominios |
| F3 | Cascada de extracción (feed → WP REST → sitemap → HTML) | ⬜ |
| F4 | Excel de cola + reportes | ⬜ |
| F5 | `publicar`: aprobadas → maestro → dataset del front | ⬜ |
| F6 | Tarea semanal en Task Scheduler | ⬜ |
| F7 | Botón en la Ventana Internacional (solo en dev) | ⬜ |

## Uso

Desde `scraper/src/`:

```bash
# Verifica entorno y que el Excel maestro se lee bien
python -m conecta_scraper diagnostico

# Genera fuentes/vigilancia.yaml desde los dominios del Excel
python -m conecta_scraper fuentes-init

# Igual, pero además consulta cada dominio para ver si tiene feed/API/sitemap.
# Tarda: va a 1 petición por segundo y por dominio, a propósito.
python -m conecta_scraper fuentes-init --sondear

# Sondear solo los primeros N, para probar sin esperar
python -m conecta_scraper fuentes-init --sondear --limite 12
```

## Dos niveles de fuente

**Nivel B — Vigilancia** (lo implementado). Los dominios que ya están en el
Excel maestro. No descubre convocatorias desconocidas: detecta la **nueva
edición** de las que el equipo ya registró. `vigilancia.yaml` se genera solo,
y volver a correr `fuentes-init` conserva lo ya sondeado.

**Nivel A — Descubrimiento.** Portales agregadores que publican convocatorias
nuevas de forma continua. Esa lista **no puede salir del Excel**, porque por
definición trata de lo que todavía no está en él. Pendiente (§8 del plan).

## Lo que el scraper nunca hace

- **No modifica el Excel maestro** en la fase de detección. Tiene tablas con
  rangos descuadrados, una validación `#REF!` rota y comentarios con tareas
  asignadas: escribir ahí es pedir una corrupción. `publicar` sí escribe, pero
  respalda antes, siempre.
- **No inventa datos.** Si una fecha no se puede parsear, la fila va a la cola
  con `confianza: baja` y la fecha en crudo. Si no hay coordenadas, se publica
  sin ellas y el reporte lo dice.
- **No ignora `robots.txt`.** Un dominio que lo prohíbe se marca
  `bloqueada_por_robots` y no se vuelve a consultar.
- **No usa IA en tiempo de ejecución.** La extracción es determinista. El
  precio: va a proponer ruido, y por eso la cola de aprobación humana no es
  opcional, es el diseño.

## Carpetas ignoradas por git

`datos/` (estado, caché de geocodificación, snapshots HTML) y `salidas/` (las
corridas). Se regeneran solas.
