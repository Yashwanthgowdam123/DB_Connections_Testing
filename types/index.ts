export type MonitoringFrequency = 'twice_weekly' | 'every_two_days' | 'daily';

export type HealthStatus =
  | 'healthy'
  | 'unreachable'
  | 'auth_failed'
  | 'permission_denied'
  | 'config_error'
  | 'possibly_paused'
  | 'unknown'
  | 'disabled'
  | 'pending';

export type ExecutionType = 'scheduled' | 'manual';

export type SchedulerRunStatus = 'running' | 'completed' | 'partial_failure' | 'failed';

export type ThemePreference = 'light' | 'dark' | 'system';

export interface SupabaseAccountDTO {
  id: string;
  linkedEmail: string;
  displayName: string;
  description: string;
  projectCount: number;
  healthyCount: number;
  attentionCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface SupabaseProjectDTO {
  id: string;
  accountId: string | null;
  accountEmail: string | null;
  accountDisplayName: string | null;
  name: string;
  projectUrl: string;
  description: string;
  hasAnonKey: boolean;
  hasServiceRoleKey: boolean;
  maskedAnonKey: string | null;
  maskedServiceRoleKey: string | null;
  useServiceRoleFallback: boolean;
  monitoringTable: string;
  monitoringFrequency: MonitoringFrequency;
  monitoringEnabled: boolean;
  isSystem: boolean;
  healthStatus: HealthStatus;
  lastResponseTimeMs: number | null;
  lastRecordCount: number | null;
  lastCheckedAt: string | null;
  lastSuccessfulAt: string | null;
  nextExpectedAt: string | null;
  lastErrorCode: string | null;
  lastErrorMessage: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface MonitoringLogDTO {
  id: string;
  projectId: string;
  projectName: string;
  accountEmail: string | null;
  isSystem: boolean;
  schedulerRunId: string | null;
  executionType: ExecutionType;
  startedAt: string;
  completedAt: string;
  executionDurationMs: number;
  responseTimeMs: number | null;
  recordCount: number | null;
  resultStatus: HealthStatus;
  errorCode: string | null;
  errorMessage: string | null;
  retryCount: number;
}

export interface SchedulerRunDTO {
  id: string;
  executionType: ExecutionType;
  status: SchedulerRunStatus;
  startedAt: string;
  completedAt: string | null;
  durationMs: number | null;
  projectsDue: number;
  projectsChecked: number;
  successfulChecks: number;
  failedChecks: number;
  errorSummary: string | null;
}

export interface AppSettingsDTO {
  adminEmail: string;
  defaultMonitoringFrequency: MonitoringFrequency;
  monitoringTimeoutMs: number;
  historyRetentionDays: number;
  timezone: string;
  monitoringRunTime: string;
  dailyReportTime: string;
  theme: ThemePreference;
  totpEnabled: boolean;
  recoveryCodesRemaining: number;
  updatedAt: string;
}

export interface SessionInfoDTO {
  configured: boolean;
  missingEnvVars: string[];
  authenticated: boolean;
  stage: 'unauthenticated' | 'otp_verified_pending_totp' | 'authenticated';
  adminEmail: string | null;
  totpEnabled: boolean;
  csrfToken: string | null;
  expiresAt: string | null;
  totpVerifiedAt: string | null;
}

export interface DashboardSummaryDTO {
  counts: {
    totalAccounts: number;
    totalProjects: number;
    healthyProjects: number;
    unreachableProjects: number;
    authFailedProjects: number;
    disabledProjects: number;
    attentionProjects: number;
    successfulChecks: number;
    failedChecks: number;
    totalRecordsObserved: number;
  };
  metrics: {
    averageResponseTimeMs: number | null;
    lastSuccessfulQueryAt: string | null;
    lastMonitoringExecutionAt: string | null;
    nextScheduledMonitoringAt: string | null;
    schedulerHealth: 'healthy' | 'degraded' | 'failing' | 'idle';
    schedulerHealthNote: string;
  };
  availabilityTrend: Array<{
    date: string;
    label: string;
    healthyRate: number;
    successful: number;
    failed: number;
    avgResponseMs: number | null;
  }>;
  recentExecutions: MonitoringLogDTO[];
  attentionProjects: SupabaseProjectDTO[];
  projectRecordCounts: SupabaseProjectDTO[];
  timezone: string;
}
