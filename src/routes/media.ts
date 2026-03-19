import { Router } from "express";
import multer from "multer";
import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";
import { v4 as uuidv4 } from "uuid";
import sharp from "sharp";
import { requireAuth, type AuthRequest } from "../middleware/auth";
import { config } from "../config";
import { prisma } from "../main";

export const mediaRouter = Router();
mediaRouter.use(requireAuth);

const s3 = new S3Client({
    endpoint: config.s3.endpoint,
    credentials: { accessKeyId: config.s3.accessKey, secretAccessKey: config.s3.secretKey },
    region: config.s3.region,
    forcePathStyle: true, // necesario para MinIO
});

const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 50 * 1024 * 1024 }, // 50 MB
    fileFilter: (_req, file, cb) => {
        const allowed = ["image/", "audio/", "video/", "application/pdf", "application/"];
        if (allowed.some((t) => file.mimetype.startsWith(t))) cb(null, true);
        else cb(new Error("Tipo de archivo no permitido"));
    },
});

// ── POST /api/media/upload ───────────────────────────────────────────────────
mediaRouter.post("/upload", upload.single("file"), async (req: AuthRequest, res) => {
    try {
        if (!req.file) return res.status(400).json({ error: "No se recibió ningún archivo" });

        let buffer = req.file.buffer;
        let mimeType = req.file.mimetype;
        const ext = req.file.originalname.split(".").pop() || "bin";
        const key = `${req.userId}/${uuidv4()}.${ext}`;

        // Comprimir imágenes antes de subir
        if (mimeType.startsWith("image/") && !mimeType.includes("gif")) {
            buffer = await sharp(buffer)
                .resize(1920, 1920, { fit: "inside", withoutEnlargement: true })
                .jpeg({ quality: 85 })
                .toBuffer();
            mimeType = "image/jpeg";
        }

        // Subir a S3/MinIO
        await s3.send(new PutObjectCommand({
            Bucket: config.s3.bucket,
            Key: key,
            Body: buffer,
            ContentType: mimeType,
        }));

        // URL pública
        const url = `${config.s3.endpoint}/${config.s3.bucket}/${key}`;

        // Si es foto de perfil, actualizar avatar del usuario
        if (req.query.type === "avatar") {
            await prisma.user.update({
                where: { id: req.userId },
                data: { avatar: url },
            });
        }

        res.json({ url, mimeType, size: buffer.length });
    } catch (err: any) {
        res.status(500).json({ error: err.message || "Error al subir archivo" });
    }
});
