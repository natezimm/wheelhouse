using System.Net.Http.Headers;
using System.Text.Json;
using Anthropic.Credentials;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.AI;
using Microsoft.Extensions.DependencyInjection;
using Wheelhouse.Api.Ai;

namespace Wheelhouse.Api.Tests.AiEval;

/// <summary>
/// A test that runs only against the real model, when <see cref="AiEvalSignIn"/> can sign in
/// (docs/ai-eval.md). Otherwise it is skipped, so pull requests and local runs never call Anthropic or
/// spend anything.
/// </summary>
public sealed class AiEvalFactAttribute : FactAttribute
{
    public AiEvalFactAttribute()
    {
        if (!AiEvalSignIn.CanSignIn)
        {
            Skip = "Set AI_EVAL_ANTHROPIC_KEY, or run it in GitHub Actions with the federation variables, to run the AI evaluation.";
        }
    }
}

/// <summary>
/// How the evaluation signs in to Anthropic: with <c>AI_EVAL_ANTHROPIC_KEY</c> when it is set (a run on
/// your own machine), or else, in GitHub Actions, by workload identity federation with the job's own
/// identity token, so the repository stores no Anthropic secret (ADR 0015). The federation rule, set up in
/// the Claude Console, trusts only this repository's AI evaluation workflow.
/// </summary>
public static class AiEvalSignIn
{
    private static readonly string? Key = Variable("AI_EVAL_ANTHROPIC_KEY");
    private static readonly string? RuleId = Variable("AI_EVAL_FEDERATION_RULE_ID");
    private static readonly string? OrganizationId = Variable("AI_EVAL_ORGANIZATION_ID");
    private static readonly string? ServiceAccountId = Variable("AI_EVAL_SERVICE_ACCOUNT_ID");
    private static readonly string? WorkspaceId = Variable("AI_EVAL_WORKSPACE_ID");

    public static bool CanSignIn => Key is not null || (RuleId is not null && OrganizationId is not null && GitHubActionsIdentityToken.Available);

    /// <summary>The settings the evaluation's API runs with: the features on, signed in one way or the other.</summary>
    public static AiOptions Options() => new()
    {
        Enabled = true,
        AnthropicApiKey = Key,
        Federation = { RuleId = RuleId, OrganizationId = OrganizationId, ServiceAccountId = ServiceAccountId, WorkspaceId = WorkspaceId },
    };

    public static void Configure(IWebHostBuilder builder)
    {
        var options = Options();
        builder.UseSetting("Ai:Enabled", true);
        if (options.HasKey)
        {
            builder.UseSetting("Ai:AnthropicApiKey", options.AnthropicApiKey);
            return;
        }

        builder.UseSetting("Ai:Federation:RuleId", options.Federation.RuleId)
            .UseSetting("Ai:Federation:OrganizationId", options.Federation.OrganizationId)
            .UseSetting("Ai:Federation:ServiceAccountId", options.Federation.ServiceAccountId)
            .UseSetting("Ai:Federation:WorkspaceId", options.Federation.WorkspaceId)
            .ConfigureTestServices(services => services.AddSingleton<IIdentityTokenProvider>(new GitHubActionsIdentityToken()));
    }

    /// <summary>The real model, signed in as <see cref="Configure"/> signs the API in.</summary>
    public static IChatClient Model() => AiSetup.CreateModel(Options(), () => new GitHubActionsIdentityToken());

    private static string? Variable(string name) => Environment.GetEnvironmentVariable(name) is { Length: > 0 } value ? value : null;
}

/// <summary>
/// The GitHub Actions job's identity token, for Anthropic's audience, asked for again at each exchange:
/// GitHub's tokens last about five minutes and each may be exchanged only once. The job needs
/// <c>id-token: write</c>.
/// </summary>
public sealed class GitHubActionsIdentityToken : IIdentityTokenProvider
{
    private static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(10) };

    private static string? Url => Environment.GetEnvironmentVariable("ACTIONS_ID_TOKEN_REQUEST_URL");

    private static string? RequestToken => Environment.GetEnvironmentVariable("ACTIONS_ID_TOKEN_REQUEST_TOKEN");

    public static bool Available => !string.IsNullOrEmpty(Url) && !string.IsNullOrEmpty(RequestToken);

    public async Task<string> GetIdentityTokenAsync(CancellationToken cancellationToken)
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, $"{Url}&audience={Uri.EscapeDataString(GoogleIdentityToken.Audience)}");
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", RequestToken);
        using var response = await Http.SendAsync(request, cancellationToken);
        response.EnsureSuccessStatusCode();
        using var body = JsonDocument.Parse(await response.Content.ReadAsStringAsync(cancellationToken));
        return body.RootElement.GetProperty("value").GetString()!;
    }
}
