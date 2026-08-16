FROM node:22-bookworm-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends chromium ffmpeg fonts-dejavu-core fonts-noto-color-emoji \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev
COPY src ./src

ENV REMOTION_BROWSER_EXECUTABLE=/usr/bin/chromium
ENV REMOTION_DATA_DIR=/data
EXPOSE 3000
CMD ["npm", "start"]
