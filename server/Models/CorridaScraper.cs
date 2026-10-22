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

    /// <summary>
    /// Nombre de la carpeta de salida del scraper (p. ej. <c>2026-10-22_0715</c>).
    /// NO coincide con <see cref="Id"/>: ese es el sello de cuando la API recibió
    /// la petición, y este el que se pone el propio scraper. Se resuelve leyendo
    /// el <c>reporte.json</c> de la corrida al terminar.
    /// </summary>
    public string? Carpeta { get; set; }

    /// <summary>
    /// Ruta en disco del Excel de cola. La guarda el servidor al leer el
    /// reporte; el cliente nunca manda rutas, solo el id de la corrida.
    /// </summary>
    public string? RutaExcel { get; set; }

    /// <summary>Totales del reporte, para enseñarlos junto al enlace de descarga.</summary>
    public Dictionary<string, int>? Totales { get; set; }
}
