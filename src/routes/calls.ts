import { Router } from "express";
import { AccessToken, RoomServiceClient } from "livekit-server-sdk";
import { requireAuth, type AuthRequest } from "../middleware/auth";
import { config } from "../config";

export const callsRouter = Router();
callsRouter.use(requireAuth);

const roomService = config.livekit.apiKey
    ? new RoomServiceClient(config.livekit.url, config.livekit.apiKey, config.livekit.apiSecret)
    : null;

/**
 * POST /api/calls/token
 * Genera un token de LiveKit para unirse a una sala de llamada.
 * El cliente (mobile) llama esto cuando acepta o inicia una llamada.
 *
 * Body: { roomName: string }
 * Returns: { token: string, wsUrl: string }
 */
callsRouter.post("/token", async (req: AuthRequest, res) => {
    if (!config.livekit.apiKey) {
        return res.status(503).json({ error: "Llamadas no configuradas. Añade LIVEKIT_API_KEY al .env" });
    }

    const { roomName } = req.body;
    if (!roomName) return res.status(400).json({ error: "roomName requerido" });

    try {
        const at = new AccessToken(config.livekit.apiKey, config.livekit.apiSecret, {
            identity: req.userId,
            ttl: "4h",
        });

        at.addGrant({
            roomJoin: true,
            room: roomName,
            canPublish: true,
            canSubscribe: true,
        });

        const token = await at.toJwt();

        res.json({
            token,
            wsUrl: config.livekit.url,
        });
    } catch (err) {
        console.error("[calls/token]", err);
        res.status(500).json({ error: "Error generando token" });
    }
});

/**
 * DELETE /api/calls/:roomName
 * Termina una sala de LiveKit (llamada finalizada).
 */
callsRouter.delete("/:roomName", async (req: AuthRequest, res) => {
    if (!roomService) return res.json({ ok: true });

    try {
        await roomService.deleteRoom(req.params.roomName);
    } catch {
        // La sala ya puede no existir
    }
    res.json({ ok: true });
});
