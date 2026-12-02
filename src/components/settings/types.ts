export type {
  SerializedCreditActivity,
  SerializedSavedProviderSummary,
  SerializedUserCenterData,
  SerializedUserCenterStats,
  UserCenterCreditActivityKind,
} from "@/lib/user-center-types";

export type SettingsTab = "profile" | "credits" | "security" | "workspace";

export type SettingsQueryNotice = {
  hint: "linked" | "error";
  message: string;
};
