# The named bunrelease build context contains the checked Linux binary.
FROM mcr.microsoft.com/playwright:v1.66.1-noble@sha256:6e51ecafc37cbc4a35e851b5610767561f89e7f0de7d2e91032b74a24f854199
ARG SOURCE_REVISION
LABEL org.opencontainers.image.title="Sentinel" \
      org.opencontainers.image.description="The Agentic Test Automation Framework" \
      org.opencontainers.image.source="https://github.com/joshuaManlunas/Sentinel" \
      org.opencontainers.image.licenses="MIT" \
      org.opencontainers.image.revision=$SOURCE_REVISION
COPY --from=bunrelease --chmod=0555 /bun /usr/local/bin/bun
WORKDIR /opt/sentinel
RUN chown pwuser:pwuser . && test -x /usr/bin/setsid && test -x /bin/ps
COPY --chown=pwuser:pwuser . .
USER pwuser
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
RUN printf '%s\n' "$SOURCE_REVISION" | grep -Eq '^[a-f0-9]{40}$' && \
    printf '%s\n' "$SOURCE_REVISION" > toolchain/source-commit && \
    ./bin/runner install
RUN --network=none ./bin/runner build
ENTRYPOINT ["./bin/runner"]
CMD ["help"]
