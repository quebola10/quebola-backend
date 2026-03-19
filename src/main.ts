import express from "express";
import path from "path";
import { createServer } from "http";
import { Server } from "socket.io";
import cors from "cors";
import helmet from "helmet";
import compression from "compression";
import cookieParser from "cookie-parser";
import { PrismaClient } from "@prisma/client";
import Redis from "ioredis";

// Routes
import { authRouter } from "./routes/auth";
import { usersRouter } from "./routes/users";
import { roomsRouter } from "./routes/rooms";
import { messagesRouter } from "./routes/messages";
import { adminRouter } from "./routes/admin";
import { mediaRouter } from "./routes/media";
import { callsRouter } from "./routes/calls";

// Gateway
import { registerChatGateway } from "./gateway/chat.gateway";

// Config
import { config } from "./config";

// Services
import { initFCM } from "./services/fcm.service";

// ─────────────────────────────────────────────────────────────────────────────
export const prisma = new PrismaClient();
export const redis = new Redis(config.redisUrl);

const app = express();
const httpServer = createServer(app);

// ── Socket.io ────────────────────────────────────────────────────────────────
export const io = new Server(httpServer, {
    cors: {
        origin: config.clientUrl,
        credentials: true,
        methods: ["GET", "POST"],
    },
    path: "/ws/",  // mismo path que usa la app mobile
    transports: ["polling", "websocket"],
    pingTimeout: 30000,
    pingInterval: 10000,
});

// ── Middleware ────────────────────────────────────────────────────────────────
app.use(helmet({ contentSecurityPolicy: false }));
app.use(compression());
app.use(cors({
    origin: config.clientUrl,
    credentials: true,
}));
app.use(express.json({ limit: "50mb" }));
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());

// ── Health check ──────────────────────────────────────────────────────────────
app.get("/health", async (_req, res) => {
    try {
        await prisma.$queryRaw`SELECT 1`;
        await redis.ping();
        res.json({ status: "ok", timestamp: new Date().toISOString() });
    } catch (error) {
        res.status(503).json({ status: "error", error: String(error) });
    }
});

// ── API Routes ────────────────────────────────────────────────────────────────
app.use("/api/auth", authRouter);
app.use("/api/users", usersRouter);
app.use("/api/rooms", roomsRouter);
app.use("/api/messages", messagesRouter);
app.use("/api/media", mediaRouter);
app.use("/api/admin", adminRouter);
app.use("/api/calls", callsRouter);

// ── WebSocket Gateway ─────────────────────────────────────────────────────────
registerChatGateway(io);

// ── Admin Panel (static files)
app.use("/admin-panel", express.static(path.join(__dirname, "../public/admin")));
app.get("/admin-panel/*", (_req, res) => { res.sendFile(path.join(__dirname, "../public/admin/index.html")); });

// ── 404 handler ───────────────────────────────────────────────────────────────
app.use((_req, res) => {
    res.status(404).json({ error: "Not found" });
});

// ── Error handler ─────────────────────────────────────────────────────────────
app.use((err: any, _req: any, res: any, _next: any) => {
    console.error("[Error]", err);
    res.status(err.status || 500).json({ error: err.message || "Internal server error" });
});

// ── Start ─────────────────────────────────────────────────────────────────────
async function bootstrap() {
    // Connect to DB
    await prisma.$connect();
    console.log("✅ PostgreSQL conectado");

    // Test Redis
    await redis.ping();
    console.log("✅ Redis conectado");

    // Init FCM
    initFCM();

    // Start Ephemeral Message Purge Job (Ráfagas)
    setInterval(async () => {
        try {
            const result = await prisma.message.deleteMany({
                where: {
                    expiresAt: { lte: new Date() }
                }
            });
            if (result.count > 0) {
                console.log(`🧹 Ráfagas: Purgados ${result.count} mensajes expirados permanentemente.`);
            }
        } catch (err) {
            console.error("❌ Error purgando mensajes ráfaga expirados:", err);
        }
    }, 60 * 1000); // Check every minute

    httpServer.listen(config.port, "0.0.0.0", () => {
        console.log(`\n🚀 Chat Server corriendo en http://0.0.0.0:${config.port}`);
        console.log(`   WS Path: ws://0.0.0.0:${config.port}/ws/`);
        console.log(`   Health:  http://0.0.0.0:${config.port}/health\n`);
    });
}

bootstrap().catch((err) => {
    console.error("❌ Error al arrancar:", err);
    process.exit(1);
});
