# Contexto institucional y lineamientos técnicos

Documento de referencia para desarrolladores que se incorporen al proyecto. Recoge la infraestructura existente del **Ministerio de las Culturas, las Artes y los Saberes** y los lineamientos técnicos obligatorios que toda aplicación debe cumplir.

---

## Sobre el proyecto

Portal de entrada (landing) a los sistemas de información del Ministerio. No es un sistema robusto: es una interfaz de aterrizaje donde el usuario llega, se orienta y navega hacia los diferentes sistemas institucionales mediante enlaces y tarjetas. Se construye de forma incremental; el diseño y los sistemas enlazados se añaden por fases.

---

## Infraestructura tecnológica existente

- **Servidores**: Windows Server 2016+, Red Hat Enterprise Linux 7+
- **Hipervisores**: VMware ESXi 6.5 / 6.7
- **Base de datos**: Microsoft SQL Server 2016+
- **Servidores de aplicación**: IIS, Apache, Nginx, Tomcat
- **Autenticación**: LDAP integrado con Directorio Activo de Microsoft Windows / Azure AD
- **Ofimática**: Office 365 + Microsoft Teams
- **Control de versiones**: GitLab interno (`https://git.mincultura.gov.co`)
- **Gestión de servicios TI**: herramienta Magic

---

## Lineamientos técnicos obligatorios (DI-GSI-010)

- Accesibilidad **grado AA** según NTC 5854.
- **Diseño responsive** (móvil, tablet, escritorio).
- Certificados **SSL/TLS** en todo intercambio.
- Protección contra **XSS** en todos los componentes.
- Contraseñas siempre **encriptadas**.
- Interoperabilidad vía **Web Services SOAP** o **API RESTful**.
- Separación estricta de ambientes: desarrollo / pruebas / producción.
- Toda aplicación debe someterse a **Ethical Hacking** antes de producción.
- Trazabilidad mínima de eventos: fecha/hora, IP de origen, usuario y tipo de mensaje.
- Documentación en español.

---

## Lineamientos de seguridad

- Inicio de sesión único (SSO) vía LDAP.
- Administración de roles, perfiles y niveles de acceso.
- Los servicios en nube deben cumplir la **Ley 1581** (protección de datos personales) y la **Ley 1712** (transparencia y acceso a la información).

---

## Decisiones técnicas alineadas

| Lineamiento | Cómo lo aborda este proyecto |
|-------------|------------------------------|
| Accesibilidad AA | Barra de accesibilidad, semántica HTML y foco navegable por teclado |
| Responsive | Breakpoints de 320 px a 4K en los componentes principales |
| Sin dependencias de UI externas | Sistema de diseño propio en CSS puro |
| API RESTful | Backend Express expone `/api/sistemas` y `/api/health` |
| Compatibilidad de despliegue | Frontend estático servible desde IIS/Nginx; backend Node tras servidor de aplicación |

---

## Hoja de ruta (pendientes institucionales)

- [ ] Autenticación **LDAP / Directorio Activo** (estándar del Ministerio).
- [ ] Persistencia en **SQL Server** (infraestructura ya licenciada).
- [ ] Cableado de URLs reales de cada sistema (hoy varios enlaces son *placeholder*).
- [ ] Despliegue en infraestructura del Ministerio con separación de ambientes.

---

## Documentos de referencia del Ministerio

| Código | Documento |
|--------|-----------|
| P-GSI-003 | Procedimiento Diseño, Desarrollo e Implementación de SI (V6) |
| DI-GSI-010 | Lineamientos para Recepción y Desarrollo de Servicios Tecnológicos |
| M-GSI-003 | Manual de Gestión de Cambios |
| M-GSI-005 | Manual de Políticas de Seguridad de la Información |
