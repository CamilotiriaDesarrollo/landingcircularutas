using System.Collections.Concurrent;
using System.Diagnostics;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using Circulaturas.Api.Models;

namespace Circulaturas.Api.Services;

public interface IScraperService
{
    /// <summary>
    /// Arranca una corrida si no hay otra en curso. Devuelve null si ya hay
    /// una corriendo: el scraper tiene su propio candado en disco, y aquí se
    /// evita además llegar a pedirlo.
    /// </summary>
    CorridaScraper? Iniciar();

    CorridaScraper? Obtener(string id);
    CorridaScraper? EnCurso();

    /// <summary>
    /// La corrida más reciente que haya en <c>scraper/salidas/</c>, la haya
    /// lanzado quien la haya lanzado. Importa porque el disparador de
    /// producción es la tarea semanal de Windows, no el botón: sin esto la
    /// página solo podría ofrecer las corridas de su propio proceso y las del
    /// cron quedarían invisibles.
    /// </summary>
    CorridaEnDisco? UltimaEnDisco();

    /// <summary>
    /// Las cifras por fuente de la última corrida en disco, para la grilla de
    /// fuentes de la página.
    ///
    /// No se apoya en <see cref="UltimaEnDisco"/> a propósito: aquella exige
    /// que la corrida haya dejado Excel de cola, porque su razón de ser es
    /// ofrecer la descarga. Una corrida sin nada nuevo que revisar no deja
    /// Excel y aun así vigiló sus fuentes, que es justo lo que la grilla
    /// enseña. Devuelve null solo si no hay ningún reporte en disco.
    /// </summary>
    FuentesEnDisco? FuentesUltimaCorrida();
}

/// <summary>Una corrida encontrada en disco, sin estado en memoria.</summary>
public sealed record CorridaEnDisco(
    string Carpeta,
    string RutaExcel,
    DateTimeOffset Fecha,
    Dictionary<string, int>? Totales
);

/// <summary>Lo que vigiló la última corrida, fuente por fuente.</summary>
public sealed record FuentesEnDisco(
    string Corrida,
    DateTimeOffset Fecha,
    IReadOnlyList<FuenteCorrida> Fuentes
);

/// <summary>
/// Las cifras de una fuente en una corrida. El catálogo (nombre, dominio,
/// enlace, nivel) no sale de aquí: es estático y vive en el cliente, que cruza
/// las dos mitades por <paramref name="Id"/>.
/// </summary>
public sealed record FuenteCorrida(
    string Id,
    int Encontrados,
    int Nuevos,
    int Descartados,
    string Error,
    bool SinCambios,
    bool ParaRevisar
);

/// <summary>
/// Dispara el scraper de convocatorias, que es un CLI de Python en
/// <c>scraper/</c> — el mismo que corre la tarea semanal de Windows. Un solo
/// motor, dos disparadores.
///
/// Decisiones de seguridad, deliberadas y no negociables mientras no haya
/// autenticación LDAP (DI-GSI-010 exige además Ethical Hacking antes de
/// producción):
///
/// <list type="bullet">
/// <item>El endpoint NO acepta parámetros del cliente. Ni fuentes, ni rutas,
/// ni límites: los argumentos están fijos en el código. Un endpoint que
/// lanza un proceso del sistema con argumentos del cliente es ejecución
/// remota de comandos con otro nombre.</item>
/// <item>Un solo trabajo concurrente.</item>
/// <item>La API escucha solo en loopback (ver Program.cs), así que esto no
/// está expuesto en red.</item>
/// </list>
/// </summary>
public sealed class ScraperService : IScraperService
{
    private const int MaxLineasSalida = 200;
    private const int MaxCorridasRecordadas = 50;

    /// <summary>
    /// Tope de duración. Una corrida de los 190 dominios a 1 petición/s tarda
    /// menos de una hora; dos horas es margen de sobra. Sin este tope, un
    /// Python colgado dejaba <c>_enCurso</c> ocupado para siempre: el endpoint
    /// respondía 409 indefinidamente y el candado en disco bloqueaba también
    /// la tarea semanal, sin más salida que reiniciar y borrar el lock a mano.
    /// </summary>
    private static readonly TimeSpan Tope = TimeSpan.FromHours(2);

    private readonly ILogger<ScraperService> _log;
    private readonly string _raizScraper;
    private readonly ConcurrentDictionary<string, CorridaScraper> _corridas = new();
    private readonly object _candado = new();

    private CorridaScraper? _enCurso;

    public ScraperService(IWebHostEnvironment env, ILogger<ScraperService> log)
    {
        _log = log;
        // server/ está junto a scraper/ en la raíz del repositorio.
        var raizRepo = Directory.GetParent(env.ContentRootPath)?.FullName ?? env.ContentRootPath;
        _raizScraper = Path.Combine(raizRepo, "scraper");
    }

    public CorridaScraper? EnCurso() => _enCurso;

    public CorridaScraper? Obtener(string id) =>
        _corridas.TryGetValue(id, out var corrida) ? corrida : null;

    public CorridaScraper? Iniciar()
    {
        lock (_candado)
        {
            if (_enCurso is { Estado: "pendiente" or "corriendo" })
            {
                return null;
            }

            var corrida = new CorridaScraper
            {
                Id = DateTimeOffset.Now.ToString("yyyyMMdd-HHmmss"),
                Inicio = DateTimeOffset.Now,
            };
            _corridas[corrida.Id] = corrida;
            _enCurso = corrida;
            OlvidarCorridasViejas();

            // Fuego y olvido: la página consulta el estado por su id.
            _ = Task.Run(() => EjecutarAsync(corrida));
            return corrida;
        }
    }

    private async Task EjecutarAsync(CorridaScraper corrida)
    {
        corrida.Estado = "corriendo";

        var inicio = new ProcessStartInfo
        {
            FileName = "py",
            WorkingDirectory = _raizScraper,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            UseShellExecute = false,
            CreateNoWindow = true,
            StandardOutputEncoding = Encoding.UTF8,
            StandardErrorEncoding = Encoding.UTF8,
        };

        // Argumentos fijos: nada viene del cliente.
        inicio.ArgumentList.Add("-m");
        inicio.ArgumentList.Add("conecta_scraper");
        inicio.ArgumentList.Add("scrape");

        inicio.Environment["PYTHONPATH"] = Path.Combine(_raizScraper, "src");
        inicio.Environment["PYTHONIOENCODING"] = "utf-8";
        inicio.Environment["PYTHONUTF8"] = "1";
        // Sin esto la página no ve NADA hasta que el proceso termina: con la
        // salida redirigida a una tubería, Python pasa a buffer de bloque
        // (~8 KB) y las líneas de progreso de una corrida no lo llenan. El
        // botón consulta cada 3 s, así que el usuario se queda mirando una
        // caja vacía entre 4 y 40 minutos. Medido: 0 líneas tras 45 s.
        inicio.Environment["PYTHONUNBUFFERED"] = "1";

        try
        {
            using var proceso = new Process { StartInfo = inicio };
            proceso.OutputDataReceived += (_, e) => Anotar(corrida, e.Data);
            proceso.ErrorDataReceived += (_, e) => Anotar(corrida, e.Data);

            proceso.Start();
            proceso.BeginOutputReadLine();
            proceso.BeginErrorReadLine();

            using var reloj = new CancellationTokenSource(Tope);
            try
            {
                await proceso.WaitForExitAsync(reloj.Token);
            }
            catch (OperationCanceledException)
            {
                MatarArbol(proceso);
                corrida.Estado = "fallida";
                corrida.Mensaje =
                    $"La corrida pasó de {Tope.TotalHours:0} h y se detuvo. "
                    + "Revisa scraper/datos/logs. El candado de corrida se "
                    + "libera solo en el siguiente intento.";
                _log.LogWarning("Corrida {Id} del scraper detenida por tope", corrida.Id);
                return;
            }

            corrida.CodigoSalida = proceso.ExitCode;
            corrida.Estado = proceso.ExitCode == 0 ? "terminada" : "fallida";

            if (proceso.ExitCode == 0)
            {
                LocalizarSalida(corrida);
            }

            corrida.Mensaje =
                proceso.ExitCode == 0
                    ? corrida.Carpeta is null
                        ? "Corrida terminada, pero no se encontró su reporte en scraper/salidas/."
                        : $"Corrida {corrida.Carpeta} terminada."
                    : $"El scraper terminó con código {proceso.ExitCode}.";
        }
        catch (Exception e)
        {
            corrida.Estado = "fallida";
            corrida.Mensaje = $"No se pudo ejecutar el scraper: {e.Message}";
            _log.LogError(e, "Falló la corrida {Id} del scraper", corrida.Id);
        }
        finally
        {
            corrida.Fin = DateTimeOffset.Now;
            lock (_candado)
            {
                if (ReferenceEquals(_enCurso, corrida))
                {
                    _enCurso = null;
                }
            }
        }
    }

    public CorridaEnDisco? UltimaEnDisco()
    {
        var reporte = BuscarReporte(null);
        if (reporte is null)
        {
            return null;
        }

        var datos = LeerReporte(reporte);
        var excel = ExcelJuntoA(reporte);
        return excel is null
            ? null
            : new CorridaEnDisco(
                datos?.Corrida ?? reporte.Directory!.Name,
                excel,
                new DateTimeOffset(reporte.LastWriteTime),
                datos?.Totales
            );
    }

    public FuentesEnDisco? FuentesUltimaCorrida()
    {
        var reporte = BuscarReporte(null);
        if (reporte is null)
        {
            return null;
        }

        var fuentesCrudas = LeerFuentesDe(reporte);
        if (fuentesCrudas is null)
        {
            return null;
        }

        var datos = LeerReporte(reporte);

        // El reporte guarda los ids a revisar en una lista aparte, no como
        // bandera de cada fuente. La grilla los necesita pegados a su fila,
        // así que el cruce se hace aquí y no se le pasa al cliente una
        // segunda lista que tendría que volver a cruzar.
        var paraRevisar = new HashSet<string>(
            datos?.FuentesParaRevisar ?? [],
            StringComparer.OrdinalIgnoreCase
        );

        var fuentes = fuentesCrudas
            .Where(f => !string.IsNullOrWhiteSpace(f.Id))
            .Select(f => new FuenteCorrida(
                f.Id!,
                f.Encontrados,
                f.Nuevos,
                f.Descartados,
                // El cliente espera siempre una cadena: "" es "sin error".
                f.Error ?? string.Empty,
                f.SinCambios,
                paraRevisar.Contains(f.Id!)
            ))
            .ToList();

        return new FuentesEnDisco(
            datos?.Corrida ?? reporte.Directory!.Name,
            // La fecha del reporte es solo el día ("2026-10-22"), sin hora:
            // para distinguir dos corridas del mismo día sirve la marca de
            // escritura del archivo, que es lo que ya usa UltimaEnDisco.
            new DateTimeOffset(reporte.LastWriteTime),
            fuentes
        );
    }

    /// <summary>
    /// El `reporte.json` más reciente de `scraper/salidas/`. Con
    /// <paramref name="desde"/>, solo si se escribió después de ese instante.
    /// </summary>
    private FileInfo? BuscarReporte(DateTimeOffset? desde)
    {
        var salidas = new DirectoryInfo(Path.Combine(_raizScraper, "salidas"));
        if (!salidas.Exists)
        {
            return null;
        }

        var candidatos = salidas.EnumerateFiles("reporte.json", SearchOption.AllDirectories);
        if (desde is not null)
        {
            // Un margen de 5 s antes del inicio cubre el desfase de reloj
            // entre el proceso y el sistema de archivos.
            var limite = desde.Value.LocalDateTime.AddSeconds(-5);
            candidatos = candidatos.Where(f => f.LastWriteTime >= limite);
        }
        return candidatos.MaxBy(f => f.LastWriteTime);
    }

    private ReporteCorrida? LeerReporte(FileInfo reporte)
    {
        try
        {
            using var flujo = reporte.OpenRead();
            return JsonSerializer.Deserialize<ReporteCorrida>(
                flujo,
                new JsonSerializerOptions(JsonSerializerDefaults.Web)
            );
        }
        catch (Exception e)
        {
            _log.LogWarning(e, "No se pudo leer {Ruta}", reporte.FullName);
            return null;
        }
    }

    /// <summary>
    /// El Excel de cola que está junto al reporte. Se resuelve así, y no por
    /// la ruta absoluta que trae el JSON, porque si el repositorio se movió de
    /// sitio entre corridas esa ruta apuntaría al lugar anterior.
    /// </summary>
    private static string? ExcelJuntoA(FileInfo reporte) =>
        reporte
            .Directory?.EnumerateFiles("Convocatorias_nuevas_*.xlsx")
            .MaxBy(f => f.LastWriteTime)
            ?.FullName;

    /// <summary>
    /// Busca la carpeta que acaba de dejar el scraper y lee su `reporte.json`.
    ///
    /// No se deduce del id de la corrida: ese es el sello de cuando la API
    /// recibió la petición, y el scraper se pone el suyo propio al arrancar,
    /// así que nunca coinciden. Tampoco se parsea el stdout, que cambiaría con
    /// cualquier retoque del CLI. Se toma la carpeta más reciente cuyo reporte
    /// se escribió después de arrancar esta corrida.
    /// </summary>
    private void LocalizarSalida(CorridaScraper corrida)
    {
        var reporte = BuscarReporte(corrida.Inicio);
        if (reporte is null)
        {
            _log.LogWarning("Corrida {Id}: no se encontró reporte.json nuevo", corrida.Id);
            return;
        }

        var datos = LeerReporte(reporte);
        corrida.Carpeta = datos?.Corrida ?? reporte.Directory?.Name;
        corrida.Totales = datos?.Totales;
        corrida.RutaExcel = ExcelJuntoA(reporte);
    }

    /// <summary>
    /// Los campos del `reporte.json` que la API necesita.
    ///
    /// Las opciones de lectura son las de la web (camelCase e insensible a
    /// mayúsculas), y el reporte lo escribe Python en snake_case: `Corrida` y
    /// `Totales` coinciden por casualidad porque son de una sola palabra, pero
    /// todo nombre compuesto necesita su [JsonPropertyName]. Sin él, `SinCambios`
    /// se busca como `sinCambios`, no aparece, y la propiedad queda en su valor
    /// por defecto sin que nada falle: un error mudo.
    /// </summary>
    private sealed record ReporteCorrida(
        string? Corrida,
        Dictionary<string, int>? Totales,
        [property: JsonPropertyName("fuentes_para_revisar")] List<string>? FuentesParaRevisar
    );

    /// <summary>
    /// El array `fuentes` del reporte, leído aparte del resto.
    ///
    /// Aparte y no como un campo más de <see cref="ReporteCorrida"/>: es un
    /// array de 138 entradas que escribe un proceso externo, y si una sola
    /// trae un valor mal formado, la deserialización del objeto ENTERO lanza.
    /// Metido en el mismo record, eso dejaba <c>/ultima</c> respondiendo
    /// <c>totales: null</c> —un endpoint que funcionaba desde antes— por un
    /// dato que solo necesita la grilla de fuentes. Lo accesorio no puede
    /// tumbar lo que ya servía.
    /// </summary>
    private sealed record FuenteReporte(
        string? Id,
        int Encontrados,
        int Nuevos,
        int Descartados,
        string? Error,
        [property: JsonPropertyName("sin_cambios")] bool SinCambios
    );

    /// <summary>
    /// Lee solo el array `fuentes`. Una entrada ilegible se salta; las demás
    /// llegan. Devuelve null si el reporte no trae la clave, que es distinto
    /// de traerla vacía: lo primero es un reporte viejo, lo segundo una
    /// corrida sin fuentes.
    /// </summary>
    private List<FuenteReporte>? LeerFuentesDe(FileInfo reporte)
    {
        try
        {
            using var flujo = reporte.OpenRead();
            using var doc = JsonDocument.Parse(flujo);
            if (!doc.RootElement.TryGetProperty("fuentes", out var array)
                || array.ValueKind != JsonValueKind.Array)
            {
                return null;
            }

            var opciones = new JsonSerializerOptions(JsonSerializerDefaults.Web);
            var fuentes = new List<FuenteReporte>();
            var ilegibles = 0;
            foreach (var item in array.EnumerateArray())
            {
                try
                {
                    var f = item.Deserialize<FuenteReporte>(opciones);
                    if (f is not null)
                    {
                        fuentes.Add(f);
                    }
                }
                catch (JsonException)
                {
                    ilegibles++;
                }
            }

            if (ilegibles > 0)
            {
                _log.LogWarning(
                    "{Ruta}: {Ilegibles} fuentes ilegibles, se omiten",
                    reporte.FullName,
                    ilegibles
                );
            }
            return fuentes;
        }
        catch (Exception e)
        {
            _log.LogWarning(e, "No se pudo leer las fuentes de {Ruta}", reporte.FullName);
            return null;
        }
    }

    private void MatarArbol(Process proceso)
    {
        try
        {
            if (!proceso.HasExited)
            {
                // `entireProcessTree`: el CLI puede haber levantado Chromium.
                proceso.Kill(entireProcessTree: true);
            }
        }
        catch (Exception e)
        {
            _log.LogWarning(e, "No se pudo detener el proceso del scraper");
        }
    }

    private void OlvidarCorridasViejas()
    {
        if (_corridas.Count <= MaxCorridasRecordadas)
        {
            return;
        }

        foreach (
            var vieja in _corridas
                .Values.OrderBy(c => c.Inicio)
                .Take(_corridas.Count - MaxCorridasRecordadas)
        )
        {
            _corridas.TryRemove(vieja.Id, out _);
        }
    }

    private static void Anotar(CorridaScraper corrida, string? linea)
    {
        if (string.IsNullOrWhiteSpace(linea))
        {
            return;
        }

        lock (corrida.Salida)
        {
            corrida.Salida.Add(linea);
            if (corrida.Salida.Count > MaxLineasSalida)
            {
                corrida.Salida.RemoveAt(0);
            }
        }
    }
}
