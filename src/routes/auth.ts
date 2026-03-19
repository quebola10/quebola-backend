import { Router } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { prisma } from "../main";
import { generateToken, requireAuth, type AuthRequest } from "../middleware/auth";

export const authRouter = Router();

const registerGoogleSchema = z.object({
    googleId: z.string().min(1),
    email: z.string().email(),
    name: z.string().min(2).max(60),
    avatar: z.string().url().optional(),
    preKeyBundle: z.any().optional(),
});

const loginGoogleSchema = z.object({
    googleId: z.string().min(1),
    email: z.string().email(),
});

// ── POST /api/auth/register ───────────────────────────────────────────────────
authRouter.post("/register", async (req, res) => {
    try {
        const data = registerGoogleSchema.parse(req.body);
        const placeholderAlias = `user_${Math.random().toString(36).substr(2, 9)}`;
        const exists = await prisma.user.findFirst({
            where: { OR: [{ email: data.email }, { googleId: data.googleId }] },
        });
        if (exists) {
            return res.status(409).json({ error: "El usuario ya está registrado." });
        }
        const user = await prisma.user.create({
            data: {
                googleId: data.googleId,
                email: data.email.toLowerCase(),
                name: data.name,
                avatar: data.avatar,
                alias: placeholderAlias,
            },
            select: { id: true, email: true, name: true, avatar: true, role: true },
        });
        if (data.preKeyBundle) {
            console.log(`[Signal] PreKey Bundle recibido para user ${user.id}`);
        }
        const token = generateToken(user.id);
        res.cookie("token", token, {
            httpOnly: true,
            secure: process.env.NODE_ENV === "production",
            sameSite: "lax",
            maxAge: 7 * 24 * 60 * 60 * 1000,
        });
        res.status(201).json({ user, token });
    } catch (err: any) {
        if (err.name === "ZodError") return res.status(400).json({ error: err.errors });
        console.error("Register Error:", err);
        res.status(500).json({ error: "Error interno en registro" });
    }
});

// ── POST /api/auth/login ──────────────────────────────────────────────────────
// Soporta dos modos:
//   1. email + password (admin panel web)
//   2. googleId + email  (app móvil con Google OAuth)
authRouter.post("/login", async (req, res) => {
    try {
        const { googleId, email, password } = req.body;

        // Modo 1: Login con email + password (admin panel)
        if (email && password && !googleId) {
            const user = await prisma.user.findUnique({
                where: { email: (email as string).toLowerCase() },
            });
            if (!user || !user.passwordHash) {
                return res.status(401).json({ error: "Email o contraseña incorrectos." });
            }
            const valid = await bcrypt.compare(password as string, user.passwordHash);
            if (!valid) {
                return res.status(401).json({ error: "Email o contraseña incorrectos." });
            }
            if (user.status === "BANNED") {
                return res.status(403).json({ error: "Cuenta suspendida" });
            }
            const token = generateToken(user.id);
            res.cookie("token", token, {
                httpOnly: true,
                secure: process.env.NODE_ENV === "production",
                sameSite: "lax",
                maxAge: 7 * 24 * 60 * 60 * 1000,
            });
            return res.json({
                user: { id: user.id, email: user.email, alias: user.alias, name: user.name, avatar: user.avatar, role: user.role },
                token,
            });
        }

        // Modo 2: Login con Google OAuth (app móvil)
        const data = loginGoogleSchema.parse(req.body);
        const user = await prisma.user.findUnique({ where: { googleId: data.googleId } });
        if (!user || user.email !== data.email) {
            return res.status(401).json({ error: "Credenciales de Google incorrectas o usuario no existe" });
        }
        if (user.status === "BANNED") {
            return res.status(403).json({ error: "Cuenta suspendida" });
        }
        const token = generateToken(user.id);
        res.cookie("token", token, {
            httpOnly: true,
            secure: process.env.NODE_ENV === "production",
            sameSite: "lax",
            maxAge: 7 * 24 * 60 * 60 * 1000,
        });
        res.json({
            user: { id: user.id, email: user.email, alias: user.alias, name: user.name, avatar: user.avatar, role: user.role },
            token,
        });
    } catch (err: any) {
        if (err.name === "ZodError") return res.status(400).json({ error: err.errors });
        console.error("Login Error:", err);
        res.status(500).json({ error: "Error interno en login" });
    }
});

// ── GET /api/auth/me ──────────────────────────────────────────────────────────
authRouter.get("/me", requireAuth, async (req: AuthRequest, res) => {
    const user = await prisma.user.findUnique({
        where: { id: req.userId },
        select: { id: true, email: true, alias: true, name: true, avatar: true, bio: true, role: true, createdAt: true },
    });
    res.json(user);
});

// ── POST /api/auth/logout ─────────────────────────────────────────────────────
authRouter.post("/logout", (_req, res) => {
    res.clearCookie("token");
    res.json({ ok: true });
});

// ── PUT /api/auth/push-token ──────────────────────────────────────────────────
authRouter.put("/push-token", requireAuth, async (req: AuthRequest, res) => {
    const { token } = req.body;
    if (!token) return res.status(400).json({ error: "Token requerido" });
    await prisma.user.update({
        where: { id: req.userId },
        data: { pushToken: token },
    });
    res.json({ ok: true });
});
