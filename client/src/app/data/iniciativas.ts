// ════════════════════════════════════════════════════════════════
// Ecosistema de circulación — fuentes de información del Ministerio
// Fuente: "Matriz de existencias" (sistemas de información para la
// circulación cultural). Cada iniciativa se etiqueta con uno o más
// mecanismos de circulación (categorías) y enlaza a su fuente.
// ════════════════════════════════════════════════════════════════

export type CategoriaId =
  | 'mapa'
  | 'agenda'
  | 'agentes'
  | 'contenidos'
  | 'oportunidades'
  | 'internacionalizacion'
  | 'circuitos'

export interface Categoria {
  id: CategoriaId
  label: string
  labelNav: string
  color: string
  icono: string // path SVG (viewBox 0 0 24 24)
}

export const CATEGORIAS: Categoria[] = [
  {
    id: 'mapa',
    label: 'Mapa interactivo',
    labelNav: 'Mapa interactivo',
    color: '#7C3AED',
    icono:
      'M9 20l-5.447-2.724A1 1 0 0 1 3 16.382V5.618a1 1 0 0 1 1.447-.894L9 7m0 13l6-3m-6 3V7m6 10l5.447 2.724A1 1 0 0 0 21 18.382V7.618a1 1 0 0 0-.553-.894L15 4m0 13V4m0 0L9 7',
  },
  {
    id: 'agenda',
    label: 'Agenda nacional',
    labelNav: 'Agenda',
    color: '#0EA5E9',
    icono:
      'M8 2v4m8-4v4M3 10h18M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z',
  },
  {
    id: 'agentes',
    label: 'Agentes y redes',
    labelNav: 'Agentes y redes',
    color: '#10B981',
    icono:
      'M17 20h5v-2a4 4 0 0 0-3-3.87M9 20H4v-2a4 4 0 0 1 3-3.87m6-1.13a4 4 0 1 0-4-4 4 4 0 0 0 4 4zm6 0a3 3 0 1 0-2-5.24M5 9.76A3 3 0 1 1 7 4.52',
  },
  {
    id: 'contenidos',
    label: 'Contenidos en circulación',
    labelNav: 'Contenidos',
    color: '#F59E0B',
    icono: 'M21 8v13H3V8M1 3h22v5H1zM10 12h4',
  },
  {
    id: 'oportunidades',
    label: 'Oportunidades',
    labelNav: 'Oportunidades',
    color: '#EF4444',
    icono: 'M3 11l18-5v12L3 14v-3zM11.6 16.8a3 3 0 1 1-5.8-1.6',
  },
  {
    id: 'internacionalizacion',
    label: 'Internacionalización',
    labelNav: 'Internacionalización',
    color: '#8B5CF6',
    icono:
      'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18',
  },
  {
    id: 'circuitos',
    label: 'Circuitos vivos',
    labelNav: 'Circuitos vivos',
    color: '#EC4899',
    icono: 'M4 4v6h6M20 20v-6h-6M20 9A8 8 0 0 0 6 5L4 7m16 10-2 2a8 8 0 0 1-14-4',
  },
]

// Temas que actúan como atajos de navegación hacia el ecosistema
export const TEMAS_NAV: CategoriaId[] = [
  'agenda',
  'agentes',
  'contenidos',
  'oportunidades',
  'circuitos',
]

export const ventanaInternacional = {
  id: 'internacionalizacion',
  labelNav: 'Ventana Internacional',
  labelCompleto: 'Ventana de internacionalización',
}

export interface EnlaceExtra {
  label: string
  url: string
}

export interface Iniciativa {
  id: string
  nombre: string
  direccion: string
  tipo: string
  descripcion: string
  categorias: CategoriaId[]
  url?: string
  enlacesExtra?: EnlaceExtra[]
  nota?: string
  publico: boolean
}

export const DIRECCIONES: Record<string, string> = {
  dacmi: 'Dirección de Audiovisuales, Cine y Medios Interactivos',
  biblioteca: 'Biblioteca Nacional',
  poblaciones: 'Dirección de Poblaciones',
  artes: 'Dirección de Artes',
  dede: 'Dirección de Economía y Emprendimiento (DEDE)',
  cna: 'Centro Nacional de las Artes',
  museos: 'Museo Nacional de Colombia',
  icanh: 'Instituto Colombiano de Antropología e Historia (ICANH)',
  patrimonio: 'Dirección de Patrimonio y Memoria',
  infraestructura: 'Grupo de Infraestructura Cultural',
  fomento: 'Dirección de Fomento Regional',
}

export const iniciativas: Iniciativa[] = [
  // ── DACMI ──────────────────────────────────────────────────────
  {
    id: 'banco-contenidos',
    nombre: 'Banco de Contenidos',
    direccion: 'dacmi',
    tipo: 'Portal web público',
    descripcion:
      'Reúne la producción audiovisual, sonora y multimedia apoyada y/o producida por el Ministerio desde 1989 hasta el presente. Gratuito y de acceso legal.',
    categorias: ['contenidos'],
    url: 'https://bancodecontenidos.mincultura.gov.co/',
    publico: true,
  },
  {
    id: 'retina-latina',
    nombre: 'Retina Latina',
    direccion: 'dacmi',
    tipo: 'Plataforma digital pública',
    descripcion:
      'Plataforma pública y de cooperación internacional para ver cine latinoamericano con acceso libre, dirigida a ciudadanos de América Latina y el Caribe.',
    categorias: ['contenidos', 'internacionalizacion'],
    url: 'https://www.retinalatina.org/',
    publico: true,
  },
  {
    id: 'nuestrocine',
    nombre: 'Nuestrocine.co',
    direccion: 'dacmi',
    tipo: 'Plataforma digital pública',
    descripcion:
      'Dónde y cuándo disfrutar del cine colombiano: funciones, salas, ciudades, títulos en streaming y películas presentes en festivales del territorio.',
    categorias: ['contenidos', 'agenda'],
    url: 'https://nuestrocine.co/',
    publico: true,
  },
  {
    id: 'publicaciones-dacmi',
    nombre: 'Publicaciones DACMI',
    direccion: 'dacmi',
    tipo: 'Página web',
    descripcion:
      'Herramientas y recursos para el sector audiovisual y cinematográfico que fortalecen los procesos creativos, productivos y de circulación del ecosistema.',
    categorias: ['contenidos'],
    url: 'https://www.mincultura.gov.co/direcciones/audiovisuales-cine-y-medios-interactivos/Paginas/serviciosinformacion/publicaciones.aspx',
    publico: true,
  },
  {
    id: 'mapa-comunicacion-vida',
    nombre: 'Mapa de Comunicación para la Vida',
    direccion: 'dacmi',
    tipo: 'Herramienta interactiva geolocalizada',
    descripcion:
      'Mapa geolocalizado de agentes de la comunicación comunitaria, popular y alternativa (audiovisual, cine comunitario, sonoro, escrito, visual y digital). Hace parte de la Red de Comunicación para la Vida.',
    categorias: ['mapa', 'agentes'],
    url: 'https://conectacultura.co/mapa-audiovisual-de-la-diversidad',
    nota: 'Figura como "Mapa Audiovisual de la Diversidad"; se hipervinculará en Circulaturas.',
    publico: true,
  },

  // ── Biblioteca Nacional ────────────────────────────────────────
  {
    id: 'relata',
    nombre: 'Relata — Red de talleres de escritura',
    direccion: 'biblioteca',
    tipo: 'Página web · Agenda',
    descripcion:
      'Articula talleres y tertulias de escritura creativa, ampliando sus posibilidades de circulación y encuentro, y consolidando la comunidad existente.',
    categorias: ['agenda', 'agentes'],
    url: 'https://redrelata.co/',
    publico: true,
  },
  {
    id: 'ferias-del-libro',
    nombre: 'Ferias del Libro Nacionales e Internacionales',
    direccion: 'biblioteca',
    tipo: 'Agenda · Directorio',
    descripcion: 'Directorio y programación de ferias del libro regionales e internacionales.',
    categorias: ['agenda', 'internacionalizacion'],
    url: 'https://feriasdellibro.com/ferias/',
    publico: true,
  },
  {
    id: 'librerias',
    nombre: 'Directorio de Librerías',
    direccion: 'biblioteca',
    tipo: 'Base de datos · Directorio',
    descripcion: 'Directorio de librerías de la Cámara Colombiana del Libro.',
    categorias: ['agentes'],
    url: 'https://librerias.camlibro.com.co/',
    publico: true,
  },
  {
    id: 'rnbp',
    nombre: 'Red Nacional de Bibliotecas Públicas',
    direccion: 'biblioteca',
    tipo: 'Portal público · Directorio · Mapa',
    descripcion:
      'Información institucional, directorio, memoria, programación, contenidos audiovisuales y estrategias de circulación de la red y sus escenarios.',
    categorias: ['agentes', 'mapa'],
    url: 'https://siise.bibliotecanacional.gov.co/DirectorioRNBP',
    enlacesExtra: [
      {
        label: 'Mapa de bibliotecas en comunidades étnicas',
        url: 'https://www.bibliotecanacional.gov.co/es-co/actividades/noticias/en-la-bnc/mapa-de-bibliotecas-en-comunidades-etnicas',
      },
    ],
    publico: true,
  },

  // ── Dirección de Poblaciones ───────────────────────────────────
  {
    id: 'festivales-indigenas',
    nombre: 'Festivales indígenas',
    direccion: 'poblaciones',
    tipo: 'Base de datos · Directorio',
    descripcion:
      'Directorio de festivales indígenas para el módulo de agenda. La difusión en clave de circulación exige cuidado con saberes y cosmovisiones.',
    categorias: ['agenda'],
    nota: 'Se contempla incorporar lengua de señas colombiana en la plataforma.',
    publico: false,
  },

  // ── Artes ──────────────────────────────────────────────────────
  {
    id: 'sia',
    nombre: 'SIA — Sistema de Información de las Artes',
    direccion: 'artes',
    tipo: 'Bases de datos · Catálogos · Mapas · Estadísticas',
    descripcion:
      'Sistema de información de las artes: directorios, agendas, catálogos, convocatorias y reportes. Incluye mapeo en desarrollo con programación y cifras de impacto.',
    categorias: ['mapa', 'agenda', 'contenidos', 'oportunidades'],
    url: 'https://siartes.mincultura.gov.co/#/home',
    enlacesExtra: [
      { label: 'Calendario', url: 'https://siartes.mincultura.gov.co/#/calendario' },
      { label: 'Catálogo', url: 'https://siartes.mincultura.gov.co/#/home-catalogo' },
      { label: 'Convocatorias', url: 'https://siartes.mincultura.gov.co/#/convocatorias' },
    ],
    nota: 'El nuevo SIA está en proceso de desarrollo (Dirección de Artes).',
    publico: true,
  },
  {
    id: 'simus',
    nombre: 'SiMus — Sistema de Información de la Música',
    direccion: 'artes',
    tipo: 'Bases de datos · Catálogos · Directorios',
    descripcion:
      'Sistema de información de la música: agrupaciones, directorios, agendas, catálogos, mapas y reportes estadísticos del sector.',
    categorias: ['agentes', 'contenidos'],
    url: 'https://simus.mincultura.gov.co/',
    enlacesExtra: [
      { label: 'Agrupaciones', url: 'https://simus.mincultura.gov.co/Home/HomeAgrupaciones' },
      { label: 'Documentos', url: 'https://simus.mincultura.gov.co/UtilidadHome/Documentos' },
    ],
    publico: true,
  },

  // ── DEDE ───────────────────────────────────────────────────────
  {
    id: 'caracterizacion-mercados',
    nombre: 'Caracterización de mercados y espacios de circulación',
    direccion: 'dede',
    tipo: 'Bases de datos · Directorios y agendas',
    descripcion:
      'Caracterización de mercados nacionales e internacionales y espacios de circulación (ferias y carnavales con componente económico) de interés para los subsectores culturales.',
    categorias: ['internacionalizacion', 'mapa'],
    nota: 'Mapeo en desarrollo con información de convocatorias y presencia de delegaciones en ferias y mercados internacionales apoyados por la DEDE.',
    publico: false,
  },
  {
    id: 'rutas-turismo-biocultural',
    nombre: 'Rutas de Turismo Biocultural',
    direccion: 'dede',
    tipo: 'Bases de datos · Catálogos',
    descripcion:
      'Rutas de turismo biocultural en términos de turismo cultural, con enfoque de circulación entre territorios.',
    categorias: ['circuitos', 'internacionalizacion'],
    nota: 'En valoración / propuesta por la DEDE.',
    publico: false,
  },

  // ── Centro Nacional de las Artes ───────────────────────────────
  {
    id: 'red-teatros',
    nombre: 'Red Nacional de Teatros y Escenarios Públicos y Patrimoniales',
    direccion: 'cna',
    tipo: 'Portal público · Directorio · Mapa',
    descripcion:
      'Información institucional, directorio, memoria, programación, mapa de teatros y estrategias de circulación de la red y sus escenarios asociados (Circuitos Vivos).',
    categorias: ['agentes', 'mapa', 'circuitos'],
    url: 'https://eneldelia.gov.co/red-nacional-de-teatros-escenarios-patrimoniales/',
    enlacesExtra: [
      {
        label: 'Mapa de teatros',
        url: 'https://www.google.com/maps/d/viewer?mid=1Hm66q4trFcJhh2yJXYua7zINwutAU0A',
      },
    ],
    publico: true,
  },
  {
    id: 'caja-herramientas-teatros',
    nombre: 'Caja de Herramientas — Teatros y Escenarios',
    direccion: 'cna',
    tipo: 'Recurso digital público',
    descripcion:
      'Documentos, guías y herramientas para el fortalecimiento, sostenibilidad y operación de teatros y escenarios públicos y patrimoniales.',
    categorias: ['contenidos', 'circuitos'],
    url: 'https://eneldelia.gov.co/caja-de-herramientas/',
    publico: true,
  },

  // ── Museo Nacional de Colombia ─────────────────────────────────
  {
    id: 'fortalecimiento-museos',
    nombre: 'Programa Fortalecimiento de Museos',
    direccion: 'museos',
    tipo: 'Base de datos · Directorio · Agenda',
    descripcion:
      'Directorio de las redes departamentales y temáticas de museos del Ministerio, agentes de museos y su programación.',
    categorias: ['agentes', 'agenda'],
    nota: 'Base de datos institucional (acceso restringido).',
    publico: false,
  },
  {
    id: 'observatorio-editorial',
    nombre: 'Observatorio Editorial Colombiano',
    direccion: 'museos',
    tipo: 'Repositorio · Catálogos',
    descripcion:
      'Sitios web y catálogos de autores; repositorio de lenguas nativas y maternas de Colombia.',
    categorias: ['contenidos'],
    nota: 'Repositorio institucional (acceso restringido).',
    publico: false,
  },

  // ── ICANH ──────────────────────────────────────────────────────
  {
    id: 'parques-arqueologicos',
    nombre: 'Parques Arqueológicos ICANH',
    direccion: 'icanh',
    tipo: 'Página web',
    descripcion:
      'Información institucional de los parques arqueológicos: horarios, fechas de cierre, valor de boletería y recomendaciones para visitantes.',
    categorias: ['circuitos'],
    url: 'https://www.icanh.gov.co/parques-icanh',
    publico: true,
  },
  {
    id: 'centros-regionales-icanh',
    nombre: 'Centros Regionales ICANH',
    direccion: 'icanh',
    tipo: 'Página web',
    descripcion:
      'Sedes que descentralizan la acción del Instituto y trabajan con comunidades, investigadores y aliados locales para el patrimonio cultural.',
    categorias: ['agentes'],
    url: 'https://www.icanh.gov.co/centros-regionales-icanh',
    nota: 'Sitio web en actualización.',
    publico: true,
  },
  {
    id: 'registro-arqueologos',
    nombre: 'Registro Nacional de Arqueólogos',
    direccion: 'icanh',
    tipo: 'Base de datos en web',
    descripcion:
      'Directorio de profesionales en arqueología avalados por el ICANH para intervenir patrimonio arqueológico.',
    categorias: ['agentes'],
    url: 'https://www.icanh.gov.co/transparencia-acceso-informacion-publica/tramites/registro-nacional-arqueologos-rna/consulta',
    publico: true,
  },
  {
    id: 'estimulos-icanh',
    nombre: 'Programa de Estímulos ICANH',
    direccion: 'icanh',
    tipo: 'Sistema de información',
    descripcion:
      'Plataforma de gestión del programa de estímulos en investigación, gestión del patrimonio arqueológico y apropiación social. Divulga proyectos ganadores desde 2022.',
    categorias: ['oportunidades'],
    url: 'https://estimulos.icanh.gov.co/',
    publico: true,
  },
  {
    id: 'catalogo-editorial-icanh',
    nombre: 'Catálogo Editorial ICANH',
    direccion: 'icanh',
    tipo: 'Sistema de información',
    descripcion:
      'Catálogo de productos editoriales del sello del ICANH, con libros de acceso abierto para consulta.',
    categorias: ['contenidos'],
    url: 'https://publicaciones.icanh.gov.co/index.php/picanh/index',
    publico: true,
  },
  {
    id: 'biblioteca-icanh',
    nombre: 'Biblioteca Alicia Dussán de Reigel (ICANH)',
    direccion: 'icanh',
    tipo: 'Sistema de información · Catálogo',
    descripcion:
      'Catálogo en línea de las colecciones de la biblioteca especializada, con su ubicación en sede central y salas de lectura.',
    categorias: ['contenidos'],
    url: 'https://biblioteca.icanh.gov.co/',
    nota: 'Requiere registro con usuario y contraseña.',
    publico: true,
  },
  {
    id: 'vidas-campesinas',
    nombre: 'Vidas Campesinas',
    direccion: 'icanh',
    tipo: 'Sitio multimedia',
    descripcion:
      'Proyecto audiovisual que reconoce procesos, memorias y aprendizajes de experiencias campesinas del Cauca, el Guaviare y el Caquetá. Contiene audios y videos.',
    categorias: ['contenidos'],
    url: 'https://vidascampesinas.icanh.gov.co/',
    publico: true,
  },
  {
    id: 'geovisor-icanh',
    nombre: 'Geovisor ICANH',
    direccion: 'icanh',
    tipo: 'Sistema de información geográfica',
    descripcion:
      'Plataforma con información detallada de hallazgos arqueológicos: capas de áreas protegidas, parques arqueológicos y sitios reportados por investigadores.',
    categorias: ['mapa'],
    url: 'https://geo.icanh.gov.co/',
    publico: true,
  },

  // ── Patrimonio y Memoria ───────────────────────────────────────
  {
    id: 'sipa',
    nombre: 'SIPA — Visor Geográfico Patrimonial',
    direccion: 'patrimonio',
    tipo: 'Base de datos · Visor geográfico',
    descripcion:
      'Visor geográfico patrimonial del Sistema de Información de Patrimonio y Áreas protegidas.',
    categorias: ['mapa'],
    url: 'https://sipapublico.mincultura.gov.co/visor/geografico',
    publico: true,
  },
  {
    id: 'gastroherencia',
    nombre: 'Gastroherencia',
    direccion: 'patrimonio',
    tipo: 'Micrositio',
    descripcion:
      'Valora y salvaguarda la diversidad de conocimientos, prácticas y productos de las cocinas tradicionales de Colombia como factor de identidad y bienestar.',
    categorias: ['contenidos'],
    url: 'https://gastroherencia.mincultura.gov.co/#/',
    publico: true,
  },
  {
    id: 'ibercocinas',
    nombre: 'Ibercocinas',
    direccion: 'patrimonio',
    tipo: 'Micrositio · Cooperación',
    descripcion:
      'Programa de cooperación iberoamericano que impulsa políticas y estrategias para salvaguardar y promover las cocinas de la región hacia un desarrollo sostenible.',
    categorias: ['internacionalizacion', 'contenidos'],
    url: 'https://www.ibercocinas.org/',
    publico: true,
  },
  {
    id: 'lrpci',
    nombre: 'LRPCI — Lista Representativa de PCI',
    direccion: 'patrimonio',
    tipo: 'Micrositio',
    descripcion:
      'Manifestaciones que pertenecen a la Lista Representativa de Patrimonio Cultural Inmaterial, en el ámbito nacional y de la humanidad.',
    categorias: ['contenidos'],
    url: 'https://patrimonio.mincultura.gov.co/legislacion/Paginas/LRPCI.aspx',
    publico: true,
  },

  // ── Infraestructura Cultural ───────────────────────────────────
  {
    id: 'infraestructura-cultural',
    nombre: 'Infraestructuras Culturales (GIC)',
    direccion: 'infraestructura',
    tipo: 'Base de datos',
    descripcion:
      'Viabilización y seguimiento a infraestructuras culturales y a las entidades territoriales encargadas de su administración y mantenimiento.',
    categorias: ['circuitos'],
    nota: 'Matriz de proyectos 2010–2026 de carácter no público.',
    publico: false,
  },

  // ── Fomento Regional ───────────────────────────────────────────
  {
    id: 'gobernanza-paz',
    nombre: 'Escuelas Populares Sociopolíticas — Trenzando Territorios',
    direccion: 'fomento',
    tipo: 'Sistematización de experiencias',
    descripcion:
      'Redes regionales comunitarias que circulan saberes y tradiciones a través de la decimería y el acto político-pedagógico. Circulación por medio de SIFO.',
    categorias: ['agentes', 'circuitos'],
    nota: 'Acceso a libros de sistematización y propuesta metodológica de las Escuelas.',
    publico: false,
  },
]
