import "dotenv/config";

function required(key: string): string {
    const val = process.env[key];
    if (!val) throw new Error(`Missing required env var: ${key}`);
    return val;
}

export const config = {
    port: parseInt(process.env.PORT || "4000"),
    nodeEnv: process.env.NODE_ENV || "development",
    appUrl: process.env.APP_URL || "http://localhost:4000",
    clientUrl: process.env.CLIENT_URL || "http://localhost:3000",
    databaseUrl: required("DATABASE_URL"),
    redisUrl: process.env.REDIS_URL || "redis://localhost:6379",
    jwtSecret: process.env.JWT_SECRET || "dev-secret-change-in-production",
    jwtExpiresIn: process.env.JWT_EXPIRES_IN || "7d",
    sessionSecret: process.env.SESSION_SECRET || "dev-session-secret",
    s3: {
        endpoint: process.env.S3_ENDPOINT || "http://localhost:9000",
        accessKey: process.env.S3_ACCESS_KEY || "minioadmin",
        secretKey: process.env.S3_SECRET_KEY || "minioadmin",
        bucket: process.env.S3_BUCKET || "chat-media",
        region: process.env.S3_REGION || "us-east-1",
    },
    // LiveKit — servidor de llamadas de voz/video con calidad adaptativa
    // Recomendado: LiveKit Cloud (gratis hasta cierto tráfico)
    // https://cloud.livekit.io/
    livekit: {
        url: process.env.LIVEKIT_URL || "wss://your-project.livekit.cloud",
        apiKey: process.env.LIVEKIT_API_KEY || "",
        apiSecret: process.env.LIVEKIT_API_SECRET || "",
    },
    smtp: {
        host: process.env.SMTP_HOST || "localhost",
        port: parseInt(process.env.SMTP_PORT || "1025"),
        user: process.env.SMTP_USER || "",
        pass: process.env.SMTP_PASS || "",
        from: process.env.SMTP_FROM || "Chat <no-reply@local>",
    },
} as const;
