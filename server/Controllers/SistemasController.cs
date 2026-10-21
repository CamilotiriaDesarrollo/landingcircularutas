using Circulaturas.Api.Models;
using Circulaturas.Api.Services;
using Microsoft.AspNetCore.Mvc;

namespace Circulaturas.Api.Controllers;

[ApiController]
[Route("api/sistemas")]
public sealed class SistemasController : ControllerBase
{
    private readonly ISistemasService _sistemas;

    public SistemasController(ISistemasService sistemas) => _sistemas = sistemas;

    [HttpGet]
    public ActionResult<IReadOnlyList<Sistema>> Get() => Ok(_sistemas.ObtenerTodos());
}
