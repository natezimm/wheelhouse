using Anthropic;
using Anthropic.Core;
using Anthropic.Credentials;
using Microsoft.Extensions.AI;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Options;

namespace Wheelhouse.Api.Ai;

public static class AiSetup
{
    /// <summary>The key of the model itself in DI; the tests put a fake there.</summary>
    public const string ModelKey = "ai-model";

    /// <summary>Calls the tool loop may make for one question before it gives up.</summary>
    public const int MaxToolRounds = 4;

    /// <summary>
    /// Registers the AI features' services. <see cref="IChatClient"/> is the pipeline the endpoints use:
    /// the tool loop, then <see cref="BudgetedChatClient"/>, then the model. The model is made on first
    /// use, from settings read then (AGENTS.md, "Configuration is read late"), and only when the
    /// features are on, so an instance without a key never makes an Anthropic client at all.
    /// </summary>
    public static IServiceCollection AddAi(this IServiceCollection services)
    {
        services.AddOptions<AiOptions>().BindConfiguration(AiOptions.Section);
        services.AddSingleton<AiBreaker>();
        services.AddSingleton<AiHealth>();
        services.AddSingleton<AiLimits>();
        services.AddScoped<AiBudget>();
        services.AddScoped<DescribeEvent>();
        services.AddScoped<AskCalendar>();
        // Used only when the instance signs in by federation; the tests put their own in its place.
        // The SDK keeps the provider for the life of the model, so it takes a client from the factory for
        // each token rather than holding one typed client (and its handler) forever.
        services.AddHttpClient(GoogleIdentityToken.ClientName, http => http.Timeout = GoogleIdentityToken.Timeout);
        services.TryAddSingleton<IIdentityTokenProvider>(provider =>
        {
            var clients = provider.GetRequiredService<IHttpClientFactory>();
            return new GoogleIdentityToken(() => clients.CreateClient(GoogleIdentityToken.ClientName));
        });

        services.AddKeyedSingleton<IChatClient>(ModelKey, (provider, _) =>
        {
            var options = provider.GetRequiredService<IOptions<AiOptions>>().Value;
            if (!options.IsAvailable)
            {
                return new NoModel();
            }

            return CreateModel(options, () => provider.GetRequiredService<IIdentityTokenProvider>());
        });

        services.AddSingleton(provider => new ChatClientBuilder(provider.GetRequiredKeyedService<IChatClient>(ModelKey))
            // No logger, so no log level can ever put the tools' arguments or results, which hold event titles, in the log.
            .UseFunctionInvocation(Microsoft.Extensions.Logging.Abstractions.NullLoggerFactory.Instance, loop =>
            {
                loop.MaximumIterationsPerRequest = MaxToolRounds;
                // A tool's exception text never reaches the model, or the screens.
                loop.IncludeDetailedErrors = false;
            })
            .Use((inner, services) => new BudgetedChatClient(
                inner,
                services.GetRequiredService<IServiceScopeFactory>(),
                services.GetRequiredService<AiBreaker>(),
                services.GetRequiredService<AiHealth>(),
                services.GetRequiredService<ILogger<BudgetedChatClient>>()))
            .Build(provider));

        return services;
    }

    /// <summary>
    /// The model: with the instance's key when it has one, otherwise by workload identity federation, the
    /// SDK swapping <paramref name="identityTokens"/>' token for a short-lived access token and doing so
    /// again before that one expires. The SDK's own HttpClient: one retry for a dropped connection, a 429
    /// or a 5xx, and a short timeout, since a parent is waiting on a screen.
    /// </summary>
    public static IChatClient CreateModel(AiOptions options, Func<IIdentityTokenProvider> identityTokens)
    {
        var client = options.HasKey
            ? new AnthropicClient { ApiKey = options.AnthropicApiKey, MaxRetries = 1, Timeout = options.Timeout }
            // Credentials given in code come before anything in the environment, so a stray key cannot win.
            : new AnthropicClient(new ClientOptions
            {
                Credentials = new WorkloadIdentityCredentials(new WorkloadIdentityOptions
                {
                    FederationRuleId = options.Federation.RuleId!,
                    OrganizationId = options.Federation.OrganizationId!,
                    ServiceAccountId = Blank(options.Federation.ServiceAccountId),
                    WorkspaceId = Blank(options.Federation.WorkspaceId),
                    IdentityTokenProvider = identityTokens(),
                }),
                MaxRetries = 1,
                Timeout = options.Timeout,
            });
        return client.AsIChatClient(options.Model);
    }

    private static string? Blank(string? value) => string.IsNullOrWhiteSpace(value) ? null : value;

    /// <summary>The model on an instance with the features off: never asked, since the endpoints answer 404 first.</summary>
    private sealed class NoModel : IChatClient
    {
        public Task<ChatResponse> GetResponseAsync(IEnumerable<ChatMessage> messages, ChatOptions? options = null, CancellationToken cancellationToken = default) =>
            throw new AiUnavailableException(AiUnavailableReason.Failed, BudgetedChatClient.RetryFailedAfter);

        public IAsyncEnumerable<ChatResponseUpdate> GetStreamingResponseAsync(IEnumerable<ChatMessage> messages, ChatOptions? options = null, CancellationToken cancellationToken = default) =>
            throw new AiUnavailableException(AiUnavailableReason.Failed, BudgetedChatClient.RetryFailedAfter);

        public object? GetService(Type serviceType, object? serviceKey = null) => null;

        public void Dispose()
        {
        }
    }
}
