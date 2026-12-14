# Start from a small ready-made image that already has Node 20.
FROM node:20-alpine

# All the following commands run inside this folder in the image.
WORKDIR /app

# Copy the dependency list first, so Docker can reuse the installed packages
# when only server.js changes.
COPY package*.json ./

# Install exactly the versions in package-lock.json, without development tools.
RUN npm ci --omit=dev

# Copy the mock's code.
COPY server.js ./

# Default port (the compose file also sets PORT; server.js reads it).
ENV PORT=4002

# Documents which port the mock listens on.
EXPOSE 4002

# The command that starts the mock when the container runs.
CMD ["node","server.js"]