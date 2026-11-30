FROM node:22-bookworm-slim
WORKDIR /app
COPY server.mjs cli.mjs ./
COPY lib ./lib
COPY public ./public
RUN mkdir -p /home/node/.local-ai && chown -R node:node /home/node/.local-ai
USER node
ENV LOCAL_AI_HOME=/home/node/.local-ai
CMD ["node","server.mjs"]
