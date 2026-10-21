using System.Text.Json;
using Circulaturas.Api.Models;

namespace Circulaturas.Api.Services;

public interface ISistemasService
{
    IReadOnlyList<Sistema> ObtenerTodos();
}

/// <summary>
/// Los sistemas viven en un JSON estático (igual que en el backend Express):
/// se lee una vez al arrancar, no en cada petición.
/// </summary>
public sealed class SistemasService : ISistemasService
{
    private readonly IReadOnlyList<Sistema> _sistemas;

    public SistemasService(IWebHostEnvironment env)
    {
        var ruta = Path.Combine(env.ContentRootPath, "Data", "sistemas.json");
        using var stream = File.OpenRead(ruta);
        _sistemas =
            JsonSerializer.Deserialize<List<Sistema>>(
                stream,
                new JsonSerializerOptions(JsonSerializerDefaults.Web)
            ) ?? [];
    }

    public IReadOnlyList<Sistema> ObtenerTodos() => _sistemas;
}
