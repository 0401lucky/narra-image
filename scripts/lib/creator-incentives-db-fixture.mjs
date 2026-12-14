import assert from "node:assert/strict";

export const creatorLegacySeed = `
  INSERT INTO "User" (id, email, credits, "updatedAt") VALUES
    ('creator_legacy_author', 'creator-legacy-author@example.test', 123, CURRENT_TIMESTAMP),
    ('creator_legacy_actor', 'creator-legacy-actor@example.test', 321, CURRENT_TIMESTAMP);
  INSERT INTO "BenefitConfig" (id, scope, "checkInReward", "autoApproveShowcase", "updatedAt")
    VALUES ('creator_legacy_benefits', 'default', 77, TRUE, CURRENT_TIMESTAMP);
  INSERT INTO "CheckInRecord" (id, "userId", "dateKey", "rewardCredits")
    VALUES ('creator_legacy_checkin', 'creator_legacy_author', '2026-12-13', 77);
  INSERT INTO "GenerationJob" (id, "userId", "providerMode", model, prompt, size, count, status, "updatedAt")
    VALUES ('creator_legacy_job', 'creator_legacy_author', 'BUILT_IN', 'fixture', 'never copied', 'auto', 1, 'SUCCEEDED', CURRENT_TIMESTAMP);
  INSERT INTO "GenerationImage" (id, "jobId", url, "showcaseStatus", "featuredAt", "showPromptPublic")
    VALUES
      ('creator_old_live', 'creator_legacy_job', 'https://fixture.invalid/live.png', 'FEATURED', '2026-12-10', TRUE),
      ('creator_old_takedown', 'creator_legacy_job', 'https://fixture.invalid/takedown.png', 'TAKEDOWN_PENDING', '2026-12-11', FALSE),
      ('creator_old_liked_private', 'creator_legacy_job', 'https://fixture.invalid/liked.png', 'PRIVATE', NULL, FALSE),
      ('creator_old_pending', 'creator_legacy_job', 'https://fixture.invalid/pending.png', 'PENDING', NULL, TRUE),
      ('creator_old_unproven', 'creator_legacy_job', 'https://fixture.invalid/unproven.png', 'PRIVATE', NULL, FALSE);
  INSERT INTO "GeneratedVideo" (id, "jobId", url)
    VALUES ('creator_legacy_video', 'creator_legacy_job', 'https://fixture.invalid/video.mp4');
  INSERT INTO "WorkLike" (id, "workId", "videoId", "userId", "createdAt")
    VALUES
      ('creator_legacy_like', 'creator_old_liked_private', 'creator_legacy_video', 'creator_legacy_actor', '2026-12-12 16:05:00'),
      ('creator_legacy_video_only', NULL, 'creator_legacy_video', 'creator_legacy_author', '2026-12-12 16:06:00');

`;

export const creatorLegacyProjection = `
  SELECT json_build_object(
    'users', (SELECT json_agg(credits ORDER BY id) FROM "User" WHERE id LIKE 'creator_legacy_%'),
    'benefits', (SELECT json_build_array("checkInReward", "autoApproveShowcase") FROM "BenefitConfig" WHERE scope = 'default'),
    'checkIn', (SELECT "rewardCredits" FROM "CheckInRecord" WHERE id = 'creator_legacy_checkin'),
    'publications', (SELECT json_agg(json_build_array("workId", "promptShared", legacy) ORDER BY "workId") FROM "CreatorPublication"),
    'firstPublication', (SELECT "workId" FROM "CreatorFirstPublication" WHERE "authorId" = 'creator_legacy_author'),
    'likes', (SELECT json_agg(json_build_array("workId", "dateKey", valid, legacy) ORDER BY "workId") FROM "CreatorLike"),
    'ledger', (SELECT count(*) FROM "CreatorLedger"),
    'milestones', (SELECT count(*) FROM "CreatorMilestone"),
    'configs', (SELECT count(*) FROM "CreatorConfig")
  ) AS result;`;

export function assertCreatorLegacyProjection(result) {
  assert.deepEqual(result, {
    users: [321, 123],
    benefits: [77, true],
    checkIn: 77,
    publications: [
      ["creator_old_liked_private", false, true],
      ["creator_old_live", false, true],
      ["creator_old_takedown", false, true],
    ],
    firstPublication: "creator_old_live",
    likes: [["creator_old_liked_private", "2026-12-13", false, true]],
    ledger: 0,
    milestones: 0,
    configs: 0,
  });
}
