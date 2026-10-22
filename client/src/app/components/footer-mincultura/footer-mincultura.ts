import { ChangeDetectionStrategy, Component } from '@angular/core'
import { REDES_SOCIALES } from '@/data/redesSociales'

@Component({
  selector: 'app-footer-mincultura',
  templateUrl: './footer-mincultura.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FooterMincultura {
  protected readonly redes = REDES_SOCIALES
}
