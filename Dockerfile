FROM node:20-alpine AS build
WORKDIR /code
COPY package*.json ./
RUN npm ci
COPY tsconfig.json nest-cli.json ./
COPY src ./src
RUN npm run build

FROM node:20-alpine
WORKDIR /code
ENV NODE_ENV=production
COPY package*.json ./
RUN npm ci --omit=dev
COPY --from=build /code/dist ./dist
EXPOSE 3000
CMD ["node", "dist/main.js"]
