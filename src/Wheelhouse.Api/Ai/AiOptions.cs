namespace Wheelhouse.Api.Ai;

/// <summary>
/// The AI features' settings, under <c>Ai</c> (<c>Ai__Enabled</c> and <c>Ai__AnthropicApiKey</c> or
/// <c>Ai__Federation__*</c> in a deployed instance, from <c>WHEELHOUSE_AI_ENABLED</c> and
/// <c>WHEELHOUSE_ANTHROPIC_API_KEY</c> or <c>WHEELHOUSE_ANTHROPIC_FEDERATION_*</c>). They are off unless
/// the switch is on and the instance can sign in to Anthropic, so a family instance that never asks for
/// them never sends anything to Anthropic. See ADR 0014 and ADR 0015.
/// </summary>
public sealed class AiOptions
{
    public const string Section = "Ai";

    /// <summary>The kill switch. False (the default) makes the AI endpoints answer 404.</summary>
    public bool Enabled { get; set; }

    /// <summary>
    /// The instance's own Anthropic key, on an account with prepaid credit and auto-reload off. When it is
    /// set it wins over <see cref="Federation"/>, as the SDK's own order has it.
    /// </summary>
    public string? AnthropicApiKey { get; set; }

    /// <summary>Signing in to Anthropic with no stored key, as the VM's Google service account (ADR 0015).</summary>
    public AiFederationOptions Federation { get; set; } = new();

    /// <summary>The model every request asks for.</summary>
    public string Model { get; set; } = "claude-haiku-5-5";

    /// <summary>
    /// Budget units a UTC day may spend: input tokens plus <see cref="OutputWeight"/> times output
    /// tokens, Haiku's price ratio. Two million is about 20 cents a day at most.
    /// </summary>
    public long DailyUnits { get; set; } = 2_000_000;

    /// <summary>How long one call to the model may take, its single retry not included.</summary>
    public TimeSpan Timeout { get; set; } = TimeSpan.FromSeconds(20);

    /// <summary>Output tokens cost five times input tokens on Haiku.</summary>
    public const int OutputWeight = 5;

    /// <summary>What a call is charged when the answer carries no usage, so a gap never makes calls free.</summary>
    public const long UnknownUsageUnits = 10_000;

    /// <summary>Whether this instance offers the AI features at all.</summary>
    public bool IsAvailable => Enabled && (HasKey || Federation.IsComplete);

    public bool HasKey => !string.IsNullOrWhiteSpace(AnthropicApiKey);
}

/// <summary>
/// Workload identity federation: the API swaps a short-lived identity token, the VM's Google service
/// account's by default (<see cref="GoogleIdentityToken"/>), for an Anthropic access token under a
/// federation rule set up in the Claude Console, so there is no Anthropic secret to leak (ADR 0015).
/// </summary>
public sealed class AiFederationOptions
{
    /// <summary>The federation rule's id, <c>fdrl_…</c>.</summary>
    public string? RuleId { get; set; }

    /// <summary>The Anthropic organization's id, a UUID.</summary>
    public string? OrganizationId { get; set; }

    /// <summary>The service account the rule signs in as, <c>svac_…</c>; optional, since the rule names it.</summary>
    public string? ServiceAccountId { get; set; }

    /// <summary>The workspace, <c>wrkspc_…</c>; needed only when the rule covers more than one.</summary>
    public string? WorkspaceId { get; set; }

    public bool IsComplete => !string.IsNullOrWhiteSpace(RuleId) && !string.IsNullOrWhiteSpace(OrganizationId);
}
