# Adaptación de la landing al Manual de Identidad Visual 2026

## Fuente y decisiones

Referencia: `MANUAL DE IDENTIDAD MINISTERIO DE CULTURA_V22026.pdf`, versión V2 del 22 de octubre de 2026, suministrada en la carpeta local de políticas del Ministerio.

- Págs. 8–10: usar el logo corto V1 como versión principal. Su paleta es Lila Cultura `#4b3c89`, Azul cobalto `#2e3192`, Rosa creativo `#ff8999` y Esperanza `#bfd2d8`.
- Págs. 15–16: la identidad institucional general usa Nunito Sans y reserva Verdana para documentos editables. La muestra de presentaciones de la pág. 51 indica Montserrat para títulos y Verdana para cuerpos de texto. Por indicación visual posterior del equipo, la plataforma adopta esta última pareja tipográfica; el logo oficial sigue intacto.
- Págs. 22–23: las iniciativas se integran tipográficamente a la identidad; no se inventan símbolos institucionales nuevos ni se altera el archivo del logo.
- Págs. 30–31: la marca necesita espacio de reserva; se favorecen títulos claros, bloques de texto breves y llamados a la acción visibles. Los tamaños de 36/44 pt citados allí corresponden a piezas digitales, por lo que en web se usa una escala adaptable y legible.

## Plan de trabajo

1. **Base de identidad.** Incorporar los cuatro colores como variables y alojar las fuentes seleccionadas localmente. Revisar contraste para no usar el rosa o el azul grisáceo como texto pequeño sobre blanco.
2. **Marca institucional.** Sustituir el logo previo del encabezado por el PNG V1 blanco sin redibujarlo, conservar su proporción y darle espacio. Repetirlo con mesura en el pie de página.
3. **Presentación y navegación.** Ajustar tamaños de títulos y texto, fondos, tarjeta de beneficios y llamado a Ventana Internacional con una jerarquía clara.
4. **Secciones inferiores.** Aplicar la paleta a Ecosistema, Marco Normativo y Equipo; conservar los colores de tipo de circuito dentro del mapa y las fotografías existentes.
5. **Banners de sección.** Sustituir los cuatro banners rasterizados anteriores por composiciones adaptables con fotografía, texto HTML y la paleta del manual 2026.
6. **Verificación.** Compilar, probar escritorio y móvil, comprobar que imágenes y fuente carguen y que el acordeón, filtros y navegación sigan funcionando.

## Alcance

Los cuatro colores son la identidad de la landing y de su marco institucional. Los colores temáticos del mapa, la constelación y la agenda siguen comunicando sus categorías propias. El rosa se usa principalmente como acento; los textos y controles de lectura descansan sobre el lila o el cobalto.

## Cierre del plan

| Punto | Estado | Evidencia |
| --- | --- | --- |
| 1. Base de identidad | Terminado | Variables con los cuatro HEX oficiales; Montserrat variable y Verdana regular, negrita y cursiva alojadas en `client/public/fonts/`. Lila y cobalto sobre blanco superan 9:1 de contraste; el rosa y Esperanza se usan como acentos, fondos y bordes, no como texto pequeño sobre blanco. |
| 2. Marca institucional | Terminado | Logo corto V1 blanco del manual en encabezado y pie. El PNG no se redibujó; los cinco archivos tipográficos copiados para la interfaz coinciden por SHA-256 con los recursos del manual. |
| 3. Presentación y navegación | Terminado | Jerarquía de títulos, texto, tarjeta de beneficios y llamada a Ventana Internacional ajustada. Se probó la apertura y el regreso a la landing. |
| 4. Secciones inferiores | Terminado | Ecosistema, Marco Normativo y Equipo usan la nueva identidad; se mejoró el tamaño y contraste del texto pequeño. El mapa conserva los colores de sus tipos de circuito y usa Verdana en sus etiquetas. Se retiraron estilos y datos anteriores sin uso. |
| 5. Banners de sección | Terminado | Solo permanece el banner «Circulaturas» al inicio. Ecosistema y Marco Normativo comienzan directamente con su contenido, sin separadores fotográficos. |
| 6. Verificación | Terminado | `npm run build` finalizó. Chrome local: 320, 390, 768, 1024, 1920 y 2560 px sin desbordamiento ni errores de página; fuente, logo y banners cargan. Se probaron los seis años del acordeón en 320–1024 px, los filtros de Ecosistema, la selección de Equipo, Agenda y la navegación a Ventana Internacional. |

La compilación conserva un aviso de presupuesto inicial de **1,02 MB frente a 1,00 MB** (aproximadamente 19 kB de exceso tras la migración). No impide generar ni ejecutar la aplicación; una futura optimización del paquete inicial puede tratarlo sin cambiar la identidad visual.

## Ajuste de presentación

En la presentación inicial de la landing se unificó el violeta del titular y la tarjeta en Lila Cultura. La bienvenida, los párrafos y el lema usan un neutro oscuro para reducir la cantidad de tonos violetas en la lectura; el rosa queda como acento breve.

La llamada a Ventana Internacional se presenta como una tarjeta salmón más amplia, con degradado hacia un tono claro, título Lila Cultura en Montserrat, globo decorativo giratorio y una acción visible «Explorar». La tarjeta completa es un solo botón accesible que abre su vista; en la preferencia de movimiento reducido se detiene el globo. Las pestañas Mapa de Circuitos, Constelación y Agenda usan la misma familia salmón: la activa en color sólido y las otras con fondo blanco y contorno salmón, siempre con texto violeta.

## Auditoría de títulos y tipografía

Los títulos sobre superficies claras usan Lila Cultura `#4b3c89` en la landing, el mapa, la agenda, el ecosistema y las tarjetas de recursos. Por la referencia de la pág. 51 seleccionada por el equipo, los títulos usan Montserrat y los cuerpos, controles de formulario y etiquetas de Leaflet usan Verdana, ambas alojadas en `client/public/fonts/`. Los títulos sobre paneles morados u oscuros conservan blanco para mantener el contraste. Se comprobó en Chrome la carga efectiva de las fuentes, la tipografía calculada de los encabezados y la ausencia de desbordamiento a 1920, 768, 390 y 320 px.

## Ajuste posterior: Ecosistema

Tras revisar la sección en la pantalla de 1920 × 911, se retiró la altura fija de una pantalla y la proporción cuadrada de las tarjetas: ambas reglas recortaban las descripciones, especialmente a 1024 px. El encabezado, la búsqueda, los filtros y la paginación ahora forman una jerarquía compacta. La cuadrícula usa cuatro, tres, dos o una columna según el espacio disponible, y cada tarjeta crece lo necesario para mostrar su contenido. Se conservan los colores temáticos y los 32 registros.

Verificación en Chrome local a 320, 390, 768, 1024, 1440 y 1920 px: sin tarjetas recortadas, desbordamiento horizontal ni errores de página. Se comprobaron paginación, búsqueda, filtro temático y filtro por dirección. La compilación finalizó con el mismo aviso de presupuesto inicial.

El Ecosistema usa ahora un degradado vertical de blanco a Azul Esperanza `#bfd2d8`, que termina en azul sólido y no lleva línea divisoria superior. El título, la descripción, los filtros y la navegación usan lila o cobalto para conservar la lectura sobre estos tonos claros. Dos cifras tomadas del directorio —fuentes registradas y temáticas disponibles— mantienen el tratamiento editorial de números grandes en lila con rótulos salmón. El cambio se limita a esta sección y se revisó a 1920, 768, 390 y 320 px sin desbordamiento; el filtro Agenda sigue mostrando seis fuentes.

## Migración de los banners al manual 2026

La decisión posterior del equipo sustituye la reserva de banners rasterizados del plan inicial. Solo permanece el banner «Circulaturas» al inicio de la landing, con el título en Montserrat y Lila Cultura. Se retiraron los separadores de Ecosistema y Marco Normativo, que comienzan directamente con su contenido. Siguiendo la muestra de presentaciones del manual (pág. 51), la fotografía del banner superior ocupa el lado izquierdo y el texto descansa a la derecha; en móvil, la fotografía queda arriba. Un degradado continuo pasa del lila de la fotografía al rosa y termina en salmón pálido al otro extremo. La fotografía se lleva a escala de grises y recibe el virado lila-rosa en modo `color`; su borde se desvanece sobre el mismo degradado de fondo. El título y los textos usan violeta. La fotografía no se muestra a color natural. El archivo oficial del logo no se altera y permanece en el encabezado y pie.

El banner superior usa `FOTO 1.png` de `Plantilla ppt_Carpeta/RECURSOS GRAFICOS/FOTOS APOYO/fotos_viradas/` en la carpeta oficial del manual. Se retiró su margen transparente y se redujo para web como `mapa-oficial.webp` en `client/public/images/identidad-2026/`. La versión derivada de `FOTO 2.png` se eliminó del proyecto al quitar el banner anterior de portada. El logo blanco V1 en uso coincide byte a byte con `ASSETS/LOGO CULTURA/LOGO_V1_BLANCO.png`.

Para Ecosistema y Marco Normativo se generaron `ecosistema-colaboracion.webp` y `marco-dialogo.webp` con la herramienta integrada `imagegen`. Sus prompts pidieron, respectivamente, un equipo cultural colaborando alrededor de recursos digitales y una mesa de diálogo sobre política cultural, en formato panorámico, sin texto ni logos y con espacio para títulos HTML. Tras retirar ambos separadores, ninguno de esos archivos se muestra en la landing. Las dos fotografías generadas que se habían usado provisionalmente en Portada y Mapa se retiraron del proyecto al incorporar los recursos oficiales.

Antes de retirar el banner intermedio, se verificaron los tres banners en Chrome local a 320, 390, 700, 768, 1024 y 1920 px: imágenes cargadas, filtros activos, títulos completos, sin desbordamiento horizontal ni errores de página.
