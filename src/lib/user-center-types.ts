import type { UserRole } from "@/lib/types";

export type UserCenterCreditActivityKind =
  | "check_in"
  | "creator_reward"
  | "creator_reversal"
  | "redeem"
  | "generation"
  | "refund";

export type SerializedCreditActivity = {
  id: string;
  kind: UserCenterCreditActivityKind;
  title: string;
  detail: string;
  delta: number;
  workId?: string | null;
  createdAt: string;
};

export type CreatorPage<T> = {
  items: T[];
  next: { before: string; id: string } | null;
};

export type CreatorMilestoneProgress = {
  workId: string;
  validLikes: number;
  next: { threshold: number; credits: number } | null;
};

export type SerializedCreatorSummary = {
  today: { earned: number; reversed: number };
  total: { earned: number; reversed: number };
  paused: boolean;
  dailyLimit: number | null;
  contributionLimit: number | null;
  rules: {
    label: string;
    credits: number;
    description: string;
    todayCount: number;
    dailyLimit: number | null;
    workLimit: number | null;
    firstPublished: boolean | null;
    threshold: number | null;
    endsAt: string | null;
  }[];
  milestones: CreatorPage<CreatorMilestoneProgress> | null;
  history: CreatorPage<SerializedCreditActivity>;
};

export type CreatorPublicationHint = {
  hidden: CreatorSubmissionReward[];
  shared: CreatorSubmissionReward[];
  remaining: number;
};

export type CreatorSubmissionReward = {
  label: string;
  credits: number;
  dailyLimit: number | null;
  requiresPrompt: boolean;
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
  creator: SerializedCreatorSummary | null;
  savedProvider: SerializedSavedProviderSummary | null;
};
