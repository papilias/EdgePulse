using System.Net;
using System.Net.Sockets;

namespace MatchPulse.Api.Services;

/// <summary>
/// Strict SSRF guard: HTTPS-only, explicit host allowlist, and blocks private/loopback/link-local IPs.
/// </summary>
public sealed class SafeHttpGuard
{
    public static readonly HashSet<string> AllowedHosts = new(StringComparer.OrdinalIgnoreCase)
    {
        "site.api.espn.com",
        "api-live.euroleague.net",
        "live.euroleague.net",
        "www.thesportsdb.com",
        "api.openligadb.de",
        "v3.football.api-sports.io",
        "api.football-data.org",
        "api.the-odds-api.com",
        "generativelanguage.googleapis.com"
    };

    public async Task<(bool Ok, Uri? Uri, string? Error)> ValidateAsync(string? rawUrl, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(rawUrl) || rawUrl.Length > 1024)
            return (false, null, "Invalid URL length.");

        if (!Uri.TryCreate(rawUrl, UriKind.Absolute, out var uri))
            return (false, null, "Malformed URL.");

        if (!string.Equals(uri.Scheme, Uri.UriSchemeHttps, StringComparison.OrdinalIgnoreCase))
            return (false, null, "Only HTTPS URLs are allowed.");

        if (!uri.IsDefaultPort && uri.Port != 443)
            return (false, null, "Only default HTTPS port (443) is allowed.");

        if (!string.IsNullOrEmpty(uri.UserInfo))
            return (false, null, "URL credentials are forbidden.");

        if (!AllowedHosts.Contains(uri.Host))
            return (false, null, "Upstream host is not in allowlist.");

        try
        {
            var addresses = await Dns.GetHostAddressesAsync(uri.Host, ct);
            if (addresses.Length == 0)
                return (false, null, "Upstream host could not be resolved.");

            foreach (var ip in addresses)
            {
                if (IsPrivateOrReserved(ip))
                    return (false, null, "Upstream resolved to a restricted IP range.");
            }
        }
        catch (SocketException)
        {
            return (false, null, "DNS resolution failed.");
        }

        return (true, uri, null);
    }

    private static bool IsPrivateOrReserved(IPAddress ip)
    {
        if (IPAddress.IsLoopback(ip) || IPAddress.Any.Equals(ip) || IPAddress.IPv6Any.Equals(ip))
            return true;

        if (ip.IsIPv4MappedToIPv6)
            ip = ip.MapToIPv4();

        var bytes = ip.GetAddressBytes();
        if (ip.AddressFamily == AddressFamily.InterNetwork && bytes.Length == 4)
        {
            // 0.0.0.0/8, 10.0.0.0/8, 100.64.0.0/10, 127.0.0.0/8, 169.254.0.0/16, 172.16.0.0/12, 192.168.0.0/16, 224.0.0.0/4+
            return bytes[0] == 0
                || bytes[0] == 10
                || (bytes[0] == 100 && bytes[1] >= 64 && bytes[1] <= 127)
                || bytes[0] == 127
                || (bytes[0] == 169 && bytes[1] == 254)
                || (bytes[0] == 172 && bytes[1] >= 16 && bytes[1] <= 31)
                || (bytes[0] == 192 && bytes[1] == 168)
                || bytes[0] >= 224;
        }

        if (ip.AddressFamily == AddressFamily.InterNetworkV6)
        {
            if (ip.IsIPv6LinkLocal || ip.IsIPv6Multicast || ip.IsIPv6SiteLocal)
                return true;
            // fc00::/7 Unique Local Addresses
            if ((bytes[0] & 0xFE) == 0xFC)
                return true;
        }

        return false;
    }
}
