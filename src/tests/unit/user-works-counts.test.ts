import { ShowcaseStatus } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";

const { groupBy } = vi.hoisted(() => ({ groupBy: vi.fn() }));
vi.mock("@/lib/db", () => ({ db: { generationImage: { groupBy } } }));

import { getUserWorksCounts } from "@/lib/server/works";

describe("我的作品统计", () => {
  it("空账户无需独立总数查询", async () => {
    groupBy.mockResolvedValueOnce([]);
    expect(await getUserWorksCounts("empty")).toEqual({ total: 0, pending: 0, featured: 0 });
  });

  it("只统计当前用户，私密和下架申请均计入总数", async () => {
    groupBy.mockResolvedValueOnce([
      { showcaseStatus: ShowcaseStatus.PRIVATE, _count: { _all: 6 } },
      { showcaseStatus: ShowcaseStatus.PENDING, _count: { _all: 2 } },
      { showcaseStatus: ShowcaseStatus.FEATURED, _count: { _all: 3 } },
      { showcaseStatus: ShowcaseStatus.TAKEDOWN_PENDING, _count: { _all: 1 } },
    ]);
    expect(await getUserWorksCounts("alice")).toEqual({ total: 12, pending: 2, featured: 3 });
    expect(groupBy).toHaveBeenLastCalledWith({
      by: ["showcaseStatus"],
      where: { job: { userId: "alice" } },
      _count: { _all: true },
    });
  });
});
