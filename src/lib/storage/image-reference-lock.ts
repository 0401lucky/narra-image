import "server-only";

import type { Prisma } from "@prisma/client";

import history from "../../../contracts/media/v1/history.json";

/** Acquire before business row locks, including when managed writes are disabled. */
export async function lockImageReferenceEpoch(tx: Pick<Prisma.TransactionClient, "$executeRaw">): Promise<void> {
  // The gate also protects inputs whose exact URL has not been adopted yet.
  // Execute the void function without asking the pg adapter to decode a row.
  await tx.$executeRaw`SELECT image_lock_reference_epoch()`;
}

/**
 * For transactions that never mutate image references. Share the gate with
 * other readers, but wait for cascades (User → job → image) before locking
 * any business row. Never upgrade this lock to the writer epoch.
 */
export async function lockSharedImageReferenceEpoch(tx: Pick<Prisma.TransactionClient, "$executeRaw">): Promise<void> {
  const [namespace, key] = history.invariants.referenceEpochLock;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(${namespace}::int, ${key}::int)`;
}
