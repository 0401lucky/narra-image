import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { parseDatabaseIdentity } from "./lib/migration-safety.mjs";

async function main() {
  const [flag, userId, ...extras] = process.argv.slice(2);
  if (flag !== "--user-id" || !userId?.trim() || extras.length) {
    console.error("用法：node scripts/init-admin-owner.mjs --user-id <现有管理员 ID>");
    return 2;
  }

  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    console.error("请先显式设置目标 DATABASE_URL。");
    return 2;
  }
  const { schema } = parseDatabaseIdentity(connectionString);
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString }, { schema }) });
  try {
    const result = await db.$transaction(async (tx) => {
      const current = await tx.user.findFirst({
        where: { isSuperAdmin: true },
        select: { id: true },
      });
      if (current) return current.id === userId ? "unchanged" : "conflict";

      const target = await tx.user.update({
        where: { id: userId, role: "ADMIN", bannedAt: null, isSuperAdmin: false },
        data: { isSuperAdmin: true, adminAccessVersion: { increment: 1 } },
        select: { adminPermissions: true, adminAccessVersion: true },
      });
      await tx.adminAccessLog.create({
        data: {
          action: "INITIALIZE_OWNER",
          targetId: userId,
          previousRole: "ADMIN",
          newRole: "ADMIN",
          previousPermissions: target.adminPermissions,
          newPermissions: target.adminPermissions,
          accessVersion: target.adminAccessVersion,
        },
      });
      return "created";
    });

    if (result === "conflict") {
      console.error("已存在其他最高管理员，拒绝替换。");
      return 1;
    }
    console.log(result === "unchanged" ? "该账号已是最高管理员，未修改。" : "最高管理员已初始化。");
    return 0;
  } finally {
    await db.$disconnect();
  }
}

main().then((status) => {
  process.exitCode = status;
}).catch(() => {
  console.error("初始化失败，请核对目标数据库、迁移状态及未封禁的管理员 ID。");
  process.exitCode = 1;
});
