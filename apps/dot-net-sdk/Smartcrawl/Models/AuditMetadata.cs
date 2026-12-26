using System.Text.Json.Serialization;

namespace Smartcrawl.Models;

public sealed class AuditMetadata
{
    [JsonPropertyName("username")]
    public required string Username { get; set; }
}
