"use client";

import { useState } from "react";

import type { GenerationsFilterState } from "./filter-url";
import { GenerationDiagnosticDrawer } from "./generation-diagnostic-drawer";
import {
  GenerationUsageLogTable,
  type GenerationAdminJob,
} from "./generation-usage-log-table";

type GenerationsBoardProps = {
  canAdjustCredits: boolean;
  failedCount?: number;
  filters?: GenerationsFilterState;
  jobs: GenerationAdminJob[];
};

export function GenerationsBoard({
  canAdjustCredits,
  failedCount,
  filters,
  jobs,
}: GenerationsBoardProps) {
  const [inspectJobId, setInspectJobId] = useState<string | null>(null);

  return (
    <>
      <GenerationUsageLogTable
        failedCount={failedCount}
        filters={filters}
        jobs={jobs}
        onInspectJob={(job) => setInspectJobId(job.id)}
      />

      <GenerationDiagnosticDrawer
        canAdjustCredits={canAdjustCredits}
        jobId={inspectJobId}
        onClose={() => setInspectJobId(null)}
      />
    </>
  );
}
