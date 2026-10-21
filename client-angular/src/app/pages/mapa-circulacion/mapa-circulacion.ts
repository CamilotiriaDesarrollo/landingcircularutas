import { ChangeDetectionStrategy, Component } from '@angular/core'

/**
 * PENDIENTE DE PORTAR — este componente es un marcador de posición.
 *
 * El original (`client/src/pages/MapaCirculacion.tsx`, 3.423 líneas) todavía
 * no se ha portado. Lo que SÍ está portado es su lógica pura, en
 * `mapa-circulacion.logica.ts`: 123 declaraciones (mallas de colisión para
 * los nombres de municipio, solvers de posición de etiquetas y banderines,
 * cálculos de encuadre, constructores de iconos de Leaflet), copiadas
 * verbatim y verificadas línea a línea contra el original.
 *
 * Lo que falta es la capa de render: pasar de react-leaflet a la API
 * imperativa de Leaflet (crear el mapa en ngAfterViewInit, dibujar capas,
 * destruirlo en ngOnDestroy) y la plantilla del panel y la ficha.
 *
 * Existe hoy para que `HomeLanding` compile y el resto de la migración se
 * pueda verificar sin esperar al mapa.
 */
@Component({
  selector: 'app-mapa-circulacion',
  template: `
    <div class="mcirc" style="padding: 64px 24px; text-align: center; color: #7a6faa">
      Mapa de circulación — pendiente de portar a Angular.
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MapaCirculacion {}
