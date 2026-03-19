import type { Server, Socket } from "socket.io";
import jwt from "jsonwebtoken";
import { prisma, redis } from "../main";
import { config } from "../config";
import { sendPushNotification } from "../services/fcm.service";

// Mapa userId → Set<socketId> (en memoria, Redis para multi-instancia)
const userSockets = new Map<string, Set<string>>();

/** Obtener todos los socketIds de un userId */
function getUserSockets(userId: string): Set<string> {
    return userSockets.get(userId) || new Set();
}

/** Registrar un socket para un usuario */
function addUserSocket(userId: string, socketId: string) {
    if (!userSockets.has(userId)) userSockets.set(userId, new Set());
    userSockets.get(userId)!.add(socketId);
}

/** Eliminar un socket de un usuario */
function removeUserSocket(userId: string, socketId: string) {
    userSockets.get(userId)?.delete(socketId);
    if (userSockets.get(userId)?.size === 0) userSockets.delete(userId);
}

export function registerChatGateway(io: Server) {
    // ── Autenticación del socket ──────────────────────────────────────────────
    io.use(async (socket, next) => {
        try {
            const token =
                socket.handshake.auth.token ||
                socket.handshake.headers.cookie?.match(/token=([^;]+)/)?.[1];

            const userId = socket.handshake.auth.userId;

            if (token) {
                const payload = jwt.verify(token, config.jwtSecret) as { userId: string };
                (socket as any).userId = payload.userId;
            } else if (userId) {
                // Compatibilidad con la app mobile (usa userId directamente)
                (socket as any).userId = userId;
            } else {
                return next(new Error("Unauthorized"));
            }
            next();
        } catch {
            next(new Error("Unauthorized"));
        }
    });

    io.on("connection", async (socket: Socket) => {
        const userId = (socket as any).userId as string;
        console.log(`[Socket] ✅ ${userId} conectado (${socket.id})`);

        // Registrar socket
        addUserSocket(userId, socket.id);

        // Marcar usuario como online
        await prisma.user.update({ where: { id: userId }, data: { isOnline: true, lastSeen: new Date() } }).catch(() => {});
        await redis.set(`online:${userId}`, "1", "EX", 300);

        // Unirse a todas las salas del usuario
        const rooms = await prisma.roomMember.findMany({
            where: { userId },
            select: { roomId: true },
        });
        rooms.forEach(({ roomId }) => socket.join(roomId));

        // Notificar a contactos que está online
        io.emit(`user:${userId}:status`, { userId, isOnline: true });

        // ── EVENTOS ───────────────────────────────────────────────────────────

        /** Enviar mensaje */
        socket.on("message:send", async (data: {
            roomId: string;
            type?: string;
            content?: string;
            mediaUrl?: string;
            mimeType?: string;
            replyToId?: string;
            expiresAt?: string;
        }, ack?: Function) => {
            try {
                const member = await prisma.roomMember.findUnique({
                    where: { roomId_userId: { roomId: data.roomId, userId } },
                });
                if (!member) return ack?.({ error: "No autorizado" });

                const msg = await prisma.message.create({
                    data: {
                        roomId: data.roomId,
                        senderId: userId,
                        type: (data.type as any) || "TEXT",
                        content: data.content,
                        mediaUrl: data.mediaUrl,
                        mimeType: data.mimeType,
                        replyToId: data.replyToId,
                        expiresAt: data.expiresAt ? new Date(data.expiresAt) : null,
                    },
                    include: {
                        sender: { select: { id: true, alias: true, name: true, avatar: true } },
                        replyTo: { include: { sender: { select: { id: true, alias: true, name: true } } } },
                    },
                });

                // Actualizar updatedAt de la sala
                await prisma.room.update({ where: { id: data.roomId }, data: { updatedAt: new Date() } });

                // Emitir a todos los miembros de la sala
                io.to(data.roomId).emit("message:new", msg);

                // Enviar tanto por Socket P2P (si están online pero no en la sala) como Push (si están offline)
                const members = await prisma.roomMember.findMany({
                    where: { roomId: data.roomId, userId: { not: userId } },
                    include: { user: { select: { id: true, pushToken: true, isOnline: true } } },
                });

                members.forEach(({ user: u }) => {
                    // Si está conectado, pero quizás no le dio join a la sala (ej. chat nuevo), le disparamos por su socket ID directo.
                    const socketsForUser = userSockets.get(u.id);
                    if (socketsForUser && socketsForUser.size > 0) {
                        socketsForUser.forEach(socketId => {
                            io.to(socketId).emit("message:new", msg);
                        });
                    }

                    if (!u.isOnline && u.pushToken) {
                        sendPushNotification(u.pushToken, {
                            type: "NEW_MESSAGE",
                            senderName: msg.sender.name || msg.sender.alias || "Usuario",
                            content: data.type === "IMAGE" ? "📷 Foto" : 
                                     data.type === "AUDIO" ? "🎤 Audio" : 
                                     data.type === "VIDEO" ? "🎥 Video" : 
                                     data.content || "Tienes un mensaje nuevo",
                            roomId: data.roomId
                        });
                    }
                });

                ack?.({ ok: true, message: msg });
            } catch (err) {
                console.error("[message:send]", err);
                ack?.({ error: "Error al enviar mensaje" });
            }
        });

        /** Typing indicator */
        socket.on("typing:start", (roomId: string) => {
            socket.to(roomId).emit("typing:start", { userId, roomId });
        });

        socket.on("typing:stop", (roomId: string) => {
            socket.to(roomId).emit("typing:stop", { userId, roomId });
        });

        /** Marcar mensajes como leídos */
        socket.on("messages:read", async ({ roomId }: { roomId: string }) => {
            await prisma.roomMember.updateMany({
                where: { roomId, userId },
                data: { lastReadAt: new Date() },
            });
            socket.to(roomId).emit("messages:read", { userId, roomId });
        });

        // ─── LLAMADAS con LiveKit ─────────────────────────────────────────────
        // Flujo: caller emite call:start → callee recibe call:incoming
        //        callee emite call:accept → servidor genera tokens LiveKit → ambos conectan
        //        LiveKit maneja calidad adaptativa (HD/baja calidad) automáticamente

        /** Caller inicia llamada */
        socket.on("call:start", async ({ toUserId, roomName, callType, callerName, callerAvatar }: any) => {
            const calleeSockets = getUserSockets(toUserId);
            calleeSockets.forEach((sid) => {
                io.to(sid).emit("call:incoming", {
                    from: userId,
                    callerName,
                    callerAvatar,
                    roomName,
                    callType, // "voice" | "video"
                });
            });
        });

        /** Callee acepta → servidor genera tokens LiveKit para ambos */
        socket.on("call:accept", async ({ roomName, callType, callerUserId }: any) => {
            try {
                if (!config.livekit.apiKey) {
                    // Sin LiveKit configurado → emitir señal simple de aceptación
                    const callerSockets = getUserSockets(callerUserId);
                    callerSockets.forEach((sid) => io.to(sid).emit("call:accepted", { roomName }));
                    return;
                }

                const { AccessToken } = await import("livekit-server-sdk");

                // Generar token para el callee (quien acepta)
                const calleeAt = new AccessToken(config.livekit.apiKey, config.livekit.apiSecret, {
                    identity: userId, ttl: "4h",
                });
                calleeAt.addGrant({
                    roomJoin: true, room: roomName,
                    canPublish: true, canSubscribe: true,
                });
                const calleeToken = await calleeAt.toJwt();

                // Generar token para el caller
                const callerAt = new AccessToken(config.livekit.apiKey, config.livekit.apiSecret, {
                    identity: callerUserId, ttl: "4h",
                });
                callerAt.addGrant({
                    roomJoin: true, room: roomName,
                    canPublish: true, canSubscribe: true,
                });
                const callerToken = await callerAt.toJwt();

                const wsUrl = config.livekit.url;

                // Enviar token al callee (este socket)
                socket.emit("call:accepted", { token: calleeToken, wsUrl, roomName, callType });

                // Enviar token al caller
                const callerSockets = getUserSockets(callerUserId);
                callerSockets.forEach((sid) => {
                    io.to(sid).emit("call:accepted", { token: callerToken, wsUrl, roomName, callType });
                });

            } catch (err) {
                console.error("[call:accept]", err);
            }
        });

        /** Callee rechaza */
        socket.on("call:reject", ({ callerUserId, roomName }: any) => {
            const callerSockets = getUserSockets(callerUserId);
            callerSockets.forEach((sid) => {
                io.to(sid).emit("call:rejected", { by: userId, roomName });
            });
        });

        /** Cualquiera cuelga */
        socket.on("call:end", ({ toUserId: targetId, roomName }: any) => {
            const targetSockets = getUserSockets(targetId);
            targetSockets.forEach((sid) => {
                io.to(sid).emit("call:ended", { by: userId, roomName });
            });
        });

        /** Solicitud de upgrade voice→video */
        socket.on("call:upgrade_request", ({ toUserId: targetId, roomName }: any) => {
            const targetSockets = getUserSockets(targetId);
            targetSockets.forEach((sid) => {
                io.to(sid).emit("call:upgrade_request", { fromUserId: userId, roomName });
            });
        });

        // ── DESCONEXIÓN ───────────────────────────────────────────────────────
        socket.on("disconnect", async () => {
            console.log(`[Socket] 🔴 ${userId} desconectado (${socket.id})`);
            removeUserSocket(userId, socket.id);

            // Si no hay más sockets del usuario, marcarlo offline
            if (getUserSockets(userId).size === 0) {
                const lastSeen = new Date();
                await prisma.user.update({ where: { id: userId }, data: { isOnline: false, lastSeen } }).catch(() => {});
                await redis.del(`online:${userId}`);
                io.emit(`user:${userId}:status`, { userId, isOnline: false, lastSeen });
            }
        });
    });

    console.log("✅ Chat Gateway registrado en /ws/");
}
