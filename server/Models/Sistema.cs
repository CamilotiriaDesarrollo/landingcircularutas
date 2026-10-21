namespace Circulaturas.Api.Models;

/// <summary>
/// Sistema de información del Ministerio. Las propiedades se serializan en
/// camelCase (convención web de System.Text.Json), igual que las devolvía el
/// endpoint Express.
/// </summary>
public sealed record Sistema(
    string Id,
    string Nombre,
    string Descripcion,
    string Url,
    string Categoria,
    bool Activo
);
