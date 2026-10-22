import { ChangeDetectionStrategy, Component, isDevMode, signal } from '@angular/core'
import { AccesibilidadBar } from '@/components/accesibilidad-bar/accesibilidad-bar'
import { Agentation } from '@/components/agentation/agentation'
import { HeaderMincultura } from '@/components/header-mincultura/header-mincultura'
import { FooterMincultura } from '@/components/footer-mincultura/footer-mincultura'
// Dentro de un @defer de la plantilla: su catálogo son 210 fichas y no hace
// falta tenerlas en el bundle inicial para pintar la portada.
import { Fuentes } from '@/components/fuentes/fuentes'
import { TirillaF } from '@/components/tirilla-f/tirilla-f'
import { HomeLanding } from '@/pages/home-landing/home-landing'
// Solo se usa dentro del bloque @defer de la plantilla: por eso Angular la
// saca del bundle inicial, igual que hacía React.lazy.
import { InternacionalizacionPage } from '@/pages/internacionalizacion/internacionalizacion'
import { sistemasDemo } from '@/data/sistemasDemo'

type Vista = 'landing' | 'internacional'

/**
 * Equivale a `Home.tsx`: el shell que conmuta entre la landing y la ventana
 * internacional. No usa rutas a propósito — en React el cambio de vista es
 * estado local y la URL no cambia; meterlo en el router alteraría el
 * comportamiento del botón "atrás" del navegador.
 */
@Component({
  selector: 'app-root',
  imports: [
    AccesibilidadBar,
    HeaderMincultura,
    FooterMincultura,
    Fuentes,
    TirillaF,
    HomeLanding,
    InternacionalizacionPage,
    Agentation,
  ],
  templateUrl: './app.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class App {
  protected readonly vista = signal<Vista>('landing')
  protected readonly sistemas = sistemasDemo
  /** El panel de anotaciones solo existe en desarrollo. */
  protected readonly esDev = isDevMode()

  protected abrirInternacional(): void {
    this.vista.set('internacional')
    window.scrollTo({ top: 0, behavior: 'auto' })
  }

  protected volverALanding(): void {
    this.vista.set('landing')
    window.scrollTo({ top: 0, behavior: 'auto' })
  }
}
