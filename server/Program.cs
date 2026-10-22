using Circulaturas.Api.Middleware;
using Circulaturas.Api.Services;

var builder = WebApplication.CreateBuilder(args);

// PORT y CLIENT_URL se leen de la configuración, que ya incluye las variables
// de entorno: así se conservan los mismos nombres que usaba el backend Express
// con dotenv. El puerto por defecto sigue siendo 3000 para no romper el proxy
// /api del cliente (client/proxy.conf.json).
var port = builder.Configuration["PORT"] ?? "3000";
var clientUrl = builder.Configuration["CLIENT_URL"] ?? "http://localhost:5173";

builder.WebHost.UseUrls($"http://localhost:{port}");

const string CorsPolicy = "ClienteCirculaturas";
builder.Services.AddCors(options =>
{
    options.AddPolicy(
        CorsPolicy,
        policy => policy.WithOrigins(clientUrl).AllowAnyHeader().AllowAnyMethod()
    );
});

builder.Services.AddControllers();
builder.Services.AddSingleton<ISistemasService, SistemasService>();
// Singleton a propósito: lleva el estado de la corrida en curso y garantiza
// que solo haya una. Ver ScraperService para las restricciones de seguridad.
builder.Services.AddSingleton<IScraperService, ScraperService>();

var app = builder.Build();

// Equivalente a helmet(): cabeceras de seguridad en toda respuesta.
app.UseSecurityHeaders();

// HSTS solo fuera de desarrollo: la cabecera únicamente tiene sentido sobre
// HTTPS y en local el servidor escucha en HTTP.
if (!app.Environment.IsDevelopment())
{
    app.UseHsts();
}

app.UseCors(CorsPolicy);
app.MapControllers();

app.Logger.LogInformation("Servidor Circulaturas corriendo en http://localhost:{Port}", port);

app.Run();
