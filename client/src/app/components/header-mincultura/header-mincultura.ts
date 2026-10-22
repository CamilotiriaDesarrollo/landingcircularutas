import { ChangeDetectionStrategy, Component } from '@angular/core'
import { REDES_SOCIALES } from '@/data/redesSociales'

@Component({
  selector: 'app-header-mincultura',
  templateUrl: './header-mincultura.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class HeaderMincultura {
  protected readonly redes = REDES_SOCIALES

  protected irAlInicio(): void {
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }
}
