FROM ubuntu:24.04 AS base

ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        ca-certificates \
        gmsh \
        python3 \
        python3-gmsh \
        python3-numpy \
    && rm -rf /var/lib/apt/lists/*

COPY --from=denoland/deno:2.9.6 /bin/deno /usr/local/bin/deno

FROM base AS runtime

ENV PATH=/usr/local/bin:/usr/bin:/bin
ENV DENO_DIR=/deno-dir
ENV HOST=0.0.0.0
ENV PORT=3033

# Verify Gmsh + Python OpenCASCADE bindings are functional
RUN gmsh --version \
    && python3 -c "import gmsh, numpy; gmsh.initialize(); gmsh.finalize(); print('gmsh-occ-ready')"

RUN mkdir -p /inputs
VOLUME ["/inputs"]

WORKDIR /app
COPY deno.json mod.ts server.ts ./
COPY src ./src

RUN deno cache mod.ts server.ts

EXPOSE 3033

ENTRYPOINT ["deno", "run", "--allow-read=/app,/inputs,/tmp", "--allow-write=/tmp", "--allow-run=python3,gmsh,/usr/bin/python3,/usr/bin/gmsh", "--allow-env=HOST,PORT,PATH,TMPDIR,HOME,NODE_V8_COVERAGE,MCP_BEARER_TOKEN,MCP_AUTH_PROVIDER,MCP_AUTH_AUDIENCE,MCP_AUTH_RESOURCE,MCP_AUTH_DOMAIN,MCP_AUTH_ISSUER,MCP_AUTH_JWKS_URI,MCP_AUTH_SCOPES,MCP_AUTH_RESOURCE_METADATA_URL", "--allow-net=0.0.0.0:3033", "server.ts"]
CMD ["--port=3033", "--hostname=0.0.0.0"]
