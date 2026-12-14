"use client";

import { ChevronRight } from "lucide-react";
import { useState } from "react";

import { UserDetailDrawer } from "@/components/admin/users/user-detail-drawer";
import type { AdminAccess } from "@/lib/admin-permissions";

type LedgerAccountProps = {
  access: AdminAccess;
  userId: string;
  nickname: string | null;
  email: string;
};

export function LedgerAccount({ access, userId, nickname, email }: LedgerAccountProps) {
  const [open, setOpen] = useState(false);
  const name = nickname?.trim() || email;
  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-label={`查看作者档案：${name === email ? email : `${name}（${email}）`}`}
        className="grid w-fit min-w-0 max-w-full gap-0.5 rounded text-left break-all hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#a34624]"
        onClick={() => setOpen(true)}
      >
        <span className="text-sm font-semibold text-[#a34624]">
          {name}<ChevronRight className="inline size-3.5" aria-hidden />
        </span>
        {name !== email ? <span>{email}</span> : null}
      </button>
      {open ? (
        <UserDetailDrawer access={access} userId={userId} userEmail={email} onClose={() => setOpen(false)} />
      ) : null}
    </>
  );
}
