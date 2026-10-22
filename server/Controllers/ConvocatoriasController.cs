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
                salida,
            }
        );
    }
}
