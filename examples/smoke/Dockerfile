FROM mcr.microsoft.com/playwright:v1.52.0-noble

WORKDIR /work

COPY package.json ./
RUN npm install

COPY run-all.mjs ./
COPY cases ./cases

CMD ["node", "run-all.mjs"]
