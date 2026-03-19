import jwt from "jsonwebtoken";
import { prisma } from "../main";
import { config } from "../config";
import type { Request, Response, NextFunction } from "express";

export interface AuthRequest extends Request {
    userId?: string;
    user?: any;
}

/** Middleware: valida JWT del header Authorization o cookie */
export async function requireAuth(req: AuthRequest, res: Response, next: NextFunction) {
    try {
        const token =
            req.headers.authorization?.replace("Bearer ", "") ||
            req.cookies?.token;

        if (!token) {
            return res.status(401).json({ error: "No autenticado" });
        }

        const payload = jwt.verify(token, config.jwtSecret) as { userId: string };

        const user = await prisma.user.findUnique({
            where: { id: payload.userId },
            select: { id: true, email: true, alias: true, name: true, role: true, status: true },
        });

        if (!user || user.status === "BANNED" || user.status === "SUSPENDED") {
            return res.status(401).json({ error: "Usuario no autorizado" });
        }

        req.userId = user.id;
        req.user = user;
        next();
    } catch {
        return res.status(401).json({ error: "Token inválido o expirado" });
    }
}

/** Middleware: solo admins y moderadores */
export function requireAdmin(req: AuthRequest, res: Response, next: NextFunction) {
    if (!req.user || (req.user.role !== "ADMIN" && req.user.role !== "MODERATOR")) {
        return res.status(403).json({ error: "Acceso denegado" });
    }
    next();
}

/** Genera un JWT para el userId dado */
export function generateToken(userId: string): string {
    return jwt.sign({ userId }, config.jwtSecret, { expiresIn: config.jwtExpiresIn as any });
}
