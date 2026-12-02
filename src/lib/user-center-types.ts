import type { UserRole } from "@/lib/types";

export type UserCenterCreditActivityKind =
  | "check_in"
  | "redeem"
  | "generation"
  | "refund";

export type SerializedCreditActivity = {
  id: string;
  kind: UserCenterCreditActivityKind;
  title: string;
  detail: string;
  delta: number;
  createdAt: string;
};

export type SerializedSavedProviderSummary = {
  id: string;
  label: string | null;
  baseUrl: string;
  model: string;
  modelsCount: number;
  updatedAt: string;
};

export type SerializedUserCenterStats = {
  worksTotal: number;
  worksFeatured: number;
  worksPending: number;
  videosTotal: number;
  canvasesTotal: number;
  activeApiKeys: number;
  likedWorksCount: number;
  totalCheckIns: number;
  totalCreditsSpent: number;
};

export type SerializedUserCenterData = {
  user: {
    id: string;
    email: string;
    nickname: string | null;
    avatarUrl: string | null;
    credits: number;
    role: UserRole;
    createdAt: string;
  };
  security: {
    oauthProvider: string | null;
    hasPassword: boolean;
    linuxdoEnabled: boolean;
  };
  checkInSummary: {
    checkedInToday: boolean;
    checkInReward: number;
  };
  stats: SerializedUserCenterStats;
  creditActivities: SerializedCreditActivity[];
  savedProvider: SerializedSavedProviderSummary | null;
};
