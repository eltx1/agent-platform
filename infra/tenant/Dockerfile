FROM ghcr.io/openclaw/openclaw:2026.12.17
USER root
RUN apt-get update && apt-get install -y --no-install-recommends chromium libnss3-tools xvfb x11vnc websockify socat fonts-liberation fonts-noto-core && rm -rf /var/lib/apt/lists/* && \
    mkdir -p /home/node/.openclaw /home/node/Downloads /opt/lord/runtime/browser/openclaw/user-data /etc/chromium/policies/managed && \
    chown node:node /home/node/.openclaw /home/node/Downloads && chown -R node:node /opt/lord/runtime && chmod 0700 /opt/lord/runtime
COPY policies.json /etc/chromium/policies/managed/lord.json
COPY browser.sh private.sh agent.sh close-browser.sh /usr/local/bin/
RUN chmod 0755 /usr/local/bin/browser.sh /usr/local/bin/private.sh /usr/local/bin/agent.sh /usr/local/bin/close-browser.sh
USER node
