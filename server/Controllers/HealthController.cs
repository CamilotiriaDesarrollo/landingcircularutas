using Microsoft.AspNetCore.Mvc;

namespace Circulaturas.Api.Controllers;

[ApiController]
[Route("api/health")]
public sealed class HealthController : ControllerBase
{
    [HttpGet]
    public IActionResult Get() =>
        Ok(
            new
            {
                status = "ok",
                // Mismo formato ISO-8601 con milisegundos que producía
                // `new Date().toISOString()` en el backend Express.
                timestamp = DateTime.UtcNow.ToString("yyyy-MM-ddTHH:mm:ss.fffZ"),
            }
        );
}
