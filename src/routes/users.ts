import { Router } from "express";
import { prisma } from "../main";
import { requireAuth, type AuthRequest } from "../middleware/auth";

export const usersRouter = Router();
usersRouter.use(requireAuth);

// GET /api/users/search?q=alias
usersRouter.get("/search", async (req: AuthRequest, res) => {
    const q = (req.query.q as string)?.toLowerCase().trim();
    if (!q || q.length < 3) {
        return res.status(400).json({ error: "La búsqueda debe tener al menos 3 caracteres." });
    }
    const users = await prisma.user.findMany({
        where: {
            AND: [
                { id: { not: req.userId } },
                { status: "ACTIVE" },
                {
                    OR: [
                        { alias: { contains: q } },
                        { name: { contains: q, mode: "insensitive" } },
                        { email: { contains: q } },
                    ],
                },
            ],
        },
        select: { id: true, alias: true, name: true, avatar: true, email: true, isOnline: true },
        take: 20,
    });
    res.json(users);
});

// GET /api/users/me — perfil propio
usersRouter.get("/me", async (req: AuthRequest, res) => {
    const user = await prisma.user.findUnique({
        where: { id: req.userId },
        select: { id: true, alias: true, name: true, avatar: true, bio: true, email: true, role: true, isOnline: true, lastSeen: true, createdAt: true },
    });
    if (!user) return res.status(404).json({ error: "Usuario no encontrado" });
    res.json(user);
});

// GET /api/users/:id — perfil público
usersRouter.get("/:id", async (req, res) => {
    const user = await prisma.user.findUnique({
        where: { id: req.params.id },
        select: { id: true, alias: true, name: true, avatar: true, bio: true, isOnline: true, lastSeen: true, createdAt: true },
    });
    if (!user) return res.status(404).json({ error: "Usuario no encontrado" });
    res.json(user);
});

// PUT /api/users/me — actualizar perfil
usersRouter.put("/me", async (req: AuthRequest, res) => {
    const { name, bio } = req.body;
    const user = await prisma.user.update({
        where: { id: req.userId },
        data: { ...(name && { name }), ...(bio !== undefined && { bio }) },
        select: { id: true, alias: true, name: true, avatar: true, bio: true },
    });
    res.json(user);
});

// GET /api/users/me/contacts — contactos del usuario
usersRouter.get("/me/contacts", async (req: AuthRequest, res) => {
    const contacts = await prisma.contact.findMany({
        where: { userId: req.userId, status: "ACCEPTED" },
        include: {
            contact: { select: { id: true, alias: true, name: true, avatar: true, isOnline: true, lastSeen: true } },
        },
    });
    res.json(contacts.map((c) => c.contact));
});

// POST /api/users/:id/block — bloquear usuario
usersRouter.post("/:id/block", async (req: AuthRequest, res) => {
    await prisma.contact.upsert({
        where: { userId_contactId: { userId: req.userId!, contactId: req.params.id } },
        create: { userId: req.userId!, contactId: req.params.id, status: "BLOCKED" },
        update: { status: "BLOCKED" },
    });
    res.json({ ok: true });
});
