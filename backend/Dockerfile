# backend/Dockerfile
# Needed because the placeholder-detection + preview pipeline spawns python3
# and LibreOffice (soffice) as child processes — Render's default Node
# buildpack doesn't have either installed, so we build our own image.

FROM node:20-bullseye

# System deps: python3 for detect_placeholders.py / generate_preview.py,
# libreoffice for slide -> preview rendering, poppler-utils for pdftoppm.
# --no-install-recommends keeps the image smaller; libreoffice still pulls
# in a fair amount regardless (~600MB), that's expected and unavoidable.
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 \
    python3-pip \
    libreoffice \
    poppler-utils \
    fonts-dejavu \
    fonts-liberation \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Install Node deps first so this layer is cached unless package.json changes
COPY package*.json ./
RUN npm install --omit=dev

# Install Python deps
COPY scripts/requirements.txt ./scripts/requirements.txt
RUN pip3 install --no-cache-dir --break-system-packages -r scripts/requirements.txt

# Now copy the rest of the app
COPY . .

# These env vars tell your app where the binaries live in THIS image —
# set the same values in Render's dashboard, or leave them out of Render's
# env vars and just rely on these defaults.
ENV PYTHON_BIN=python3
ENV SOFFICE_BIN=soffice
ENV PDFTOPPM_BIN=pdftoppm
ENV NODE_ENV=production

# Render sets PORT itself and routes to it — your server.js should read
# process.env.PORT (check src/server.js uses process.env.PORT, not a
# hardcoded port)
EXPOSE 3000

CMD ["node", "src/server.js"]