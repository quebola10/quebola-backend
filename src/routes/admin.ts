import { Router } from "express";
import bcrypt from "bcryptjs";
import { prisma } from "../main";
import { requireAuth, requireAdmin, type AuthRequest } from "../middleware/auth";

export const adminRouter = Router();
adminRouter.use(requireAuth, requireAdmin);

// ── GET /api/admin/stats ─────────────────────────────────────────────────────
adminRouter.get("/stats", async (_req, res) => {
    const [totalUsers, activeUsers, totalMessages, totalRooms, pendingReports] = await Promise.all([
        prisma.user.count(),
        prisma.user.count({ where: { isOnline: true } }),
        prisma.message.count({ where: { deletedAt: null } }),
        prisma.room.count(),
        prisma.report.count({ where: { status: "PENDING" } }),
    ]);
    res.json({ totalUsers, activeUsers, totalMessages, totalRooms, pendingReports });
});

// ── GET /api/admin/users ─────────────────────────────────────────────────────
adminRouter.get("/users", async (req, res) => {
    const page = parseInt(req.query.page as string) || 1;
    const limit = parseInt(req.query.limit as string) || 50;
    const q = req.query.q as string;

    const where = q
        ? { OR: [{ email: { contains: q } }, { alias: { contains: q } }, { name: { contains: q, mode: "insensitive" as const } }] }
        : {};

    const [users, total] = await Promise.all([
        prisma.user.findMany({
            where,
            select: { id: true, email: true, alias: true, name: true, avatar: true, role: true, status: true, isOnline: true, lastSeen: true, createdAt: true },
            orderBy: { createdAt: "desc" },
            skip: (page - 1) * limit,
            take: limit,
        }),
        prisma.user.count({ where }),
    ]);

    res.json({ users, total, page, pages: Math.ceil(total / limit) });
});

// ── PATCH /api/admin/users/:id/status ───────────────────────────────────────
adminRouter.patch("/users/:id/status", async (req, res) => {
    const { status } = req.body;
    if (!["ACTIVE", "SUSPENDED", "BANNED"].includes(status)) {
        return res.status(400).json({ error: "Status inválido" });
    }
    const user = await prisma.user.update({
        where: { id: req.params.id },
        data: { status },
        select: { id: true, email: true, status: true },
    });
    res.json(user);
});

// ── PATCH /api/admin/users/:id/role ─────────────────────────────────────────
adminRouter.patch("/users/:id/role", async (req, res) => {
    const { role } = req.body;
    if (!["USER", "ADMIN"].includes(role)) {
        return res.status(400).json({ error: "Rol inválido" });
    }
    const user = await prisma.user.update({
        where: { id: req.params.id },
        data: { role },
        select: { id: true, email: true, role: true },
    });
    res.json(user);
});

// ── PATCH /api/admin/users/:id/password — establecer nueva contraseña ────────
adminRouter.patch("/users/:id/password", async (req, res) => {
    const { password } = req.body;
    if (!password || (password as string).length < 6) {
        return res.status(400).json({ error: "La contraseña debe tener al menos 6 caracteres" });
    }
    const passwordHash = await bcrypt.hash(password as string, 10);
    const user = await prisma.user.update({
        where: { id: req.params.id },
        data: { passwordHash },
        select: { id: true, email: true },
    });
    res.json({ ok: true, user });
});

// ── DELETE /api/admin/users/:id — borrar usuario permanentemente ─────────────
adminRouter.delete("/users/:id", async (req: AuthRequest, res) => {
    const { id } = req.params;
    // No permitir borrarse a sí mismo
    if (id === req.userId) {
        return res.status(400).json({ error: "No puedes eliminar tu propia cuenta" });
    }
    // Borrar mensajes, salas, reportes y luego el usuario
    await prisma.message.deleteMany({ where: { senderId: id } });
    await prisma.contact.deleteMany({ where: { OR: [{ userId: id }, { contactId: id }] } });
    await prisma.report.deleteMany({ where: { OR: [{ reporterId: id }, { reportedId: id }] } });
    await prisma.user.delete({ where: { id } });
    res.json({ ok: true });
});

// ── GET /api/admin/rooms ─────────────────────────────────────────────────────
adminRouter.get("/rooms", async (req, res) => {
    const page = parseInt(req.query.page as string) || 1;
    const limit = parseInt(req.query.limit as string) || 30;
    const [rooms, total] = await Promise.all([
        prisma.room.findMany({
            select: { id: true, createdAt: true, _count: { select: { messages: true, participants: true } } },
            orderBy: { createdAt: "desc" },
            skip: (page - 1) * limit,
            take: limit,
        }),
        prisma.room.count(),
    ]);
    res.json({ rooms, total, page, pages: Math.ceil(total / limit) });
});

// ── GET /api/admin/reports ───────────────────────────────────────────────────
adminRouter.get("/reports", async (req, res) => {
    const status = (req.query.status as string) || "PENDING";
    const reports = await prisma.report.findMany({
        where: { status },
        include: {
            reporter: { select: { id: true, name: true, alias: true, avatar: true } },
            reported: { select: { id: true, name: true, alias: true, avatar: true } },
        },
        orderBy: { createdAt: "desc" },
        take: 50,
    });
    res.json(reports);
});

// ── PATCH /api/admin/reports/:id ─────────────────────────────────────────────
adminRouter.patch("/reports/:id", async (req, res) => {
    const { status } = req.body;
    const report = await prisma.report.update({
        where: { id: req.params.id },
        data: { status },
    });
    res.json(report);
});

// ── GET /api/admin/settings ──────────────────────────────────────────────────
adminRouter.get("/settings", async (_req, res) => {
    const settings = await prisma.appSetting.findMany({ orderBy: { category: "asc" } });
    res.json(settings);
});

// ── PUT /api/admin/settings ──────────────────────────────────────────────────
adminRouter.put("/settings", async (req, res) => {
    const { key, value, label, category, isSecret, description } = req.body;
    const setting = await prisma.appSetting.upsert({
        where: { key },
        create: { key, value, label, category, isSecret, description },
        update: { value, label, category, isSecret, description },
    });
    res.json(setting);
});

// ── DELETE /api/admin/settings/:key ─────────────────────────────────────────
adminRouter.delete("/settings/:key", async (req, res) => {
    await prisma.appSetting.delete({ where: { key: req.params.key } });
    res.json({ ok: true });
});

// ── GET /api/admin/content/:slug ─────────────────────────────────────────────
adminRouter.get("/content/:slug", async (req, res) => {
    const page = await prisma.contentPage.findUnique({ where: { slug: req.params.slug } });
    if (!page) return res.status(404).json({ error: "Página no encontrada" });
    res.json(page);
});

// ── PUT /api/admin/content/:slug ─────────────────────────────────────────────
adminRouter.put("/content/:slug", async (req, res) => {
    const { title, content } = req.body;
    const page = await prisma.contentPage.upsert({
        where: { slug: req.params.slug },
        create: { slug: req.params.slug, title, content },
        update: { title, content },
    });
    res.json(page);
});
