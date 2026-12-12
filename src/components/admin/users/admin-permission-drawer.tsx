"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";

import { Alert } from "@/components/ui/alert";
import {
  ADMIN_PERMISSION_LABELS,
  normalizeAdminPermissions,
  type AdminPermission,
} from "@/lib/admin-permissions";
import { cn } from "@/lib/utils";
import { useAdminToast } from "../hooks/use-admin-toast";
import { AdminDrawer } from "../ui/admin-drawer";
import type { AdminUserCardData } from "../user-admin-card";
import { PERMISSION_GROUPS, PERMISSION_HELP } from "./constants";

type AdminPermissionDrawerProps = {
  onClose: () => void;
  user: AdminUserCardData;
};

function permissionNames(keys: AdminPermission[]) {
  return keys.map((key) => ADMIN_PERMISSION_LABELS[key]).join("、");
}

export function AdminPermissionDrawer({ onClose, user }: AdminPermissionDrawerProps) {
  const router = useRouter();
  const toast = useAdminToast();
  const editing = user.role === "admin";
  const original = normalizeAdminPermissions(editing ? user.adminPermissions ?? [] : []);
  const [selected, setSelected] = useState(original);
  const [revoking, setRevoking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sending = useRef(false);

  const added = selected.filter((key) => !original.includes(key));
  const removed = original.filter((key) => !selected.includes(key));
  const dependsOnRead = selected.includes("users.ban") || selected.includes("users.credits");
  const changed = added.length > 0 || removed.length > 0;
  const canSave = changed && !user.banned && selected.length > 0;

  function toggle(key: AdminPermission) {
    setSelected((prev) => normalizeAdminPermissions(
      prev.includes(key) ? prev.filter((value) => value !== key) : [...prev, key],
    ));
    setError(null);
  }

  function confirmRevocation(next: boolean) {
    setError(null);
    setRevoking(next);
  }

  async function save() {
    if (sending.current || (!revoking && !canSave)) return;
    sending.current = true;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/admin/users/${user.id}/role`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          role: revoking ? "USER" : "ADMIN",
          permissions: revoking ? [] : selected,
          version: user.adminAccessVersion,
        }),
      });
      const result = (await response.json().catch(() => null)) as {
        data?: { user?: { id: string; role: string } };
        error?: string;
      } | null;
      if (!response.ok || result?.data?.user?.id !== user.id
        || result.data.user.role !== (revoking ? "USER" : "ADMIN")) {
        setError(result?.error || "未能保存权限，请刷新后重试。");
        if (response.status === 409) router.refresh();
        return;
      }
      toast.success(
        revoking ? "已撤销管理员" : editing ? "已更新管理员权限" : "已设为管理员",
        user.email,
      );
      onClose();
      router.refresh();
    } catch {
      setError("网络异常，未确认保存结果。请刷新后核对。");
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  return (
    <AdminDrawer
      open
      busy={busy}
      onClose={revoking ? () => confirmRevocation(false) : onClose}
      width="md"
      eyebrow="Administrator"
      title={revoking ? "撤销管理员身份？" : editing ? "编辑管理员权限" : "设为管理员"}
      description={user.email}
      footer={
        <div className="grid w-full min-w-0 gap-3">
          {error ? <Alert>{error}</Alert> : null}
          {!revoking && (
            <div role="status" aria-live="polite" className="max-h-24 overflow-y-auto text-xs leading-5 text-[var(--ink-soft)]">
              {selected.length === 0 ? "至少选择一项权限。清空勾选不会撤销管理员。" : `已选 ${selected.length} 项权限`}
              {added.length > 0 && <p className="text-emerald-800">新增：{permissionNames(added)}</p>}
              {removed.length > 0 && <p className="text-rose-700">移除：{permissionNames(removed)}</p>}
            </div>
          )}
          <div className="flex flex-wrap items-center justify-end gap-2 text-sm font-medium">
            {editing && !revoking && (
              <button
                type="button"
                className="mr-auto py-2 text-rose-700 hover:underline disabled:opacity-50"
                disabled={busy}
                onClick={() => confirmRevocation(true)}
              >
                撤销管理员
              </button>
            )}
            <button
              type="button"
              className="rounded-full border border-[var(--line)] bg-white px-4 py-2 text-[var(--ink)] disabled:opacity-50"
              disabled={busy}
              onClick={revoking ? () => confirmRevocation(false) : onClose}
            >
              {revoking ? "返回编辑" : "取消"}
            </button>
            <button
              type="button"
              className={cn(
                "rounded-full px-4 py-2 font-semibold text-white disabled:cursor-not-allowed disabled:opacity-45",
                revoking ? "bg-rose-700 hover:bg-rose-800" : "bg-[#b54722] hover:bg-[#9e3e1e]",
              )}
              disabled={busy || (!revoking && !canSave)}
              onClick={() => void save()}
            >
              {busy ? "提交中…" : revoking ? "确认撤销" : editing ? "保存权限" : "确认授权"}
            </button>
          </div>
        </div>
      }
    >
      {revoking ? (
        <Alert variant="warning" title="该账号将恢复为普通用户">
          已授予的管理权限将全部移除，账号、作品和积分不变。
        </Alert>
      ) : (
        <div className="grid gap-5">
          <p className="text-sm leading-relaxed text-[var(--ink-soft)]">
            {user.banned ? "账号已封禁，解封后才能编辑权限。仍可撤销管理员身份。" :
              "只授予工作需要的权限。管理员任命、删号、系统设置和密钥管理仅限最高管理员。"}
          </p>
          {PERMISSION_GROUPS.map((group) => (
            <fieldset key={group.label} disabled={busy || user.banned} className="min-w-0">
              <legend className="mb-2 text-sm font-semibold text-[var(--ink)]">{group.label}</legend>
              <div className="grid gap-2 sm:grid-cols-2">
                {group.keys.map((key) => {
                  const locked = key === "users.read" && dependsOnRead;
                  const checked = selected.includes(key);
                  return (
                    <label
                      key={key}
                      className={cn(
                        "flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 transition focus-within:ring-2 focus-within:ring-[#b54722]",
                        checked ? "border-[#d79878] bg-[#fff4ed]" : "border-[var(--line)] bg-white",
                        (locked || user.banned || busy) && "cursor-not-allowed",
                      )}
                    >
                      <input
                        type="checkbox"
                        className="mt-0.5 size-4 shrink-0 accent-[#b54722]"
                        checked={checked}
                        disabled={locked}
                        aria-label={ADMIN_PERMISSION_LABELS[key]}
                        onChange={() => toggle(key)}
                      />
                      <span>
                        <span className="block text-sm font-medium">{ADMIN_PERMISSION_LABELS[key]}</span>
                        <span className="mt-0.5 block text-xs leading-5 text-[var(--ink-soft)]">
                          {locked ? "封禁或调账需要查看用户，已自动选中。" : PERMISSION_HELP[key]}
                        </span>
                      </span>
                    </label>
                  );
                })}
              </div>
            </fieldset>
          ))}
        </div>
      )}
    </AdminDrawer>
  );
}
