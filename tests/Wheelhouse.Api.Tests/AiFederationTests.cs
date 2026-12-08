using System.Net;
using Anthropic.Credentials;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.AI;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;
using Wheelhouse.Api.Ai;

namespace Wheelhouse.Api.Tests;

/// <summary>
/// Signing in to Anthropic with no stored key (ADR 0015): the features turn on with a federation rule
/// instead of a key, the model then asks the identity token provider rather than sending a key, the
/// VM's Google token is asked for as Anthropic and the rule expect, and a refused exchange stops calls
/// like a refused key.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class AiFederationTests(ApiFactory factory)
{
    private static readonly ChatMessage[] Question = [new(ChatRole.User, "When is the dentist?")];

    [Fact]
    public async Task A_federation_rule_turns_the_features_on_without_a_key()
    {
        var tokens = new Tokens();
        await using var host = factory.Demo.WithWebHostBuilder(builder => builder
            .UseSetting("Ai:Enabled", true)
            .UseSetting("Ai:Federation:RuleId", "fdrl_test")
            .UseSetting("Ai:Federation:OrganizationId", "00000000-0000-0000-0000-000000000000")
            .ConfigureTestServices(services => services.AddSingleton<IIdentityTokenProvider>(tokens)));

        var options = host.Services.GetRequiredService<IOptions<AiOptions>>().Value;
        Assert.True(options.IsAvailable);
        Assert.False(options.HasKey);

        // The model signs in through the provider: its token is asked for before anything is sent.
        var model = host.Services.GetRequiredKeyedService<IChatClient>(AiSetup.ModelKey);
        Assert.Equal("claude-haiku-5-5", model.GetService<ChatClientMetadata>()?.DefaultModelId);
        await Assert.ThrowsAnyAsync<Exception>(() => model.GetResponseAsync(Question));
        Assert.True(tokens.Asked > 0);
    }

    [Fact]
    public async Task A_rule_without_its_organization_leaves_the_features_off()
    {
        await using var host = factory.Demo.WithWebHostBuilder(builder => builder
            .UseSetting("Ai:Enabled", true)
            .UseSetting("Ai:Federation:RuleId", "fdrl_test"));

        Assert.False(host.Services.GetRequiredService<IOptions<AiOptions>>().Value.IsAvailable);
    }

    [Fact]
    public void A_key_wins_over_a_federation_rule()
    {
        var made = 0;
        var options = new AiOptions
        {
            Enabled = true,
            AnthropicApiKey = "test-key",
            Federation = { RuleId = "fdrl_test", OrganizationId = "00000000-0000-0000-0000-000000000000" },
        };

        AiSetup.CreateModel(options, () =>
        {
            made++;
            return new Tokens();
        });

        // The provider is never even asked for.
        Assert.Equal(0, made);
    }

    [Fact]
    public async Task The_vm_token_is_asked_for_as_anthropic_with_the_accounts_email()
    {
        var metadata = new MetadataServer();
        var token = new GoogleIdentityToken(new HttpClient(metadata));

        Assert.Equal("eyJhbGciOi.test.token", await token.GetIdentityTokenAsync(CancellationToken.None));

        var request = Assert.Single(metadata.Requests);
        Assert.Equal("169.254.169.254", request.RequestUri!.Host);
        Assert.Equal("/computeMetadata/v1/instance/service-accounts/default/identity", request.RequestUri.AbsolutePath);
        Assert.Contains("audience=https%3A%2F%2Fapi.anthropic.com", request.RequestUri.Query);
        Assert.Contains("format=full", request.RequestUri.Query);
        Assert.Equal("Google", Assert.Single(request.Headers.GetValues("Metadata-Flavor")));
    }

    [Fact]
    public async Task The_registered_provider_takes_a_client_from_the_factory_for_each_token()
    {
        var metadata = new MetadataServer();
        var services = new ServiceCollection().AddLogging().AddAi();
        services.AddHttpClient(GoogleIdentityToken.ClientName).ConfigurePrimaryHttpMessageHandler(() => metadata);
        using var provider = services.BuildServiceProvider();
        var tokens = provider.GetRequiredService<IIdentityTokenProvider>();

        Assert.IsType<GoogleIdentityToken>(tokens);
        Assert.Equal("eyJhbGciOi.test.token", await tokens.GetIdentityTokenAsync(CancellationToken.None));
        Assert.Equal("eyJhbGciOi.test.token", await tokens.GetIdentityTokenAsync(CancellationToken.None));
        Assert.Equal(2, metadata.Requests.Count);
    }

    [Fact]
    public async Task A_vm_without_a_metadata_server_fails_the_call_not_the_api()
    {
        var token = new GoogleIdentityToken(new HttpClient(new MetadataServer(HttpStatusCode.NotFound)));

        await Assert.ThrowsAsync<HttpRequestException>(() => token.GetIdentityTokenAsync(CancellationToken.None));
    }

    [Theory]
    [InlineData(401, true)]
    [InlineData(403, true)]
    [InlineData(500, false)]
    public async Task A_refused_exchange_stops_calls_like_a_refused_key(int status, bool refused)
    {
        var exchange = new WorkloadIdentityException("exchange", (HttpStatusCode)status, "{}");
        var model = new FakeChatClient { Fault = exchange };
        await using var host = factory.WithAi(model);
        var chat = host.Services.GetRequiredService<IChatClient>();

        var failure = await Assert.ThrowsAsync<AiUnavailableException>(() => chat.GetResponseAsync(Question));

        Assert.Equal(refused ? AiUnavailableReason.Refused : AiUnavailableReason.Failed, failure.Reason);
        Assert.Equal(refused, BudgetedChatClient.IsRefusal(new InvalidOperationException("wrapped", exchange)));
    }

    private sealed class Tokens : IIdentityTokenProvider
    {
        public int Asked { get; private set; }

        public Task<string> GetIdentityTokenAsync(CancellationToken cancellationToken)
        {
            Asked++;
            // Not a JWT, so the exchange fails here and nothing reaches Anthropic.
            throw new InvalidOperationException("No identity token in the tests.");
        }
    }

    private sealed class MetadataServer(HttpStatusCode status = HttpStatusCode.OK) : HttpMessageHandler
    {
        public List<HttpRequestMessage> Requests { get; } = [];

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Requests.Add(request);
            return Task.FromResult(new HttpResponseMessage(status) { Content = new StringContent("eyJhbGciOi.test.token\n") });
        }
    }
}
