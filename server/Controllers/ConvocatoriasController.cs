using Circulaturas.Api.Services;
using Microsoft.AspNetCore.Mvc;

namespace Circulaturas.Api.Controllers;

/// <summary>
/// Disparador a demanda del scraper de convocatorias, para el botón de la
/// Ventana Internacional.
///
/// Importante y por escrito: este endpoint **no es desplegable** tal como
/// está. La API escucha solo en loopback y no tiene autenticación, así que el
/// botón solo funciona en local o en intranet contra este proceso. Habilitarlo
/// en producción exige antes LDAP/SSO y Ethical Hacking (DI-GSI-010). El
/// disparador de producción, hoy, es la tarea semanal de Windows.
///
/// Nada se publica por aquí: el scraper solo deja un Excel de cola que una
/// persona tiene que aprobar, y publicar es otro comando (<c>publicar</c>),
/// que no está expuesto a propósito.
/// </summary>
[ApiController]
[Route("api/internacional")]
public sealed class ConvocatoriasController : ControllerBase
{
    private readonly IScraperService _scraper;

    public ConvocatoriasController(IScraperService scraper) => _scraper = scraper;

    [HttpPost("scrape")]
    public IActionResult Scrape()
    {
        var corrida = _scraper.Iniciar();
        if (corrida is null)
        {
            var actual = _scraper.EnCurso();
            return Conflict(
                new
                {
                    mensaje = "Ya hay una corrida en curso.",
                    id = actual?.Id,
                }
            );
        }

        return Accepted(
            new
            {
                id = corrida.Id,
                estado = corrida.Estado,
                inicio = corrida.Inicio,
            }
        );
    }

    [HttpGet("corridas/{id}")]
    public IActionResult Estado(string id)
    {
        var corrida = _scraper.Obtener(id);
        if (corrida is null)
        {
            return NotFound(new { mensaje = $"No hay una corrida con id {id}." });
        }

        string[] salida;
        lock (corrida.Salida)
        {
            salida = [.. corrida.Salida];
        }

        return Ok(
            new
            {
                id = corrida.Id,
                estado = corrida.Estado,
                inicio = corrida.Inicio,
                fin = corrida.Fin,
                codigoSalida = corrida.CodigoSalida,
                mensaje = corrida.Mensaje,
                carpeta = corrida.Carpeta,
                totales = corrida.Totales,
                // La página solo necesita saber si hay algo que descargar; la
                // ruta en disco no sale de aquí.
                hayExcel = corrida.RutaExcel is not null,
                salida,
            }
        );
    }

    /// <summary>
    /// La última corrida que haya en disco, la haya disparado el botón o la
    /// tarea semanal. Es lo que permite que la página ofrezca la cola del cron
    /// —que es el disparador de producción— y no solo las corridas que inició
    /// este proceso, que se pierden al reiniciar la API.
    /// </summary>
    [HttpGet("ultima")]
    public IActionResult Ultima()
    {
        var corrida = _scraper.UltimaEnDisco();
        if (corrida is null)
        {
            return NotFound(new { mensaje = "Todavía no hay ninguna corrida con Excel de cola." });
        }

        return Ok(
            new
            {
                carpeta = corrida.Carpeta,
                fecha = corrida.Fecha,
                totales = corrida.Totales,
                hayExcel = true,
            }
        );
    }

    /// <summary>
    /// Las cifras por fuente de la última corrida, para la grilla de fuentes
    /// de la página principal.
    ///
    /// Solo van los números. El catálogo —nombre, dominio, enlace, nivel— es
    /// estático, sale de los YAML del scraper y lo lleva el propio cliente:
    /// cambia cuando alguien edita los YAML, no en cada corrida, así que no
    /// tiene por qué viajar en cada petición. Las dos mitades se cruzan por
    /// id, y una fuente puede no aparecer aquí (no es vigilable, está
    /// desactivada, o la corrida no llegó a ella) sin desaparecer de la grilla.
    ///
    /// Como el resto del controlador: sin parámetros del cliente, solo lectura,
    /// y de las rutas en disco no sale ninguna.
    /// </summary>
    [HttpGet("fuentes")]
    public IActionResult Fuentes()
    {
        var corrida = _scraper.FuentesUltimaCorrida();
        if (corrida is null)
        {
            // Dos causas con el mismo 404, y el mensaje no puede afirmar la
            // primera: puede no haber ningún reporte, o haberlo sin la clave
            // `fuentes` —un reporte anterior a que el scraper la escribiera—.
            // Decir «no hay ninguna corrida» cuando `/ultima` está
            // respondiendo 200 con esa misma corrida manda a buscar el fallo
            // al sitio equivocado.
            return NotFound(
                new
                {
                    mensaje = "No hay cifras por fuente: o no se ha corrido el "
                        + "scraper todavía, o la última corrida es anterior a "
                        + "que el reporte las incluyera.",
                }
            );
        }

        return Ok(
            new
            {
                corrida = corrida.Corrida,
                fecha = corrida.Fecha,
                fuentes = corrida.Fuentes,
            }
        );
    }

    [HttpGet("ultima/excel")]
    public IActionResult UltimaExcel()
    {
        var corrida = _scraper.UltimaEnDisco();
        if (corrida is null || !System.IO.File.Exists(corrida.RutaExcel))
        {
            return NotFound(new { mensaje = "Todavía no hay ninguna corrida con Excel de cola." });
        }

        return PhysicalFile(
            corrida.RutaExcel,
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            Path.GetFileName(corrida.RutaExcel)
        );
    }

    /// <summary>
    /// Descarga el Excel de cola de una corrida: lo que una persona abre para
    /// marcar `aprobada` / `rechazada` antes de que se publique nada.
    ///
    /// El cliente manda SOLO el id de la corrida. La ruta en disco sale del
    /// estado que guardó el servidor al leer el reporte, nunca del cliente:
    /// un endpoint de descarga que acepte rutas es un salto de directorio con
    /// otro nombre.
    /// </summary>
    [HttpGet("corridas/{id}/excel")]
    public IActionResult Excel(string id)
    {
        var corrida = _scraper.Obtener(id);
        if (corrida is null)
        {
            return NotFound(new { mensaje = $"No hay una corrida con id {id}." });
        }

        if (corrida.RutaExcel is null)
        {
            return NotFound(
                new
                {
                    mensaje = corrida.Estado is "pendiente" or "corriendo"
                        ? "La corrida todavía no ha terminado."
                        : "Esa corrida no dejó un Excel de cola.",
                }
            );
        }

        if (!System.IO.File.Exists(corrida.RutaExcel))
        {
            return NotFound(
                new { mensaje = "El Excel de esa corrida ya no está en disco." }
            );
        }

        return PhysicalFile(
            corrida.RutaExcel,
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            Path.GetFileName(corrida.RutaExcel)
        );
    }
}
