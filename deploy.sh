#!/bin/bash
# ─────────────────────────────────────────────────────────────────
#  Quebola Chat Server — Deploy script para Digital Ocean
#  Configura el servidor desde cero en Ubuntu 22.04
#
#  USO (desde el Droplet):
#    chmod +x deploy.sh && ./deploy.sh
# ─────────────────────────────────────────────────────────────────
set -e

DOMAIN="${CHAT_DOMAIN:-TU_DOMINIO_AQUI}"
APP_DIR="/opt/chat-server"
REPO_URL="${REPO_URL:-https://github.com/TU_USER/TU_REPO.git}"

echo "🚀 Configurando servidor de chat para: $DOMAIN"

# ── 1. Actualizar sistema ──────────────────────────────────────────────────────
apt-get update -y && apt-get upgrade -y
apt-get install -y curl git nginx certbot python3-certbot-nginx

# ── 2. Instalar Node.js 20 ────────────────────────────────────────────────────
curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
apt-get install -y nodejs
npm install -g pm2 pnpm

# ── 3. Instalar Docker (PostgreSQL + Redis en contenedores) ───────────────────
curl -fsSL https://get.docker.com | bash
systemctl enable docker && systemctl start docker
curl -L "https://github.com/docker/compose/releases/latest/download/docker-compose-$(uname -s)-$(uname -m)" -o /usr/local/bin/docker-compose
chmod +x /usr/local/bin/docker-compose

# ── 4. Arrancar PostgreSQL + Redis ────────────────────────────────────────────
mkdir -p /opt/chat-db
cat > /opt/chat-db/docker-compose.yml << 'EOF'
version: "3.9"
services:
  postgres:
    image: postgres:16-alpine
    container_name: chat_postgres
    restart: always
    environment:
      POSTGRES_USER: chatuser
      POSTGRES_PASSWORD: ${DB_PASSWORD:-chat_secure_pass}
      POSTGRES_DB: quebola_chat
    ports:
      - "5432:5432"
    volumes:
      - pgdata:/var/lib/postgresql/data

  redis:
    image: redis:7-alpine
    container_name: chat_redis
    restart: always
    ports:
      - "6379:6379"
    volumes:
      - redisdata:/data

volumes:
  pgdata:
  redisdata:
EOF

cd /opt/chat-db && docker-compose up -d
echo "✅ PostgreSQL + Redis corriendo"
sleep 5

# ── 5. Clonar el código ───────────────────────────────────────────────────────
if [ -d "$APP_DIR" ]; then
    cd "$APP_DIR" && git pull
else
    git clone "$REPO_URL" "$APP_DIR"
fi

cd "$APP_DIR/apps/chat-server"

# Instalar dependencias
npm install

# Copiar .env si no existe
if [ ! -f .env ]; then
    cp .env.example .env
    echo "⚠️  EDITA $APP_DIR/apps/chat-server/.env con tus valores reales"
fi

# Generar Prisma client
npx prisma generate
npx prisma migrate deploy
npx tsx prisma/seed.ts

# Build
npm run build

# ── 6. Configurar Nginx ───────────────────────────────────────────────────────
sed "s/TU_DOMINIO_AQUI/$DOMAIN/g" nginx.conf > /etc/nginx/sites-available/chat-server
ln -sf /etc/nginx/sites-available/chat-server /etc/nginx/sites-enabled/
rm -f /etc/nginx/sites-enabled/default
nginx -t && systemctl reload nginx

# ── 7. SSL con Let's Encrypt ──────────────────────────────────────────────────
certbot --nginx -d "$DOMAIN" --non-interactive --agree-tos -m "admin@$DOMAIN"

# ── 8. Crear directorio de logs ───────────────────────────────────────────────
mkdir -p /var/log/chat-server

# ── 9. Arrancar con PM2 ───────────────────────────────────────────────────────
pm2 start ecosystem.config.js
pm2 save
pm2 startup systemd -u root --hp /root

echo ""
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
echo "✅ Chat Server desplegado correctamente"
echo ""
echo "   URL:     https://$DOMAIN"
echo "   Health:  https://$DOMAIN/health"
echo "   WS:      wss://$DOMAIN/ws/"
echo ""
echo "   Logs:    pm2 logs chat-server"
echo "   Status:  pm2 status"
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
