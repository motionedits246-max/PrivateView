FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production
COPY .openai/hosting.json .openai/hosting.json
COPY package.json ./
COPY drizzle ./drizzle
COPY scripts ./scripts
COPY src ./src
RUN node scripts/build.mjs
EXPOSE 3000
CMD ["node", "scripts/railway.mjs"]
