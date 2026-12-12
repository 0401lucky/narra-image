import { Role } from "@prisma/client";

import { createPrismaClient } from "./create-prisma-client";

const prisma = createPrismaClient({
  connectionString: process.env.DATABASE_URL || "",
});

async function main() {
  const bootstrapInviteCode = process.env.BOOTSTRAP_INVITE_CODE?.trim();

  await prisma.benefitConfig.upsert({
    where: { scope: "default" },
    update: {},
    create: {
      checkInReward: 50,
      scope: "default",
    },
  });

  if (bootstrapInviteCode) {
    await prisma.inviteCode.upsert({
      where: { code: bootstrapInviteCode },
      update: {},
      create: {
        code: bootstrapInviteCode,
        note: "初始管理员邀请码",
      },
    });
  }

  const bootstrapAdminEmail = process.env.BOOTSTRAP_ADMIN_EMAIL?.trim();
  const bootstrapAdminPasswordHash =
    process.env.BOOTSTRAP_ADMIN_PASSWORD_HASH?.trim();

  if (bootstrapAdminEmail && bootstrapAdminPasswordHash) {
    const email = bootstrapAdminEmail.toLowerCase();
    await prisma.$transaction(async (tx) => {
      // An existing account cannot prove ownership through an email match.
      // A repeat seed must never promote it or restore a revoked grant.
      const existing = await tx.user.findFirst({
        where: { OR: [{ role: Role.ADMIN }, { email }] },
        select: { id: true },
      });
      if (existing) return;
      const owner = await tx.user.create({
        data: {
          credits: 500,
          email,
          passwordHash: bootstrapAdminPasswordHash,
          role: Role.ADMIN,
          isSuperAdmin: true,
        },
        select: { id: true, adminAccessVersion: true },
      });
      await tx.adminAccessLog.create({
        data: {
          targetId: owner.id, action: "INITIALIZE_OWNER",
          newRole: Role.ADMIN, accessVersion: owner.adminAccessVersion,
        },
      });
    });
  }
}

main()
  .then(async () => {
    await prisma.$disconnect();
  })
  .catch(async (error) => {
    console.error(error);
    await prisma.$disconnect();
    process.exit(1);
  });
