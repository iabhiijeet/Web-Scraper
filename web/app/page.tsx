"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "@/lib/api";
import type { AppConfig, Job, JobDetail } from "@/lib/types";

const ACTIVE_STATUSES = new Set(["queued", "running"]);

function formatTime(value: string | null) {
  if (!value) return "—";
  return new Date(value).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function timeAgo(value: string) {
  const seconds = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 1000));
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

function StatusBadge({ status }: { status: Job["status"] }) {
  return <span className={`badge badge-${status}`}>{status}</span>;
}

export default function Home() {
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<JobDetail | null>(null);
  const [keyword, setKeyword] = useState(
    "India's best food bloggers site:instagram.com",
  );
  const [pages, setPages] = useState(5);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const refreshJobs = useCallback(async () => {
    try {
      const data = await api.listJobs();
      setJobs(data.jobs);
      return data.jobs;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load jobs");
      return [];
    }
  }, []);

  useEffect(() => {
    api
      .getConfig()
      .then((data) => setConfig(data.config))
      .catch((err) =>
        setError(err instanceof Error ? err.message : "Could not load config"),
      );
    refreshJobs().then((loaded) => {
      if (loaded.length) setSelectedId((current) => current || loaded[0].id);
    });
  }, [refreshJobs]);

  useEffect(() => {
    const interval = setInterval(() => {
      refreshJobs().then((loaded) => {
        setSelectedId((current) => current || loaded[0]?.id || null);
      });
    }, 5000);
    return () => clearInterval(interval);
  }, [refreshJobs]);

  useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      return;
    }
    let disposed = false;
    api
      .getJob(selectedId)
      .then((data) => {
        if (!disposed) setDetail(data);
      })
      .catch((err) => {
        if (!disposed)
          setError(err instanceof Error ? err.message : "Could not load job");
      });

    const source = new EventSource(`/api/jobs/${encodeURIComponent(selectedId)}/stream`);
    source.addEventListener("snapshot", (event) => {
      if (disposed) return;
      try {
        const payload = JSON.parse((event as MessageEvent).data) as JobDetail;
        setDetail(payload);
        setJobs((current) =>
          current.map((job) => (job.id === payload.job.id ? payload.job : job)),
        );
      } catch {
        // Ignore malformed frames; the next snapshot will fix state.
      }
    });

    return () => {
      disposed = true;
      source.close();
    };
  }, [selectedId]);

  const stats = useMemo(() => {
    const results = detail?.results || [];
    return {
      total: results.length,
      emails: results.filter(
        (row) => row.email && row.email !== "Not found",
      ).length,
      synced: results.filter((row) => row.synced).length,
      errors: results.filter((row) => row.status === "error").length,
    };
  }, [detail]);

  async function startJob() {
    setStarting(true);
    setError(null);
    setNotice(null);
    try {
      const data = await api.createJob(keyword, pages);
      setSelectedId(data.job.id);
      setDetail(null);
      await refreshJobs();
      setNotice("Job queued. You can follow its progress live.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not queue job");
    } finally {
      setStarting(false);
    }
  }

  async function cancelJob() {
    if (!selectedId) return;
    try {
      await api.cancelJob(selectedId);
      await refreshJobs();
      setNotice("Cancellation requested.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not cancel job");
    }
  }

  async function selectJob(id: string) {
    setSelectedId(id);
    setError(null);
  }

  const job = detail?.job || jobs.find((item) => item.id === selectedId) || null;
  const canCancel = job ? ACTIVE_STATUSES.has(job.status) : false;

  return (
    <main className="shell">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark">IR</span>
          <div>
            <h1>Influence Radar</h1>
            <p>Discover Instagram creators and sync them to Google Sheets</p>
          </div>
        </div>
        <div className="topbar-right">
          <span className={`config-pill ${config?.sheetsConfigured ? "good" : "warn"}`}>
            <span className="dot" />
            {config?.sheetsConfigured ? "Sheets connected" : "Sheets not configured"}
          </span>
          <span className="config-pill muted">
            {config?.stats?.results ?? 0} profiles in history
          </span>
        </div>
      </header>

      {!config?.sheetsConfigured && (
        <div className="banner">
          <strong>Setup needed.</strong> Copy <code>.env.example</code> to{" "}
          <code>.env</code>, add your spreadsheet ID and service-account path, then
          restart the API. Jobs still run, but results will only be stored locally.
        </div>
      )}
      {error && <div className="banner error">{error}</div>}
      {notice && <div className="banner success">{notice}</div>}

      <div className="layout">
        <aside className="sidebar">
          <section className="card form-card">
            <h2>New scrape job</h2>
            <p className="muted-text">
              Google results are filtered to Instagram profiles, then each profile is
              visited for followers and email.
            </p>

            <label htmlFor="keyword">Search keyword</label>
            <textarea
              id="keyword"
              rows={3}
              value={keyword}
              onChange={(event) => setKeyword(event.target.value)}
              placeholder="e.g. India's best food bloggers site:instagram.com"
            />

            <div className="range-label">
              <label htmlFor="pages">Google result pages</label>
              <span>{pages}</span>
            </div>
            <input
              id="pages"
              type="range"
              min={1}
              max={config?.maxPages || 10}
              value={pages}
              onChange={(event) => setPages(Number(event.target.value))}
            />
            <p className="hint">
              More pages = more profiles. Cached profiles are skipped automatically
              for {config?.cacheTtlHours ?? 72} hours.
            </p>

            <button
              className="primary-button"
              onClick={startJob}
              disabled={starting || keyword.trim().length < 2}
            >
              {starting ? "Queuing…" : "Start scrape"}
              <span aria-hidden="true">→</span>
            </button>
          </section>

          <section className="card jobs-card">
            <div className="section-heading">
              <h2>Jobs</h2>
              <span className="count">{jobs.length}</span>
            </div>
            {jobs.length === 0 ? (
              <p className="empty">No jobs yet. Start one above.</p>
            ) : (
              <ul className="job-list">
                {jobs.map((item) => (
                  <li key={item.id}>
                    <button
                      className={`job-item ${item.id === selectedId ? "active" : ""}`}
                      onClick={() => selectJob(item.id)}
                    >
                      <div className="job-item-top">
                        <span className="job-keyword">{item.keyword}</span>
                        <StatusBadge status={item.status} />
                      </div>
                      <div className="job-meta">
                        <span>{timeAgo(item.created_at)}</span>
                        <span>{item.results_count} results</span>
                      </div>
                      {ACTIVE_STATUSES.has(item.status) && (
                        <div className="progress-track">
                          <div
                            className="progress-fill"
                            style={{ width: `${Math.min(100, item.progress)}%` }}
                          />
                        </div>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </aside>

        <section className="content">
          {!job ? (
            <div className="card empty-state">
              <div className="empty-icon">◎</div>
              <h2>Select or start a job</h2>
              <p>Job progress, results and activity will appear here.</p>
            </div>
          ) : (
            <>
              <div className="card detail-header">
                <div>
                  <div className="detail-title-row">
                    <h2>{job.keyword}</h2>
                    <StatusBadge status={job.status} />
                  </div>
                  <p className="muted-text">
                    {job.pages} page(s) · created {formatTime(job.created_at)} ·
                    finished {formatTime(job.finished_at)}
                  </p>
                  {job.error && <p className="error-text">{job.error}</p>}
                </div>
                <div className="detail-actions">
                  {canCancel && (
                    <button className="ghost-button danger" onClick={cancelJob}>
                      Cancel
                    </button>
                  )}
                </div>
              </div>

              {ACTIVE_STATUSES.has(job.status) && (
                <div className="card live-progress">
                  <div className="live-label">
                    <span className="pulse" />
                    Live progress — {job.progress}% · {job.results_count} of{" "}
                    {job.total || "?"} profiles
                  </div>
                  <div className="progress-track large">
                    <div
                      className="progress-fill"
                      style={{ width: `${Math.min(100, job.progress)}%` }}
                    />
                  </div>
                </div>
              )}

              <div className="stat-grid">
                <div className="stat-card">
                  <span className="stat-value">{stats.total}</span>
                  <span className="stat-label">Profiles found</span>
                </div>
                <div className="stat-card accent">
                  <span className="stat-value">{stats.emails}</span>
                  <span className="stat-label">Emails discovered</span>
                </div>
                <div className="stat-card">
                  <span className="stat-value">{stats.synced}</span>
                  <span className="stat-label">Synced to Sheets</span>
                </div>
                <div className="stat-card">
                  <span className="stat-value">{stats.errors}</span>
                  <span className="stat-label">Failed profiles</span>
                </div>
              </div>

              <div className="card table-card">
                <div className="section-heading">
                  <h2>Results</h2>
                  <span className="count">{stats.total}</span>
                </div>
                {stats.total === 0 ? (
                  <p className="empty">Waiting for results…</p>
                ) : (
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>Profile</th>
                          <th>Followers</th>
                          <th>Email</th>
                          <th>Source</th>
                          <th>Sheet</th>
                        </tr>
                      </thead>
                      <tbody>
                        {detail?.results.map((row) => (
                          <tr key={row.id} className={row.status === "error" ? "row-error" : ""}>
                            <td>
                              <a href={row.url} target="_blank" rel="noreferrer">
                                @{row.username || "unknown"}
                              </a>
                              {row.display_name && (
                                <span className="subtext">{row.display_name}</span>
                              )}
                              {row.error && (
                                <span className="subtext error-text">{row.error}</span>
                              )}
                            </td>
                            <td>{row.followers || "—"}</td>
                            <td>
                              {row.email && row.email !== "Not found" ? (
                                <a href={`mailto:${row.email}`}>{row.email}</a>
                              ) : (
                                <span className="muted-text">—</span>
                              )}
                            </td>
                            <td>
                              <span className={`tag tag-${row.source}`}>
                                {row.source}
                              </span>
                            </td>
                            <td>
                              <span
                                className={`tag ${row.synced ? "tag-synced" : "tag-pending"}`}
                              >
                                {row.synced ? "synced" : "pending"}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              <div className="card activity-card">
                <div className="section-heading">
                  <h2>Activity</h2>
                </div>
                {detail?.events.length ? (
                  <ul className="event-list">
                    {detail.events.map((event) => (
                      <li key={event.id} className={`event event-${event.level}`}>
                        <span className="event-time">
                          {new Date(event.created_at).toLocaleTimeString()}
                        </span>
                        <span>{event.message}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="empty">No activity yet.</p>
                )}
              </div>
            </>
          )}
        </section>
      </div>
    </main>
  );
}
