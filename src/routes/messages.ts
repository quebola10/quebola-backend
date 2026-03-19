import { Router } from "express";
import { prisma } from "../main";
import { requireAuth, type AuthRequest } from "../middleware/auth";

export const messagesRouter = Router();
messagesRouter.use(requireAuth);

// ── GET /api/messages/:roomId — listar mensajes de una sala ──────────────────
messagesRouter.get("/:roomId", async (req: AuthRequest, res) => {
    const { roomId } = req.params;
    const limit = parseInt(req.query.limit as string) || 50;
    const before = req.query.before as string; // cursor paginación

    // Verificar que el usuario es miembro
    const member = await prisma.roomMember.findUnique({
        where: { roomId_userId: { roomId, userId: req.userId! } },
    });
    if (!member) return res.status(403).json({ error: "No tienes acceso a esta sala" });

    const messages = await prisma.message.findMany({
        where: {
            roomId,
            deletedAt: null,
            ...(before ? { createdAt: { lt: new Date(before) } } : {}),
        },
        include: {
            sender: { select: { id: true, alias: true, name: true, avatar: true } },
            replyTo: {
                include: { sender: { select: { id: true, alias: true, name: true } } },
            },
        },
        orderBy: { createdAt: "desc" },
        take: limit,
    });

    // Actualizar lastReadAt del miembro
    await prisma.roomMember.update({
        where: { roomId_userId: { roomId, userId: req.userId! } },
        data: { lastReadAt: new Date() },
    });

    res.json(messages.reverse());
});

// ── DELETE /api/messages/:id — borrar mensaje (soft delete) ──────────────────
messagesRouter.delete("/:id", async (req: AuthRequest, res) => {
    const msg = await prisma.message.findUnique({ where: { id: req.params.id } });
    if (!msg) return res.status(404).json({ error: "Mensaje no encontrado" });
    if (msg.senderId !== req.userId) return res.status(403).json({ error: "No autorizado" });

    await prisma.message.update({
        where: { id: req.params.id },
        data: { deletedAt: new Date(), content: null, mediaUrl: null },
    });

    res.json({ ok: true });
});

// ── POST /api/messages/:id/report — reportar mensaje ─────────────────────────
messagesRouter.post("/:id/report", async (req: AuthRequest, res) => {
    const msg = await prisma.message.findUnique({ where: { id: req.params.id } });
    if (!msg) return res.status(404).json({ error: "Mensaje no encontrado" });

    await prisma.report.create({
        data: {
            reporterId: req.userId!,
            reportedId: msg.senderId,
            messageId: msg.id,
            reason: req.body.reason || "Sin especificar",
        },
    });

    res.json({ ok: true });
});
