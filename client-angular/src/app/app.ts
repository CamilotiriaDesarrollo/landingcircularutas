import { ChangeDetectionStrategy, Component } from '@angular/core'
import { AccesibilidadBar } from '@/components/accesibilidad-bar/accesibilidad-bar'
import { HeaderMincultura } from '@/components/header-mincultura/header-mincultura'
import { FooterMincultura } from '@/components/footer-mincultura/footer-mincultura'

@Component({
  selector: 'app-root',
  imports: [AccesibilidadBar, HeaderMincultura, FooterMincultura],
  templateUrl: './app.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class App {}
