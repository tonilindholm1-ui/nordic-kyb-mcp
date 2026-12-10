FROM node:24-alpine

WORKDIR /app
COPY apify-bundle/apify.mjs ./apify-bundle/apify.mjs
COPY .actor ./.actor

CMD ["node", "apify-bundle/apify.mjs"]
