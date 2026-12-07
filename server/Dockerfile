FROM node:24-alpine

WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY . .

# Uploaded files (template images, FILE fields) live here; mounted as a volume in docker-compose
RUN mkdir -p upload && chown -R node:node /app
USER node

EXPOSE 5000
CMD ["node", "index.js"]
