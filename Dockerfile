FROM node:20-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:20-slim
WORKDIR /app
ENV NODE_ENV=production
COPY package*.json ./
RUN npm ci --omit=dev
COPY --from=build /app/dist ./dist
COPY --from=build /app/server ./server
COPY --from=build /app/api ./api
COPY --from=build /app/data ./data
COPY --from=build /app/dev-server.ts ./dev-server.ts
COPY --from=build /app/tsconfig.json ./tsconfig.json
COPY --from=build /app/firebase-applet-config.json ./firebase-applet-config.json
EXPOSE 8080
CMD ["npm", "start"]
