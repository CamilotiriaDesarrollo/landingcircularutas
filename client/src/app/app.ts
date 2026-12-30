import { ChangeDetectionStrategy, Component, effect, inject, isDevMode } from '@angular/core'
import { AccesibilidadBar } from '@/components/accesibilidad-bar/accesibilidad-bar'
import { Agentation } from '@/components/agentation/agentation'
import { HeaderMincultura } from '@/components/header-mincultura/header-mincultura'
import { FooterMincultura } from '@/components/footer-mincultura/footer-mincultura'
import { TirillaF } from '@/components/tirilla-f/tirilla-f'
import { HomeLanding } from '@/pages/home-landing/home-landing'
// Las dos solo se usan dentro de bloques @defer de la plantilla: por eso
// Angular las saca del bundle inicial, igual que hacía React.lazy. Van en
// bloques separados para que el teléfono no descargue el código de Leaflet
// que trae la versión de escritorio.
import { InternacionalizacionPage } from '@/pages/internacionalizacion/internacionalizacion'
import { VentanaMovil } from '@/pages/ventana-movil/ventana-movil'
import { sistemasDemo } from '@/data/sistemasDemo'
import { Pantalla } from '@/services/pantalla'
import { Navegacion } from '@/services/navegacion'
import { EstilosLeaflet } from '@/services/estilos-leaflet'

/**
 * Equivale a `Home.tsx`: el shell que conmuta entre la landing y la ventana
 * internacional. No usa rutas a propósito — en React el cambio de vista es
 * estado local y la URL no cambia; meterlo en el router alteraría el
 * comportamiento del botón "atrás" del navegador. El estado vive en el
 * servicio `Navegacion` para que el menú del teléfono también pueda cambiarlo.
 */
@Component({
  selector: 'app-root',
  imports: [
    AccesibilidadBar,
    HeaderMincultura,
    FooterMincultura,
    TirillaF,
    HomeLanding,
    InternacionalizacionPage,
    VentanaMovil,
    Agentation,
  ],
  templateUrl: './app.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class App {
  private readonly navegacion = inject(Navegacion)
  protected readonly esMovil = inject(Pantalla).esMovil
  protected readonly vista = this.navegacion.vista
  protected readonly sistemas = sistemasDemo
  /** El panel de anotaciones solo existe en desarrollo. */
  protected readonly esDev = isDevMode()

  constructor() {
    // La hoja de Leaflet solo hace falta donde hay mapas: en escritorio.
    const estilosLeaflet = inject(EstilosLeaflet)
    effect(() => {
      if (!this.esMovil()) estilosLeaflet.asegurar()
    })
  }

  protected abrirInternacional(): void {
    this.navegacion.abrirInternacional()
  }

  protected volverALanding(): void {
    this.navegacion.volverALanding()
  }
}
