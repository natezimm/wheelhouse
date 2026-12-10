# Build from the repository root: docker build -f src/Wheelhouse.Api/Dockerfile .
FROM mcr.microsoft.com/dotnet/sdk:11.0 AS build
WORKDIR /src
COPY src/Wheelhouse.Api/Wheelhouse.Api.csproj src/Wheelhouse.Api/
# ReadyToRun compiles ahead of time, so a new container answers its first requests sooner: locally
# it cut startup from 2.3 to 1.7 seconds and a first demo visit's requests from 1.1 to 0.8 seconds.
RUN dotnet restore src/Wheelhouse.Api/Wheelhouse.Api.csproj -r linux-x64 -p:PublishReadyToRun=true
COPY src/Wheelhouse.Api/ src/Wheelhouse.Api/
RUN dotnet publish src/Wheelhouse.Api/Wheelhouse.Api.csproj -c Release -r linux-x64 --self-contained false -p:PublishReadyToRun=true -o /app --no-restore \
 && mkdir /keys

# Cut the same Ubuntu slices as Microsoft's chiseled-extra image from the updated archive.
# The upstream ASP.NET image supplies the runtime and its app account.
FROM ubuntu:26.04 AS os
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl file
ARG TARGETARCH
RUN case "$TARGETARCH" in \
      amd64) checksum=f8ba3f3d04165b50d91aae7eb3bcaca2a714f1877d2af005989617937cf2e375ab30d4a50b1308263e61a61ecb79de5c ;; \
      arm64) checksum=90d2f15242594a20d634a66ed7a2bee7586cfd83498f42b284ca2dcb6ccd29772230172604881e168b5fc12ffd8dda91 ;; \
      *) exit 1 ;; \
    esac \
 && curl -fsSL "https://github.com/canonical/chisel/releases/download/v1.5.0/chisel_v1.5.0_linux_${TARGETARCH}.tar.gz" -o /tmp/chisel.tgz \
 && echo "$checksum  /tmp/chisel.tgz" | sha384sum -c - \
 && tar -xzf /tmp/chisel.tgz -C /usr/local/bin chisel
ADD --checksum=sha256:6186db1e6a9cfb157e3a256a1eff26ba144096b02d4249eba9ac5d6681a646b9 https://raw.githubusercontent.com/canonical/rocks-toolbox/v1.2.1/chisel-wrapper /tmp/chisel-wrapper
ARG OS_REFRESH
RUN echo "Ubuntu fixes as of ${OS_REFRESH:-now}" && mkdir -p /rootfs/var/lib/dpkg \
 && bash /tmp/chisel-wrapper --generate-dpkg-status /rootfs/var/lib/dpkg/status -- \
      --release ubuntu-26.04 --ignore=unstable --root /rootfs \
      base-files_base base-files_chisel base-files_release-info ca-certificates_data \
      libc6_libs libgcc-s1_libs libicu78_libs libssl3t64_libs libstdc++6_libs \
      tzdata-legacy_zoneinfo tzdata_zoneinfo
RUN mkdir -p /rootfs/usr/bin && ln -s /usr/share/dotnet/dotnet /rootfs/usr/bin/dotnet

FROM mcr.microsoft.com/dotnet/aspnet:11.0-resolute-chiseled-extra AS runtime
FROM scratch
COPY --from=os /rootfs /
COPY --from=runtime /etc/passwd /etc/group /etc/
COPY --from=runtime /usr/share/dotnet /usr/share/dotnet
ENV APP_UID=1654 ASPNETCORE_HTTP_PORTS=8080 DOTNET_RUNNING_IN_CONTAINER=true
COPY --from=runtime --chown=$APP_UID:$APP_UID /home/app /home/app
WORKDIR /app
COPY --from=build /app ./
# Sign-in cookies are protected with keys kept here. Compose mounts a volume on it so the keys
# outlive the container; creating it now, owned by the app user, makes that volume writable.
# There is no shell to make the keys folder, so an empty one is copied in owned by the app user;
# a new keys volume takes that ownership.
COPY --from=build --chown=$APP_UID:$APP_UID /keys /home/app/.aspnet/DataProtection-Keys
USER $APP_UID
EXPOSE 8080
ENTRYPOINT ["dotnet", "Wheelhouse.Api.dll"]
