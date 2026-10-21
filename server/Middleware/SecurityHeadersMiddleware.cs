namespace Circulaturas.Api.Middleware;

/// <summary>
/// Equivalente a <c>helmet()</c> del backend Express anterior. HSTS no se emite
/// aquí: de eso se encarga <c>app.UseHsts()</c>, que solo la manda sobre HTTPS.
/// </summary>
public static class SecurityHeadersMiddlewareExtensions
{
    public static IApplicationBuilder UseSecurityHeaders(this IApplicationBuilder app) =>
        app.Use(
            async (context, next) =>
            {
                var headers = context.Response.Headers;
                headers["X-Content-Type-Options"] = "nosniff";
                headers["X-Frame-Options"] = "SAMEORIGIN";
                headers["Referrer-Policy"] = "no-referrer";
                headers["Cross-Origin-Opener-Policy"] = "same-origin";
                headers["Cross-Origin-Resource-Policy"] = "same-origin";
                headers["Origin-Agent-Cluster"] = "?1";
                headers["X-Permitted-Cross-Domain-Policies"] = "none";
                headers["X-DNS-Prefetch-Control"] = "off";
                // La API solo devuelve JSON: no carga recursos propios, así que
                // una política restrictiva no rompe nada.
                headers["Content-Security-Policy"] =
                    "default-src 'self'; frame-ancestors 'self'; object-src 'none'";

                await next();
            }
        );
}
