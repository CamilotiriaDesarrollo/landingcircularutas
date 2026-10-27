# Ventana Internacional: unificación visual 2026

## Alcance

Aplicar la identidad de Circulaturas a la Ventana Internacional y al Banco de Conocimiento, conservando los datos, el mapa mundial, sus eventos y la navegación por regiones.

## Paso a paso ejecutado

1. **Auditoría visual.** Se revisaron cabecera, cifras, filtros, pestañas, tarjetas de convocatorias y Banco de Conocimiento en escritorio, tableta y teléfono. Las tarjetas del acordeón tenían tres columnas estrechas y textos de 10 a 12 px.
2. **Identidad.** Se aplicaron los tokens del manual: lila `#4b3c89`, cobalto `#2e3192`, salmón `#ff8999` y azul claro `#bfd2d8`. Los títulos y números usan Montserrat; los cuerpos y controles, Verdana.
3. **Cabecera e indicadores.** Se sustituyó la marca de agua superpuesta por una etiqueta pequeña, se ajustó el tamaño del título y se agruparon las cifras sobre un fondo azul claro con acentos salmón. En teléfono las cifras pasan a dos columnas.
4. **Filtros y pestañas.** Los selectores tienen tamaño táctil y bordes visibles; la pestaña activa muestra un acento salmón. Se conservan los filtros y el cambio entre convocatorias abiertas y cerradas.
5. **Convocatorias.** El panel abierto muestra dos tarjetas por fila en escritorio y una en pantallas pequeñas. Aumentaron título, fecha y metadatos; los enlaces expandidos tienen una acción textual discreta. Se eliminó la coma suelta en registros sin ciudad.
6. **Regiones en móvil.** El disparador precede visualmente al contenido y las regiones cerradas ocultan sus tarjetas. Sigue funcionando el mismo acordeón y no se modificó la lógica del mapa.
7. **Banco de Conocimiento.** Se armonizaron cifras, filtros, tarjetas, espaciado y tipografía. Se conservaron los logos, sus colores de marca y los enlaces originales.

## Verificación

- Compilación Angular correcta con `npm run build`. Persiste una advertencia previa del presupuesto del paquete inicial: 1,03 MB frente a 1,00 MB.
- Inspección visual en 1920, 768 y 390 px; sin desbordamiento horizontal.
- Se comprobó la apertura de una tarjeta, el cambio de región, las pestañas abiertas/cerradas, el filtrado y la limpieza, la búsqueda del Banco y la presencia del mapa Leaflet.
