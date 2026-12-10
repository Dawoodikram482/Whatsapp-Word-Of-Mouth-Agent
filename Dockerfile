# Two stages: build TypeScript with dev dependencies, then ship only the
# compiled JS and production dependencies. Smaller image, faster cold starts.
FROM node:22-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY tsconfig*.json ./
COPY src ./src
RUN npm run build

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production
COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY public ./public
USER node
# Cloud Run sets PORT; the app defaults to 8080.
EXPOSE 8080
CMD ["node", "dist/server.js"]
