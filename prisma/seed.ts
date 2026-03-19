import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";

const prisma = new PrismaClient();

async function main() {
    console.log("🌱 Seeding database...");

    const adminEmail = process.env.ADMIN_EMAIL || "admin@local";
    const adminPassword = process.env.ADMIN_PASSWORD || "ChangeMe123!";

    // Crear admin
    const passwordHash = await bcrypt.hash(adminPassword, 12);
    const admin = await prisma.user.upsert({
        where: { email: adminEmail },
        update: {},
        create: {
            email: adminEmail,
            alias: "admin",
            name: "Administrador",
            passwordHash,
            role: "ADMIN",
        },
    });

    console.log(`✅ Admin creado: ${admin.email} (alias: @${admin.alias})`);
    console.log(`   Password: ${adminPassword}`);
    console.log("\n✅ Seed completado.");
}

main()
    .catch((e) => { console.error(e); process.exit(1); })
    .finally(() => prisma.$disconnect());
