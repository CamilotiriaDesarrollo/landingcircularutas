# Historial de cambios de Circulaturas — octubre de 2026

Fecha de cierre: 26 de octubre de 2026. Este documento reúne el trabajo de esta etapa de la plataforma local y complementa los documentos específicos de [identidad](IDENTIDAD-LANDING-2026.md), [agenda](AGENDA-FESTIVALES-2026.md) y [Ventana Internacional](VENTANA-INTERNACIONAL-IDENTIDAD-2026.md).

## 1. Identidad y landing

- Se aplicó la identidad visual 2026 del Ministerio: lila `#4b3c89`, cobalto `#2e3192`, rosa salmón `#ff8999` y azul Esperanza `#bfd2d8`. Los títulos usan Montserrat y el texto de lectura Verdana, con archivos locales. El logo institucional se usa sin redibujarlo.
- La portada se convirtió en una composición adaptable con fotografía de apoyo virada a lila y rosa, degradado continuo hacia el texto HTML y un único banner principal. Se retiraron los banners intermedios de Ecosistema y Marco Normativo.
- Se revisaron la bienvenida, la tarjeta «En Circulaturas podrás» y la llamada «Ventana Internacional»: menos peso visual, textos más legibles, acentos de color y una acción clara para abrir la otra vista.
- «Conoce el SNC» muestra qué es el sistema, su propósito y sus líneas de desarrollo. La sección y sus tarjetas se compactaron sin recortar información; el fondo conserva un degradado blanco–lila–blanco muy tenue.
- El Marco Normativo usa un acordeón horizontal con imágenes tenues a la izquierda que se funden con el fondo. Los separadores y contornos decorativos que competían con el contenido se retiraron.
- El Ecosistema de circulación organiza las fuentes en tarjetas estandarizadas, con búsqueda, filtros, paginación, «Ver más» e «Ir a la fuente» cuando hay enlace. Las cifras se destacan según el manual. El fondo empieza blanco, pasa gradualmente a azul Esperanza y termina sólido en ese azul, sin línea divisoria superior.

## 2. Mapa de Circuitos

- La vista inicial es el mapa de circulación cultural de Colombia. La navegación principal tiene tres pestañas: **Mapa de Circuitos**, **Constelación** y **Agenda**. Solo la seleccionada tiene fondo salmón; las demás son blancas con contorno salmón.
- El mapa conserva la identidad cromática de cada tipo de circuito. El panel izquierdo permite elegir tipo y región mediante pestañas y listas; el derecho explica el estado de selección y muestra la ficha del circuito. «Limpiar filtros» devuelve la vista general al elegir un tipo, una región o un circuito.
- Las líneas de contorno, las conexiones y los símbolos del mapa responden al tipo elegido. Se ajustaron la continuidad entre pestaña y panel, la lectura de las instrucciones y el despliegue inicial de la ficha al seleccionar un circuito.
- Se mantuvo la diferencia entre región territorial y categoría: una región puede reunir circuitos de varios colores. Los iconos del mapa representan la familia del circuito y no reutilizan indiscriminadamente el símbolo de libro.
- **Ajuste del 27 de octubre:** en la vista general del mapa, las flechas del carrusel, los controles territoriales y la guía lateral usan rosa salmón con fondos y degradados suaves. Los iconos permanecen en violeta para conservar contraste. Al elegir un tipo o circuito vuelve su color propio; Constelación y Agenda mantienen su identidad independiente.

## 3. Constelación de circuitos

- Se sustituyó el gráfico territorial anterior por una red navegable de circuitos. Una conexión existe cuando **dos circuitos comparten un municipio identificado por DIVIPOLA**; no se dibujan relaciones supuestas ni se obliga a conectar nodos aislados.
- La vista usa Cytoscape y una simulación de fuerzas para separar los nodos, alargar las aristas y dejar aire entre grupos. El tamaño del nodo refleja su número de conexiones; el color representa el tipo de circuito. Las etiquetas discretas ubican grupos territoriales y la interacción muestra las relaciones del nodo enfocado.
- Buscar, filtrar por tipo o región, seleccionar, acercar y volver a la vista general actúan sobre la red. Los paneles laterales son propios de Constelación: el izquierdo filtra y el derecho explica el circuito seleccionado, los municipios compartidos y las conexiones, con acceso para continuar en el mapa.
- El mapa y la constelación conservan selecciones y paneles independientes al cambiar de pestaña. El modelo de relaciones se encuentra en `grafo-circuitos.modelo.ts` y su visualización en `grafo-circuitos/`.

## 4. Agenda de festivales 2026

- Se incorporó una base de **700 festivales únicos** a partir del Excel de trabajo. El generador conserva categoría, fuente, fechas y estado de verificación, y contrasta las hojas del libro antes de publicar `festivales2026.json`.
- La Agenda usa polígonos del Marco Geoestadístico Nacional del DANE: 33 departamentos y 1119 municipios. **677 festivales** se vinculan a un municipio; los 23 sin municipio único siguen consultables sin inventar una ubicación.
- El panel izquierdo filtra por tema, departamento, municipio y mes. La selección también se puede hacer en el mapa, primero por departamento y luego por municipio. Los resultados se muestran en el panel derecho, sin marcadores puntuales ni conexiones de circuitos.
- El panel derecho abre en **Pendientes** y permite cambiar a **Ya pasaron** o **Todos**. Debajo del título, una cifra grande muestra cuántos festivales cumplen los filtros; por ejemplo, «Todos» muestra 700 y al elegir enero el conteo se recalcula. Las tarjetas cerradas dan prioridad al día y mes; al abrirlas aparecen el intervalo, la descripción, la verificación y la fuente.
- Las fechas imprecisas se presentan como tales. Los eventos que solo tienen mes no reciben un día ficticio. Los datos, decisiones de correspondencia territorial y pasos de regeneración están detallados en [Agenda de festivales 2026](AGENDA-FESTIVALES-2026.md).

## 5. Ventana Internacional y Banco de Conocimiento

- La Ventana Internacional adoptó la misma tipografía, cifras y paleta institucional, conservando el mapa mundial y el acordeón de regiones. Se corrigió el encuadre al filtrar por país y se distribuyeron los eventos de un mismo país dentro de su polígono para distinguir sus marcadores.
- Los marcadores usan un símbolo de calendario y el color asignado al continente. La tarjeta del mapa se compactó: nombre y ciudad/país, con borde superior del mismo color; al seleccionar se indica si la posición es aproximada.
- Las convocatorias muestran tarjetas más proporcionadas, con un degradado suave según el continente y acción de ir al sitio siempre visible cuando existe URL. Los filtros y pestañas siguen funcionando en escritorio y móvil.
- **Ajuste del 27 de octubre:** las tarjetas de convocatorias tienen una altura fija y ya no despliegan datos al seleccionarlas. Muestran tipo, título, lugar, fecha del evento o cierre, enfoque de una línea y modalidad; el enlace «Ir al sitio» ocupa siempre la misma posición. La selección conserva su vínculo con el mapa. Los enlaces `www.` del catálogo se normalizan a HTTPS y solo se omite la acción cuando la fuente no publicó una URL válida. Se amplió el espacio visible del acordeón móvil para mostrar completa la primera tarjeta.
- Al pasar de una convocatoria a otra, el mapa centra el marcador seleccionado y mantiene la ficha emergente sobre ese punto. Se cancelan movimientos anteriores del mapa y la ficha no cambia por su cuenta el encuadre.
- El Banco de Conocimiento se integró en la Ventana con cifras, búsqueda y filtros. **Disciplina** precede a los demás filtros y determina el color de las tarjetas; el mismo color se ve en la lista. Se acortó su cabecera al retirar un párrafo redundante. Las tarjetas muestran información mínima, «Ver más» y enlace directo a la fuente cuando está disponible.
- El registro de fuentes, su identidad visual y sus logos se generan desde los archivos de `scraper/fuentes/` y `scraper/src/conecta_scraper/`, con sus recursos publicados en `client/public/logos/fuentes/`.

## 6. Datos y reproducibilidad

- Se conservan los archivos de origen del mapa y de festivales en `Datos de mapa/`, el libro maestro de la Ventana en `Ventana internacional/`, los recursos visuales en `client/public/` y los generadores en `client/scripts/`.
- Las copias publicables que consume la aplicación viven en `client/public/data/`. La geografía de la Agenda y el reparto de eventos internacionales se generan mediante scripts específicos y mantienen sus notas de procedencia.
- El scraper incorpora el catálogo del Banco de Conocimiento, la captura de identidad de las fuentes, la normalización de enlaces y la memoria de decisiones. La publicación de convocatorias conserva la revisión humana descrita en [su documentación](../scraper/README.md).
- Los JSON y TXT de consultas exploratorias de la raíz quedan fuera de Git. Los respaldos automáticos del Excel, dependencias, compilaciones y cachés también se excluyen.

## 7. Verificación y estado al cierre

- La compilación de Angular finaliza correctamente con `npm.cmd run build` dentro de `client/`.
- Se revisaron en navegador las vistas de escritorio y móvil, el cambio entre Mapa, Constelación y Agenda, los filtros territoriales y temporales de Agenda, el contador de resultados, la selección de país y los marcadores de la Ventana, y la lectura de la landing.
- Queda un aviso **no bloqueante** del presupuesto del paquete inicial: aproximadamente **1,04 MB** frente al límite configurado de **1,00 MB**. No impide compilar ni ejecutar la plataforma.

## Referencias para la próxima etapa

- [Plan y decisiones de identidad](IDENTIDAD-LANDING-2026.md)
- [Datos y reglas de la Agenda](AGENDA-FESTIVALES-2026.md)
- [Identidad de la Ventana Internacional](VENTANA-INTERNACIONAL-IDENTIDAD-2026.md)
- [Scraper y publicación de convocatorias](../scraper/README.md)
