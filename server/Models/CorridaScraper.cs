namespace Circulaturas.Api.Models;

/// <summary>
/// Estado de una corrida del scraper disparada desde la Ventana Internacional.
/// Vive en memoria: el registro durable de cada corrida son el reporte y el
/// Excel que deja el propio scraper en <c>scraper/salidas/</c>.
/// </summary>
public sealed class CorridaScraper
{
    public required string Id { get; init; }
    public required DateTimeOffset Inicio { get; init; }
    public DateTimeOffset? Fin { get; set; }

    /// <summary>pendiente · corriendo · terminada · fallida</summary>
    public string Estado { get; set; } = "pendiente";

    public int? CodigoSalida { get; set; }
    public string Mensaje { get; set; } = string.Empty;

    /// <summary>Últimas líneas de salida, para que la página muestre progreso.</summary>
    public List<string> Salida { get; } = [];
}
