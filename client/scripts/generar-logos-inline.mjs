// Angular no tiene el `?raw` de Vite: este script convierte los SVG de
// public/logos en un módulo TypeScript con el markup inline, para que los
// logos sigan heredando el color vía `currentColor` sin pedir un archivo
// aparte en tiempo de ejecución.
//
// Ejecutar tras cambiar cualquiera de esos SVG:  npm run logos
import { readFileSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..')

const LOGOS = {
  sinic: 'logo_sinic.svg',
  sipa: 'logo_sipa.svg',
  sia: 'logo_sia.svg',
  banco: 'banco.svg',
  soyCultura: 'logo_soycultura.svg',
  estimulos: 'logo_estimulos.svg',
}

const entradas = Object.entries(LOGOS).map(([clave, archivo]) => {
  const svg = readFileSync(join(raiz, 'public', 'logos', archivo), 'utf8').trim()
  return `  ${clave}: ${JSON.stringify(svg)},`
})

const salida = `// GENERADO por scripts/generar-logos-inline.mjs — no editar a mano.
// Fuente: public/logos/*.svg · Regenerar con: npm run logos
export const LOGOS_INLINE: Record<string, string> = {
${entradas.join('\n')}
}
`

writeFileSync(join(raiz, 'src', 'app', 'data', 'logos-inline.ts'), salida)
console.log(`logos-inline.ts generado con ${entradas.length} logos`)
