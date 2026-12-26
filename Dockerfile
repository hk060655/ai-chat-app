FROM node:24-alpine

WORKDIR /app
ENV HOST=0.0.0.0 PORT=8000 APP_MODE=recording-preview
COPY package.json server.mjs ./
COPY public/ public/

USER node
EXPOSE 8000
CMD ["sh", "-c", "PORT=${PORT:-8000} exec node server.mjs"]
