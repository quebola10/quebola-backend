import { Router } from "express";
import { prisma } from "../main";
import { requireAuth, type AuthRequest } from "../middleware/auth";

export const roomsRouter = Router();
roomsRouter.use(requireAuth);

// ── POST /api/rooms — crear o recuperar sala directa ─────────────────────────
roomsRouter.post("/", async (req: AuthRequest, res) => {
    try {
        const { targetUserId, name, type = "DIRECT" } = req.body;
        const myId = req.userId!;

        if (type === "DIRECT") {
            if (!targetUserId) return res.status(400).json({ error: "targetUserId requerido" });

            // Buscar sala directa existente entre los dos usuarios
            const existing = await prisma.room.findFirst({
                where: {
                    type: "DIRECT",
                    members: { every: { userId: { in: [myId, targetUserId] } } },
                },
                include: { members: { include: { user: { select: { id: true, alias: true, name: true, avatar: true, isOnline: true, lastSeen: true } } } } },
            });

            if (existing) return res.json(existing);

            // Crear nueva sala directa
            const room = await prisma.room.create({
                data: {
                    type: "DIRECT",
                    members: {
                        create: [
                            { userId: myId },
                            { userId: targetUserId },
                        ],
                    },
                },
                include: { members: { include: { user: { select: { id: true, alias: true, name: true, avatar: true, isOnline: true, lastSeen: true } } } } },
            });

            return res.status(201).json(room);
        }

        // Grupo
        if (!name) return res.status(400).json({ error: "name requerido para grupos" });
        const memberIds: string[] = req.body.memberIds || [];
        if (!memberIds.includes(myId)) memberIds.push(myId);

        const room = await prisma.room.create({
            data: {
                type: "GROUP",
                name,
                members: {
                    create: memberIds.map((uid) => ({
                        userId: uid,
                        role: uid === myId ? "ADMIN" : "MEMBER",
                    })),
                },
            },
            include: { members: { include: { user: { select: { id: true, alias: true, name: true, avatar: true } } } } },
        });

        res.status(201).json(room);
    } catch (err) {
        res.status(500).json({ error: "Error interno" });
    }
});

// ── GET /api/rooms — listar mis salas con último mensaje ──────────────────────
roomsRouter.get("/", async (req: AuthRequest, res) => {
    const rooms = await prisma.room.findMany({
        where: { members: { some: { userId: req.userId } } },
        include: {
            members: {
                include: {
                    user: { select: { id: true, alias: true, name: true, avatar: true, isOnline: true, lastSeen: true } },
                },
            },
            messages: {
                orderBy: { createdAt: "desc" },
                take: 1,
                where: { deletedAt: null },
            },
        },
        orderBy: { updatedAt: "desc" },
    });
    res.json(rooms);
});

// ── GET /api/rooms/:id — detalle de una sala ──────────────────────────────────
roomsRouter.get("/:id", async (req: AuthRequest, res) => {
    const room = await prisma.room.findFirst({
        where: { id: req.params.id, members: { some: { userId: req.userId } } },
        include: {
            members: {
                include: { user: { select: { id: true, alias: true, name: true, avatar: true, isOnline: true, lastSeen: true } } },
            },
        },
    });
    if (!room) return res.status(404).json({ error: "Sala no encontrada" });
    res.json(room);
});
