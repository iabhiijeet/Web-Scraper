import type { AppConfig, Job, JobDetail, SheetVerifyResult } from "./types";

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers || {}),
    },
    cache: "no-store",
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || `Request failed (${response.status})`);
  }
  return data as T;
}

export const api = {
  getConfig: () => request<{ config: AppConfig }>("/api/config"),
  verifySheet: (sheetUrl: string) =>
    request<SheetVerifyResult>("/api/sheets/verify", {
      method: "POST",
      body: JSON.stringify({ sheetUrl }),
    }),
  listJobs: () => request<{ jobs: Job[] }>("/api/jobs"),
  getJob: (id: string) => request<JobDetail>(`/api/jobs/${encodeURIComponent(id)}`),
  createJob: (keyword: string, pages: number, sheetUrl: string) =>
    request<{ job: Job }>("/api/jobs", {
      method: "POST",
      body: JSON.stringify({ keyword, pages, sheetUrl }),
    }),
  cancelJob: (id: string) =>
    request<{ job: Job }>(`/api/jobs/${encodeURIComponent(id)}`, {
      method: "DELETE",
    }),
};
