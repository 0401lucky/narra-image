import "server-only";

import { Prisma, type User } from "@prisma/client";

import { db } from "@/lib/db";
import { fromPrismaRole } from "@/lib/prisma-mappers";
import { getCurrentSession } from "@/lib/server/current-user";
import { mediaReference, resolveMediaReference, type MediaReference } from "@/lib/server/featured-media";

type HeaderRow = Pick<User, "id" | "nickname" | "credits" | "role"> & { avatar: MediaReference };

// Same session + active-account gate as getCurrentUserRecord, without
// fetching raw avatar bytes, email or permission fields on a public page.
export async function getFeaturedViewer() {
  const session = await getCurrentSession();
  if (!session) return null;
  const [user] = await db.$queryRaw<HeaderRow[]>(Prisma.sql`
    SELECT id, nickname, credits, role::text AS role,
      ${mediaReference(Prisma.sql`"avatarUrl"`)} AS avatar
    FROM "User" WHERE id = ${session.userId} AND "bannedAt" IS NULL
  `);
  if (!user) return null;

  return {
    id: user.id,
    nickname: user.nickname,
    credits: user.credits,
    role: fromPrismaRole(user.role),
    avatarUrl: resolveMediaReference(user.avatar, "/api/me/avatar"),
  };
}

// The JSON API only needs identity for likes and its cache boundary.
export async function getFeaturedViewerIdentity() {
  const session = await getCurrentSession();
  if (!session) return null;
  return db.user.findUnique({
    where: { id: session.userId, bannedAt: null },
    select: { id: true },
  });
}
