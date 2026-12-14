export type JobStatus =
  | "queued"
  | "running"
  | "completed"
  | "failed"
  | "cancelled";

export interface Job {
  id: string;
  keyword: string;
  pages: number;
  status: JobStatus;
  progress: number;
  total: number;
  results_count: number;
  error: string | null;
  cancel_requested: number;
  sheet_id: string | null;
  sheet_gid: number | null;
  sheet_range: string | null;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
}

export interface ResultRow {
  id: number;
  job_id: string;
  url: string;
  username: string | null;
  display_name: string | null;
  followers: string | null;
  email: string | null;
  bio: string | null;
  status: "ok" | "error" | "skipped";
  source: "live" | "cache";
  synced: number;
  error: string | null;
  created_at: string;
}

export interface JobEvent {
  id: number;
  job_id: string;
  level: "info" | "warn" | "error" | "success";
  message: string;
  created_at: string;
}

export interface JobDetail {
  job: Job;
  results: ResultRow[];
  events: JobEvent[];
}

export interface SheetVerifyResult {
  spreadsheetId: string;
  gid: number | null;
  range: string;
  tab: string | null;
  serviceAccountEmail: string | null;
}

export interface AppConfig {
  sheetsConfigured: boolean;
  sheetIdConfigured: boolean;
  credentialsConfigured: boolean;
  serviceAccountEmail: string | null;
  instagramConfigured: boolean;
  defaultPages: number;
  maxPages: number;
  cacheTtlHours: number;
  workerEnabled: boolean;
  stats: {
    jobs: number;
    results: number;
    profiles: number;
    synced: number;
  };
}
