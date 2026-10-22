import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  isDevMode,
  viewChild,
  type AfterViewInit,
  type OnDestroy,
} from '@angular/core'
// Imports SOLO de tipo: TypeScript los borra al compilar, así que no meten
// React en el bundle. Lo que sí lo carga es el `import()` dinámico de abajo.
import type { ComponentType } from 'react'
import type { AgentationProps } from 'agentation'

/**
 * Monta el panel de anotaciones de Agentation sobre la app.
 *
 * Agentation solo se publica como componente de React (sus peerDependencies
 * son react y react-dom; no hay build agnóstico ni script suelto), así que
 * aquí se crea una raíz de React de un solo nodo y se monta dentro. React
 * entra al proyecto ÚNICAMENTE por esto, como devDependency: no es código que
 * se despliegue.
 *
 * Por eso el import es dinámico y va detrás de `isDevMode()`: en el build de
 * producción el módulo se queda en un chunk aparte que nunca se pide. El panel
 * tampoco tendría a quién hablarle fuera de local — su servidor MCP escucha en
 * 127.0.0.1:4747.
 */
@Component({
  selector: 'app-agentation',
  template: '<div #raiz></div>',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Agentation implements AfterViewInit, OnDestroy {
  private readonly raiz = viewChild.required<ElementRef<HTMLDivElement>>('raiz')
  private desmontar: (() => void) | null = null

  async ngAfterViewInit(): Promise<void> {
    if (!isDevMode()) return
    try {
      const [{ createElement }, { createRoot }, { Agentation: Panel }] = await Promise.all([
        import('react'),
        import('react-dom/client'),
        import('agentation'),
      ])
      const root = createRoot(this.raiz().nativeElement)
      // El componente se exporta con una firma que no deja inferir sus props
      // desde createElement; se anota con el tipo que el propio paquete publica.
      const Toolbar = Panel as ComponentType<AgentationProps>
      root.render(createElement(Toolbar, { endpoint: 'http://localhost:4747' }))
      this.desmontar = () => root.unmount()
    } catch (e) {
      // Que falte el paquete no debe tumbar la app: es una herramienta de
      // desarrollo, no parte del producto.
      console.warn('No se pudo montar Agentation:', e)
    }
  }

  ngOnDestroy(): void {
    this.desmontar?.()
  }
}
