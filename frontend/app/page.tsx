"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AnimatePresence,
  animate,
  motion,
  useMotionValue,
  useReducedMotion,
  useScroll,
  useSpring,
  useTransform,
  type Variants,
} from "motion/react";
import {
  ArrowRight,
  Check,
  CircleCheck,
  CircleX,
  Clock3,
  Copy,
  ExternalLink,
  FileSpreadsheet,
  Info,
  Layers,
  LoaderCircle,
  Mail,
  Radar,
  Search,
  ShieldCheck,
  Sparkles,
  TriangleAlert,
  Users,
  X,
  Zap,
} from "lucide-react";

import { api } from "@/lib/api";
import type {
  AppConfig,
  Job,
  JobDetail,
  SheetVerifyResult,
} from "@/lib/types";
import { cn } from "@/lib/utils";
import { ModeToggle } from "@/components/mode-toggle";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { Slider } from "@/components/ui/slider";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";

const ACTIVE_STATUSES = new Set(["queued", "running"]);

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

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

const SHEET_ID_RE = /^[A-Za-z0-9_-]{20,}$/;

/**
 * Mirrors the backend parseSheetRef so the form can validate (and detect)
 * a user's own Sheet link before a job is queued.
 */
function parseSheetLink(
  value: string,
): { spreadsheetId: string; gid: number | null } | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (SHEET_ID_RE.test(trimmed)) {
    return { spreadsheetId: trimmed, gid: null };
  }
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
  } catch {
    return null;
  }
  if (!/(^|\.)docs\.google\.com$/i.test(url.hostname)) return null;
  const match = url.pathname.match(/\/spreadsheets\/d\/([A-Za-z0-9_-]+)/);
  if (!match || !SHEET_ID_RE.test(match[1])) return null;
  const hashGid = url.hash.match(/gid=(\d+)/);
  const gidRaw = url.searchParams.get("gid") || (hashGid ? hashGid[1] : null);
  return {
    spreadsheetId: match[1],
    gid: gidRaw && /^\d+$/.test(gidRaw) ? Number(gidRaw) : null,
  };
}

/** Tab title from a stored append range like `'Bob''s Leads'!A1`. */
function tabFromRange(range: string | null) {
  if (!range) return null;
  const quoted = range.match(/^'((?:[^']|'')+)'!/);
  if (quoted) return quoted[1].replace(/''/g, "'");
  const plain = range.match(/^([^!]+)!/);
  return plain ? plain[1] : null;
}

function shortSheetId(id: string) {
  return id.length > 14 ? `${id.slice(0, 8)}…${id.slice(-4)}` : id;
}

const STATUS_VARIANT: Record<
  Job["status"],
  "warning" | "info" | "success" | "destructive" | "secondary"
> = {
  queued: "warning",
  running: "info",
  completed: "success",
  failed: "destructive",
  cancelled: "secondary",
};

function StatusBadge({ status }: { status: Job["status"] }) {
  return (
    <Badge variant={STATUS_VARIANT[status]} className="gap-1.5 capitalize">
      {status === "running" && (
        <span className="relative flex size-1.5">
          <span className="absolute inline-flex size-full animate-ping rounded-full bg-current opacity-70" />
          <span className="relative inline-flex size-1.5 rounded-full bg-current" />
        </span>
      )}
      {status}
    </Badge>
  );
}

/** Counts up (or down) to `value` whenever it changes. */
function AnimatedNumber({
  value,
  className,
}: {
  value: number;
  className?: string;
}) {
  const [display, setDisplay] = useState(0);
  const fromRef = useRef(0);

  useEffect(() => {
    const from = fromRef.current;
    if (from === value) {
      setDisplay(value);
      return;
    }
    const controls = animate(from, value, {
      duration: 0.7,
      ease: [0.22, 1, 0.36, 1],
      onUpdate: (v) => setDisplay(Math.round(v)),
      onComplete: () => {
        fromRef.current = value;
      },
    });
    return () => {
      fromRef.current = value;
      controls.stop();
    };
  }, [value]);

  return <span className={className}>{display.toLocaleString()}</span>;
}

const fadeUp: Variants = {
  hidden: { opacity: 0, y: 24 },
  show: (delay: number = 0) => ({
    opacity: 1,
    y: 0,
    transition: { duration: 0.55, delay, ease: "easeOut" },
  }),
};

function Reveal({
  children,
  delay = 0,
  className,
}: {
  children: React.ReactNode;
  delay?: number;
  className?: string;
}) {
  return (
    <motion.div
      className={className}
      variants={fadeUp}
      custom={delay}
      initial="hidden"
      whileInView="show"
      viewport={{ once: true, margin: "-60px" }}
    >
      {children}
    </motion.div>
  );
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

export default function Home() {
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<JobDetail | null>(null);
  const [keyword, setKeyword] = useState(
    "India's best food bloggers site:instagram.com",
  );
  const [sheetUrl, setSheetUrl] = useState("");
  const [pages, setPages] = useState(5);
  const [starting, setStarting] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [verifyResult, setVerifyResult] = useState<SheetVerifyResult | null>(null);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const sheetHydratedRef = useRef(false);

  const reduceMotion = useReducedMotion();

  /* Cursor-following glow + scroll progress + hero parallax */
  const mouseX = useMotionValue(-600);
  const mouseY = useMotionValue(-600);
  const glowX = useSpring(mouseX, { stiffness: 55, damping: 20, mass: 0.6 });
  const glowY = useSpring(mouseY, { stiffness: 55, damping: 20, mass: 0.6 });

  const { scrollYProgress, scrollY } = useScroll();
  const scrollBarScaleX = useSpring(scrollYProgress, {
    stiffness: 120,
    damping: 28,
    mass: 0.4,
  });
  const heroBlobY = useTransform(scrollY, [0, 600], [0, 140]);

  useEffect(() => {
    if (reduceMotion) return;
    const onMove = (event: MouseEvent) => {
      mouseX.set(event.clientX - 320);
      mouseY.set(event.clientY - 320);
    };
    window.addEventListener("mousemove", onMove, { passive: true });
    return () => window.removeEventListener("mousemove", onMove);
  }, [mouseX, mouseY, reduceMotion]);

  useEffect(() => {
    const saved = window.localStorage.getItem("influence-radar:sheet-url");
    if (saved) setSheetUrl(saved);
    sheetHydratedRef.current = true;
  }, []);

  // Remember each user's own Sheet link in this browser so they don't have
  // to paste it again for every job. Cleared when the field is emptied.
  useEffect(() => {
    if (!sheetHydratedRef.current) return;
    if (parseSheetLink(sheetUrl)) {
      window.localStorage.setItem("influence-radar:sheet-url", sheetUrl.trim());
    } else if (!sheetUrl.trim()) {
      window.localStorage.removeItem("influence-radar:sheet-url");
    }
  }, [sheetUrl]);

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

  const sheetInfo = useMemo(() => parseSheetLink(sheetUrl), [sheetUrl]);
  const sheetInvalid = sheetUrl.trim().length > 0 && !sheetInfo;

  function clearSheet() {
    setSheetUrl("");
    setVerifyResult(null);
    setVerifyError(null);
    window.localStorage.removeItem("influence-radar:sheet-url");
  }

  async function verifySheetAccess() {
    if (!sheetInfo || verifying) return;
    setVerifying(true);
    setVerifyError(null);
    setVerifyResult(null);
    try {
      setVerifyResult(await api.verifySheet(sheetUrl.trim()));
    } catch (err) {
      setVerifyError(
        err instanceof Error ? err.message : "Could not verify that sheet",
      );
    } finally {
      setVerifying(false);
    }
  }

  async function startJob() {
    const target = sheetUrl.trim();
    if (!target) {
      setError("Paste your Google Sheet link first.");
      return;
    }
    if (!parseSheetLink(target)) {
      setError(
        "Paste a valid Google Sheets link (docs.google.com/spreadsheets/d/...) or spreadsheet ID.",
      );
      return;
    }

    setStarting(true);
    setError(null);
    setNotice(null);
    try {
      const data = await api.createJob(keyword, pages, target);
      window.localStorage.setItem("influence-radar:sheet-url", target);
      setSelectedId(data.job.id);
      setDetail(null);
      await refreshJobs();
      setNotice("Job queued. Results will be appended to your sheet live.");
      document
        .getElementById("workspace")
        ?.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not queue job");
    } finally {
      setStarting(false);
    }
  }

  async function copyServiceEmail() {
    if (!config?.serviceAccountEmail) return;
    try {
      await navigator.clipboard.writeText(config.serviceAccountEmail);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setError("Could not copy the email. Select it manually.");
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
  const isLive = job ? ACTIVE_STATUSES.has(job.status) : false;

  const statCards = [
    {
      label: "Profiles found",
      value: stats.total,
      icon: Users,
      accent: false,
    },
    {
      label: "Emails discovered",
      value: stats.emails,
      icon: Mail,
      accent: true,
    },
    {
      label: "Synced to Sheets",
      value: stats.synced,
      icon: FileSpreadsheet,
      accent: false,
    },
    {
      label: "Failed profiles",
      value: stats.errors,
      icon: TriangleAlert,
      accent: false,
    },
  ];

  const steps = [
    {
      icon: Search,
      title: "Search the web",
      text: "Your keyword scans Google result pages and keeps only instagram.com profiles — deduped and normalized.",
    },
    {
      icon: Sparkles,
      title: "Enrich each profile",
      text: "Every profile is visited for follower counts, bio and contact email. Recent scrapes are cached for 72 hours.",
    },
    {
      icon: FileSpreadsheet,
      title: "Sync to your Sheet",
      text: "Paste your own Sheet link on each job (shared with the service account as Editor) and every scraped row streams into your tab in batches — deduped per sheet.",
    },
  ];

  return (
    <div className="relative min-h-screen overflow-x-clip bg-background text-foreground">
      {/* Scroll progress */}
      <motion.div
        style={{ scaleX: scrollBarScaleX }}
        className="fixed inset-x-0 top-0 z-[60] h-0.5 origin-left bg-gradient-to-r from-primary via-brand-teal to-primary"
      />

      {/* Cursor glow (desktop, motion-safe) */}
      {!reduceMotion && (
        <motion.div
          style={{ x: glowX, y: glowY }}
          aria-hidden="true"
          className="pointer-events-none fixed left-0 top-0 z-0 hidden size-[640px] rounded-full bg-primary/10 blur-3xl dark:bg-primary/15 md:block"
        />
      )}

      {/* Ambient aurora blobs */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-0 overflow-hidden">
        <motion.div style={{ y: heroBlobY }} className="absolute inset-0">
          <motion.div
            animate={reduceMotion ? undefined : { x: [0, 60, 0], y: [0, -30, 0] }}
            transition={{ duration: 14, repeat: Infinity, ease: "easeInOut" }}
            className="absolute -top-32 -left-24 size-[28rem] rounded-full bg-primary/25 blur-3xl dark:bg-primary/30"
          />
          <motion.div
            animate={reduceMotion ? undefined : { x: [0, -50, 0], y: [0, 40, 0] }}
            transition={{ duration: 18, repeat: Infinity, ease: "easeInOut" }}
            className="absolute top-24 -right-24 size-[26rem] rounded-full bg-brand-teal/25 blur-3xl dark:bg-brand-teal/20"
          />
          <motion.div
            animate={reduceMotion ? undefined : { scale: [1, 1.15, 1] }}
            transition={{ duration: 12, repeat: Infinity, ease: "easeInOut" }}
            className="absolute top-[34rem] left-1/3 size-72 rounded-full bg-amber-400/15 blur-3xl dark:bg-amber-400/10"
          />
        </motion.div>
        <div className="bg-dot-grid absolute inset-x-0 top-0 h-[42rem] text-primary/15 [mask-image:radial-gradient(ellipse_70%_60%_at_50%_0%,black,transparent)]" />
      </div>

      {/* Header */}
      <motion.header
        initial={{ y: -24, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        transition={{ duration: 0.5, ease: "easeOut" }}
        className="sticky top-0 z-50 border-b border-border/60 bg-background/70 backdrop-blur-xl"
      >
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-3 px-4 sm:px-6">
          <a href="#top" className="flex items-center gap-3">
            <span className="grid size-10 place-items-center rounded-xl bg-gradient-to-br from-primary to-indigo-700 text-white shadow-lg shadow-primary/30">
              <Radar className="size-5" />
            </span>
            <span className="leading-tight">
              <span className="block text-[15px] font-bold tracking-tight">
                Influence Radar
              </span>
              <span className="hidden text-xs text-muted-foreground sm:block">
                Instagram discovery → Google Sheets
              </span>
            </span>
          </a>

          <nav className="hidden items-center gap-1 text-sm text-muted-foreground md:flex">
            <Button asChild variant="ghost" size="sm">
              <a href="#workspace">Workspace</a>
            </Button>
            <Button asChild variant="ghost" size="sm">
              <a href="#how">How it works</a>
            </Button>
          </nav>

          <div className="flex items-center gap-2">
            <Badge
              variant={config?.sheetsConfigured ? "success" : "warning"}
              className="hidden gap-1.5 rounded-full px-3 py-1 sm:inline-flex"
            >
              <span className="size-1.5 rounded-full bg-current" />
              {config?.sheetsConfigured ? "Sheets connected" : "Sheets setup needed"}
            </Badge>
            <ModeToggle />
          </div>
        </div>
      </motion.header>

      <main id="top" className="relative z-10">
        {/* Hero */}
        <section className="mx-auto max-w-7xl px-4 pt-14 pb-10 sm:px-6 sm:pt-20">
          <motion.div
            initial="hidden"
            animate="show"
            transition={{ staggerChildren: 0.09 }}
            className="mx-auto flex max-w-3xl flex-col items-center text-center"
          >
            <motion.div variants={fadeUp}>
              <Badge variant="outline" className="rounded-full px-3 py-1 backdrop-blur">
                <Zap className="text-brand-teal" />
                Live queue · SSE streaming · Sheets sync
              </Badge>
            </motion.div>

            <motion.h1
              variants={fadeUp}
              className="mt-6 text-4xl leading-[1.05] font-bold tracking-tight text-balance sm:text-6xl"
            >
              Find Instagram{" "}
              <span className="animate-gradient-x bg-[linear-gradient(110deg,var(--primary),var(--brand-teal),var(--primary))] bg-[length:200%_auto] bg-clip-text text-transparent">
                creators
              </span>{" "}
              worth your outreach.
            </motion.h1>

            <motion.p
              variants={fadeUp}
              className="mt-5 max-w-xl text-base text-muted-foreground sm:text-lg"
            >
              Describe your niche, we crawl Google for profiles, enrich each one
              with followers and email, then stream everything into your Google
              Sheet — live.
            </motion.p>

            <motion.div variants={fadeUp} className="mt-8 flex flex-wrap justify-center gap-3">
              <motion.div whileHover={{ scale: 1.03 }} whileTap={{ scale: 0.97 }}>
                <Button asChild size="lg" className="shadow-lg shadow-primary/25">
                  <a href="#new-job">
                    Start a scrape <ArrowRight />
                  </a>
                </Button>
              </motion.div>
              <motion.div whileHover={{ scale: 1.03 }} whileTap={{ scale: 0.97 }}>
                <Button asChild size="lg" variant="outline" className="backdrop-blur">
                  <a href="#how">How it works</a>
                </Button>
              </motion.div>
            </motion.div>

            {/* Hero counters */}
            <motion.dl
              variants={fadeUp}
              className="mt-12 grid w-full max-w-xl grid-cols-3 divide-x divide-border rounded-2xl border border-border/70 bg-card/60 shadow-sm backdrop-blur"
            >
              {[
                { label: "Profiles in history", value: config?.stats?.results ?? 0 },
                { label: "Jobs run", value: config?.stats?.jobs ?? 0 },
                { label: "Rows synced", value: config?.stats?.synced ?? 0 },
              ].map((item) => (
                <div key={item.label} className="px-3 py-4 sm:px-6">
                  <dd className="text-xl font-bold tracking-tight tabular-nums sm:text-2xl">
                    <AnimatedNumber value={item.value} />
                  </dd>
                  <dt className="mt-1 text-[11px] text-muted-foreground sm:text-xs">
                    {item.label}
                  </dt>
                </div>
              ))}
            </motion.dl>
          </motion.div>
        </section>

        {/* Workspace */}
        <section id="workspace" className="mx-auto max-w-7xl scroll-mt-24 px-4 pb-16 sm:px-6">
          {/* Banners */}
          <div className="mb-5 flex flex-col gap-3">
            <AnimatePresence initial={false}>
              {!config?.sheetsConfigured && config && (
                <motion.div
                  key="setup"
                  initial={{ opacity: 0, height: 0, y: -8 }}
                  animate={{ opacity: 1, height: "auto", y: 0 }}
                  exit={{ opacity: 0, height: 0, y: -8 }}
                  transition={{ duration: 0.3, ease: "easeOut" }}
                  className="overflow-hidden"
                >
                  <Alert variant="warning">
                    <TriangleAlert />
                    <AlertTitle>Setup needed before syncing</AlertTitle>
                    <AlertDescription className="text-inherit/80">
                      Add a Google service-account JSON on the server, set{" "}
                      <code className="rounded bg-foreground/10 px-1 py-0.5 font-mono text-xs">
                        GOOGLE_SERVICE_ACCOUNT_FILE
                      </code>{" "}
                      in <code className="rounded bg-foreground/10 px-1 py-0.5 font-mono text-xs">.env</code>,
                      then restart the API. Queueing stays disabled until
                      Sheets is connected.
                    </AlertDescription>
                  </Alert>
                </motion.div>
              )}
              {error && (
                <motion.div
                  key="error"
                  initial={{ opacity: 0, height: 0, y: -8 }}
                  animate={{ opacity: 1, height: "auto", y: 0 }}
                  exit={{ opacity: 0, height: 0, y: -8 }}
                  transition={{ duration: 0.3, ease: "easeOut" }}
                  className="overflow-hidden"
                >
                  <Alert variant="destructive">
                    <CircleX />
                    <AlertTitle>Something went wrong</AlertTitle>
                    <AlertDescription className="flex w-full items-center justify-between gap-3 text-inherit/80">
                      <span>{error}</span>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label="Dismiss error"
                        onClick={() => setError(null)}
                        className="shrink-0"
                      >
                        <X />
                      </Button>
                    </AlertDescription>
                  </Alert>
                </motion.div>
              )}
              {notice && (
                <motion.div
                  key="notice"
                  initial={{ opacity: 0, height: 0, y: -8 }}
                  animate={{ opacity: 1, height: "auto", y: 0 }}
                  exit={{ opacity: 0, height: 0, y: -8 }}
                  transition={{ duration: 0.3, ease: "easeOut" }}
                  className="overflow-hidden"
                >
                  <Alert variant="success">
                    <CircleCheck />
                    <AlertTitle>Done</AlertTitle>
                    <AlertDescription className="flex w-full items-center justify-between gap-3 text-inherit/80">
                      <span>{notice}</span>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label="Dismiss message"
                        onClick={() => setNotice(null)}
                        className="shrink-0"
                      >
                        <X />
                      </Button>
                    </AlertDescription>
                  </Alert>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          <div className="grid items-start gap-5 lg:grid-cols-[360px_minmax(0,1fr)]">
            {/* Left column */}
            <div className="flex flex-col gap-5 lg:sticky lg:top-24">
              <Reveal>
                <motion.div whileHover={{ y: -3 }} transition={{ type: "spring", stiffness: 300, damping: 22 }}>
                  <Card id="new-job" className="scroll-mt-24 shadow-md">
                    <CardHeader>
                      <CardTitle className="flex items-center gap-2 text-base">
                        <span className="grid size-8 place-items-center rounded-lg bg-primary/10 text-primary">
                          <Radar className="size-4" />
                        </span>
                        New scrape job
                      </CardTitle>
                      <CardDescription>
                        Google results are filtered to Instagram profiles, then each
                        profile is visited for followers and email.
                      </CardDescription>
                    </CardHeader>
                    <Separator />
                    <CardContent className="flex flex-col gap-4 pt-2">
                      <div className="flex flex-col gap-2">
                        <Label htmlFor="keyword">Search keyword</Label>
                        <Textarea
                          id="keyword"
                          rows={3}
                          value={keyword}
                          onChange={(event) => setKeyword(event.target.value)}
                          placeholder="e.g. India's best food bloggers site:instagram.com"
                        />
                      </div>

                      <div className="flex flex-col gap-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <Label htmlFor="sheetUrl">Your Google Sheet link</Label>
                          <div className="flex items-center gap-1.5">
                            {sheetInfo && (
                              <Badge variant="success" className="gap-1">
                                <CircleCheck className="size-3.5" /> Sheet detected
                              </Badge>
                            )}
                            {sheetUrl.trim() && (
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                onClick={clearSheet}
                                className="h-6 gap-1 px-2 text-[11px] text-muted-foreground"
                              >
                                <X className="size-3.5" /> Use a different sheet
                              </Button>
                            )}
                          </div>
                        </div>
                        <Input
                          id="sheetUrl"
                          type="url"
                          value={sheetUrl}
                          aria-invalid={sheetInvalid || undefined}
                          aria-describedby="sheet-url-status"
                          onChange={(event) => {
                            setSheetUrl(event.target.value);
                            setVerifyResult(null);
                            setVerifyError(null);
                          }}
                          placeholder="https://docs.google.com/spreadsheets/d/..."
                        />
                        <div id="sheet-url-status" aria-live="polite">
                          <AnimatePresence mode="wait" initial={false}>
                            {verifying ? (
                              <motion.p
                                key="verifying"
                                initial={{ opacity: 0, y: 4 }}
                                animate={{ opacity: 1, y: 0 }}
                                exit={{ opacity: 0, y: -4 }}
                                transition={{ duration: 0.2 }}
                                className="flex items-center gap-1.5 text-xs text-muted-foreground"
                              >
                                <LoaderCircle className="size-3.5 animate-spin" />
                                Checking the service account can write to this sheet…
                              </motion.p>
                            ) : verifyError ? (
                              <motion.p
                                key="verify-error"
                                initial={{ opacity: 0, y: 4 }}
                                animate={{ opacity: 1, y: 0 }}
                                exit={{ opacity: 0, y: -4 }}
                                transition={{ duration: 0.2 }}
                                className="text-xs text-destructive"
                              >
                                {verifyError}
                              </motion.p>
                            ) : verifyResult ? (
                              <motion.p
                                key="verify-ok"
                                initial={{ opacity: 0, y: 4 }}
                                animate={{ opacity: 1, y: 0 }}
                                exit={{ opacity: 0, y: -4 }}
                                transition={{ duration: 0.2 }}
                                className="flex items-center gap-1.5 text-xs font-medium text-emerald-600 dark:text-emerald-400"
                              >
                                <CircleCheck className="size-3.5 shrink-0" />
                                Access confirmed — scraped rows will append to tab
                                &ldquo;{verifyResult.tab ?? "first tab"}&rdquo; of your sheet.
                              </motion.p>
                            ) : sheetInvalid ? (
                              <motion.p
                                key="invalid"
                                initial={{ opacity: 0, y: 4 }}
                                animate={{ opacity: 1, y: 0 }}
                                exit={{ opacity: 0, y: -4 }}
                                transition={{ duration: 0.2 }}
                                className="text-xs text-destructive"
                              >
                                Paste a docs.google.com/spreadsheets/d/… link, or the
                                raw spreadsheet ID.
                              </motion.p>
                            ) : sheetInfo ? (
                              <motion.p
                                key="detected"
                                initial={{ opacity: 0, y: 4 }}
                                animate={{ opacity: 1, y: 0 }}
                                exit={{ opacity: 0, y: -4 }}
                                transition={{ duration: 0.2 }}
                                className="text-xs text-muted-foreground"
                              >
                                Detected sheet{" "}
                                <code className="font-mono text-foreground">
                                  {shortSheetId(sheetInfo.spreadsheetId)}
                                </code>
                                . Share it as Editor below, then check access before
                                scraping.
                              </motion.p>
                            ) : (
                              <motion.p
                                key="empty"
                                initial={{ opacity: 0, y: 4 }}
                                animate={{ opacity: 1, y: 0 }}
                                exit={{ opacity: 0, y: -4 }}
                                transition={{ duration: 0.2 }}
                                className="text-xs text-muted-foreground"
                              >
                                Paste your own Sheet link — every scraped row from
                                this job is appended there. It is saved in this
                                browser for your next job; rows go to the tab in
                                your link, or the first tab.
                              </motion.p>
                            )}
                          </AnimatePresence>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={verifySheetAccess}
                            disabled={
                              !sheetInfo || verifying || !config?.sheetsConfigured
                            }
                            className="gap-1.5"
                          >
                            {verifying ? (
                              <LoaderCircle className="animate-spin" />
                            ) : verifyResult ? (
                              <CircleCheck className="text-emerald-500" />
                            ) : (
                              <ShieldCheck />
                            )}
                            {verifyResult ? "Re-check access" : "Check access"}
                          </Button>
                          <span className="text-[11px] text-muted-foreground">
                            Confirms we can write to your sheet before you scrape.
                          </span>
                        </div>
                        {config?.serviceAccountEmail ? (
                          <div className="flex items-start justify-between gap-2 rounded-lg border border-primary/20 bg-primary/5 px-3 py-2.5 text-xs text-muted-foreground">
                            <span>
                              Share the sheet with{" "}
                              <code className="font-mono text-foreground">
                                {config.serviceAccountEmail}
                              </code>{" "}
                              as <strong className="text-foreground">Editor</strong>.
                            </span>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={copyServiceEmail}
                              className="h-7 shrink-0 gap-1 px-2 text-[11px]"
                            >
                              {copied ? <Check className="text-emerald-500" /> : <Copy />}
                              {copied ? "Copied" : "Copy"}
                            </Button>
                          </div>
                        ) : (
                          <p className="text-xs text-muted-foreground">
                            Add a service-account JSON on the server to enable sheet syncing.
                          </p>
                        )}
                      </div>

                      <div className="flex flex-col gap-2.5">
                        <div className="flex items-center justify-between">
                          <Label htmlFor="pages">Google result pages</Label>
                          <Badge variant="secondary" className="tabular-nums">
                            <motion.span
                              key={pages}
                              initial={{ scale: 0.7, opacity: 0 }}
                              animate={{ scale: 1, opacity: 1 }}
                              transition={{ type: "spring", stiffness: 500, damping: 22 }}
                            >
                              {pages}
                            </motion.span>
                          </Badge>
                        </div>
                        <Slider
                          id="pages"
                          aria-label="Google result pages"
                          min={1}
                          max={config?.maxPages || 10}
                          step={1}
                          value={[pages]}
                          onValueChange={([value]) => setPages(value)}
                        />
                        <p className="text-xs text-muted-foreground">
                          More pages = more profiles. Cached profiles are skipped
                          automatically for {config?.cacheTtlHours ?? 72} hours.
                        </p>
                      </div>

                      <motion.div whileTap={{ scale: 0.98 }}>
                        <Button
                          className="h-11 w-full text-sm font-semibold shadow-lg shadow-primary/25"
                          onClick={startJob}
                          disabled={
                            starting ||
                            keyword.trim().length < 2 ||
                            !sheetInfo ||
                            !config?.sheetsConfigured
                          }
                        >
                          {starting ? (
                            <>
                              <LoaderCircle className="animate-spin" /> Queuing…
                            </>
                          ) : (
                            <>
                              Start scrape <ArrowRight />
                            </>
                          )}
                        </Button>
                      </motion.div>
                      {!config?.sheetsConfigured && config && (
                        <p className="text-center text-xs text-muted-foreground">
                          Connect Google Sheets above to enable queueing.
                        </p>
                      )}
                    </CardContent>
                  </Card>
                </motion.div>
              </Reveal>

              <Reveal delay={0.08}>
                <Card className="shadow-md">
                  <CardHeader className="pb-3">
                    <div className="flex items-center justify-between">
                      <CardTitle className="flex items-center gap-2 text-base">
                        <Layers className="size-4 text-primary" /> Jobs
                      </CardTitle>
                      <Badge variant="secondary" className="tabular-nums">
                        {jobs.length}
                      </Badge>
                    </div>
                  </CardHeader>
                  <CardContent>
                    {jobs.length === 0 ? (
                      <p className="py-6 text-center text-sm text-muted-foreground">
                        No jobs yet. Start one above.
                      </p>
                    ) : (
                      <ScrollArea className="max-h-[26rem] pr-3">
                        <ul className="flex flex-col gap-2">
                          <AnimatePresence initial={false}>
                            {jobs.map((item) => {
                              const active = item.id === selectedId;
                              const itemTab = tabFromRange(item.sheet_range);
                              return (
                                <motion.li
                                  key={item.id}
                                  layout
                                  initial={{ opacity: 0, y: 10 }}
                                  animate={{ opacity: 1, y: 0 }}
                                  exit={{ opacity: 0, scale: 0.97 }}
                                  transition={{ duration: 0.25, ease: "easeOut" }}
                                >
                                  <button
                                    type="button"
                                    onClick={() => selectJob(item.id)}
                                    aria-pressed={active}
                                    className={cn(
                                      "relative w-full rounded-xl border p-3 text-left transition-colors",
                                      active
                                        ? "border-primary/50 bg-primary/8 dark:bg-primary/10"
                                        : "border-transparent bg-muted/40 hover:bg-muted/70 dark:bg-muted/20 dark:hover:bg-muted/40",
                                    )}
                                  >
                                    {active && (
                                      <motion.span
                                        layoutId="active-job"
                                        transition={{ type: "spring", stiffness: 420, damping: 34 }}
                                        className="absolute inset-y-2 left-0 w-1 rounded-full bg-gradient-to-b from-primary to-brand-teal"
                                      />
                                    )}
                                    <span className="flex items-center justify-between gap-2 pl-2">
                                      <span className="truncate text-[13px] font-semibold">
                                        {item.keyword}
                                      </span>
                                      <StatusBadge status={item.status} />
                                    </span>
                                    <span className="mt-1.5 flex items-center justify-between pl-2 text-[11px] text-muted-foreground">
                                      <span className="inline-flex items-center gap-1">
                                        <Clock3 className="size-3" /> {timeAgo(item.created_at)}
                                      </span>
                                      <span>{item.results_count} results</span>
                                    </span>
                                    {item.sheet_id && (
                                      <span className="mt-1 flex items-center gap-1 pl-2 text-[11px] text-muted-foreground">
                                        <FileSpreadsheet className="size-3 shrink-0 text-brand-teal" />
                                        <span className="truncate font-mono">
                                          {shortSheetId(item.sheet_id)}
                                        </span>
                                        {itemTab && <span className="shrink-0">· tab {itemTab}</span>}
                                      </span>
                                    )}
                                    {ACTIVE_STATUSES.has(item.status) && (
                                      <Progress
                                        value={Math.min(100, item.progress)}
                                        className="mt-2.5 ml-2 h-1 w-[calc(100%-0.5rem)]"
                                        indicatorClassName="bg-gradient-to-r from-primary to-brand-teal"
                                        aria-label={`Job progress ${Math.min(100, item.progress)}%`}
                                      />
                                    )}
                                  </button>
                                </motion.li>
                              );
                            })}
                          </AnimatePresence>
                        </ul>
                      </ScrollArea>
                    )}
                  </CardContent>
                </Card>
              </Reveal>
            </div>

            {/* Right column */}
            <div className="min-w-0">
              <AnimatePresence mode="wait" initial={false}>
                {!job ? (
                  <motion.div
                    key="empty"
                    initial={{ opacity: 0, y: 16 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -12 }}
                    transition={{ duration: 0.35, ease: "easeOut" }}
                  >
                    <Card className="flex min-h-[26rem] flex-col items-center justify-center px-6 py-16 text-center shadow-md">
                      <span className="relative grid size-20 place-items-center">
                        {!reduceMotion && (
                          <>
                            <motion.span
                              animate={{ scale: [1, 1.9], opacity: [0.5, 0] }}
                              transition={{ duration: 2.4, repeat: Infinity, ease: "easeOut" }}
                              className="absolute inset-0 rounded-full border border-primary/40"
                            />
                            <motion.span
                              animate={{ scale: [1, 1.9], opacity: [0.5, 0] }}
                              transition={{ duration: 2.4, repeat: Infinity, ease: "easeOut", delay: 0.8 }}
                              className="absolute inset-0 rounded-full border border-brand-teal/40"
                            />
                          </>
                        )}
                        <span className="grid size-14 place-items-center rounded-full bg-primary/10 text-primary">
                          <Radar className="size-7" />
                        </span>
                      </span>
                      <h2 className="mt-6 text-lg font-semibold">Select or start a job</h2>
                      <p className="mt-1.5 max-w-sm text-sm text-muted-foreground">
                        Live progress, enriched results and activity will appear here
                        as soon as a job is running.
                      </p>
                      <Button asChild className="mt-6" variant="outline">
                        <a href="#new-job">
                          <Sparkles /> Create your first scrape
                        </a>
                      </Button>
                    </Card>
                  </motion.div>
                ) : (
                  <motion.div
                    key={job.id}
                    initial={{ opacity: 0, y: 16 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -12 }}
                    transition={{ duration: 0.35, ease: "easeOut" }}
                    className="flex flex-col gap-5"
                  >
                    {/* Detail header */}
                    <Card className="shadow-md">
                      <CardContent className="flex flex-wrap items-start justify-between gap-4 pt-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2.5">
                            <h2 className="text-lg font-semibold tracking-tight">
                              {job.keyword}
                            </h2>
                            <StatusBadge status={job.status} />
                          </div>
                          <p className="mt-1.5 text-sm text-muted-foreground">
                            {job.pages} page(s) · created {formatTime(job.created_at)} ·
                            finished {formatTime(job.finished_at)}
                          </p>
                          {job.sheet_id && (
                            <p className="mt-1.5 text-sm text-muted-foreground">
                              Target sheet:{" "}
                              <a
                                href={`https://docs.google.com/spreadsheets/d/${job.sheet_id}`}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1.5 font-medium text-primary hover:underline"
                              >
                                Open Google Sheet <ExternalLink className="size-3.5" />
                              </a>
                              {tabFromRange(job.sheet_range) && (
                                <span>
                                  {" "}
                                  · appends to tab &ldquo;{tabFromRange(job.sheet_range)}&rdquo;
                                </span>
                              )}
                            </p>
                          )}
                          {job.error && (
                            <p className="mt-2 text-sm text-destructive">{job.error}</p>
                          )}
                        </div>
                        {canCancel && (
                          <motion.div whileTap={{ scale: 0.96 }}>
                            <Button variant="destructive" size="sm" onClick={cancelJob}>
                              <CircleX /> Cancel job
                            </Button>
                          </motion.div>
                        )}
                      </CardContent>
                    </Card>

                    {/* Live progress */}
                    <AnimatePresence initial={false}>
                      {isLive && (
                        <motion.div
                          key="live"
                          initial={{ opacity: 0, height: 0 }}
                          animate={{ opacity: 1, height: "auto" }}
                          exit={{ opacity: 0, height: 0 }}
                          transition={{ duration: 0.35, ease: "easeOut" }}
                          className="overflow-hidden"
                        >
                          <Card className="border-primary/30 bg-gradient-to-r from-primary/8 via-card to-brand-teal/8 shadow-md dark:from-primary/12 dark:to-brand-teal/10">
                            <CardContent className="pt-2">
                              <div className="flex flex-wrap items-center justify-between gap-2 text-sm font-medium">
                                <span className="inline-flex items-center gap-2.5 text-primary">
                                  <span className="relative flex size-2.5">
                                    <span className="absolute inline-flex size-full animate-ping rounded-full bg-brand-teal opacity-70" />
                                    <span className="relative inline-flex size-2.5 rounded-full bg-brand-teal" />
                                  </span>
                                  Live progress — {Math.min(100, job.progress)}% ·{" "}
                                  {job.results_count} of {job.total || "?"} profiles
                                </span>
                                <span className="text-xs text-muted-foreground">
                                  Streaming via SSE
                                </span>
                              </div>
                              <Progress
                                value={Math.min(100, job.progress)}
                                className="mt-3.5 h-2.5"
                                indicatorClassName="bg-gradient-to-r from-primary via-brand-teal to-primary bg-[length:200%_auto] animate-gradient-x"
                                aria-label={`Live progress ${Math.min(100, job.progress)}%`}
                              />
                            </CardContent>
                          </Card>
                        </motion.div>
                      )}
                    </AnimatePresence>

                    {/* Stats */}
                    <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
                      {statCards.map((card, index) => (
                        <motion.div
                          key={card.label}
                          initial={{ opacity: 0, y: 16 }}
                          animate={{ opacity: 1, y: 0 }}
                          transition={{ delay: 0.06 * index, duration: 0.4, ease: "easeOut" }}
                          whileHover={{ y: -4 }}
                        >
                          <Card
                            className={cn(
                              "h-full gap-2 py-5 shadow-sm",
                              card.accent &&
                                "border-brand-teal/40 bg-gradient-to-br from-brand-teal/12 via-card to-card",
                            )}
                          >
                            <CardContent className="flex items-center justify-between">
                              <div>
                                <AnimatedNumber
                                  value={card.value}
                                  className="text-2xl font-bold tracking-tight tabular-nums"
                                />
                                <p className="mt-1 text-xs text-muted-foreground">
                                  {card.label}
                                </p>
                              </div>
                              <span
                                className={cn(
                                  "grid size-10 shrink-0 place-items-center rounded-xl",
                                  card.accent
                                    ? "bg-brand-teal/15 text-brand-teal"
                                    : "bg-primary/10 text-primary",
                                )}
                              >
                                <card.icon className="size-5" />
                              </span>
                            </CardContent>
                          </Card>
                        </motion.div>
                      ))}
                    </div>

                    {/* Results */}
                    <Card className="shadow-md">
                      <CardHeader className="pb-2">
                        <div className="flex items-center justify-between">
                          <CardTitle className="text-base">Results</CardTitle>
                          <Badge variant="secondary" className="tabular-nums">
                            {stats.total}
                          </Badge>
                        </div>
                      </CardHeader>
                      <CardContent>
                        {stats.total === 0 ? (
                          <p className="py-8 text-center text-sm text-muted-foreground">
                            {isLive ? "Waiting for results…" : "No results for this job yet."}
                          </p>
                        ) : (
                          <Table>
                            <TableHeader>
                              <TableRow>
                                <TableHead>Profile</TableHead>
                                <TableHead>Followers</TableHead>
                                <TableHead>Email</TableHead>
                                <TableHead>Source</TableHead>
                                <TableHead>Sheet</TableHead>
                              </TableRow>
                            </TableHeader>
                            <TableBody>
                              <AnimatePresence initial={false}>
                                {detail?.results.map((row, index) => (
                                  <motion.tr
                                    key={row.id}
                                    initial={{ opacity: 0, y: 8 }}
                                    animate={{ opacity: 1, y: 0 }}
                                    transition={{
                                      duration: 0.3,
                                      delay: Math.min(index * 0.03, 0.4),
                                      ease: "easeOut",
                                    }}
                                    className={cn(
                                      "border-b transition-colors hover:bg-muted/50",
                                      row.status === "error" && "bg-destructive/5",
                                    )}
                                  >
                                    <TableCell className="max-w-56">
                                      <a
                                        href={row.url}
                                        target="_blank"
                                        rel="noreferrer"
                                        className="font-medium text-primary hover:underline"
                                      >
                                        @{row.username || "unknown"}
                                      </a>
                                      {row.display_name && (
                                        <span className="block truncate text-xs text-muted-foreground">
                                          {row.display_name}
                                        </span>
                                      )}
                                      {row.error && (
                                        <span className="block text-xs text-destructive">
                                          {row.error}
                                        </span>
                                      )}
                                    </TableCell>
                                    <TableCell className="tabular-nums">
                                      {row.followers || "—"}
                                    </TableCell>
                                    <TableCell>
                                      {row.email && row.email !== "Not found" ? (
                                        <a
                                          href={`mailto:${row.email}`}
                                          className="text-primary hover:underline"
                                        >
                                          {row.email}
                                        </a>
                                      ) : (
                                        <span className="text-muted-foreground">—</span>
                                      )}
                                    </TableCell>
                                    <TableCell>
                                      <Badge
                                        variant={
                                          row.source === "live" ? "info" : "secondary"
                                        }
                                        className="capitalize"
                                      >
                                        {row.source}
                                      </Badge>
                                    </TableCell>
                                    <TableCell>
                                      <Badge
                                        variant={row.synced ? "success" : "warning"}
                                      >
                                        {row.synced ? "synced" : "pending"}
                                      </Badge>
                                    </TableCell>
                                  </motion.tr>
                                ))}
                              </AnimatePresence>
                            </TableBody>
                          </Table>
                        )}
                      </CardContent>
                    </Card>

                    {/* Activity */}
                    <Card className="shadow-md">
                      <CardHeader className="pb-2">
                        <CardTitle className="text-base">Activity</CardTitle>
                      </CardHeader>
                      <CardContent>
                        {detail?.events.length ? (
                          <ScrollArea className="max-h-80 pr-3">
                            <ul className="flex flex-col gap-1.5">
                              <AnimatePresence initial={false}>
                                {detail.events.map((event) => (
                                  <motion.li
                                    key={event.id}
                                    initial={{ opacity: 0, x: -10 }}
                                    animate={{ opacity: 1, x: 0 }}
                                    transition={{ duration: 0.25, ease: "easeOut" }}
                                    className="flex items-start gap-3 rounded-lg bg-muted/40 px-3 py-2 text-[13px] dark:bg-muted/20"
                                  >
                                    <span
                                      className={cn(
                                        "mt-0.5 shrink-0",
                                        event.level === "success" &&
                                          "text-emerald-500",
                                        event.level === "warn" && "text-amber-500",
                                        event.level === "error" && "text-destructive",
                                        event.level === "info" && "text-primary",
                                      )}
                                    >
                                      {event.level === "success" ? (
                                        <CircleCheck className="size-4" />
                                      ) : event.level === "warn" ? (
                                        <TriangleAlert className="size-4" />
                                      ) : event.level === "error" ? (
                                        <CircleX className="size-4" />
                                      ) : (
                                        <Info className="size-4" />
                                      )}
                                    </span>
                                    <span className="min-w-0 flex-1">{event.message}</span>
                                    <span className="shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums">
                                      {new Date(event.created_at).toLocaleTimeString()}
                                    </span>
                                  </motion.li>
                                ))}
                              </AnimatePresence>
                            </ul>
                          </ScrollArea>
                        ) : (
                          <p className="py-6 text-center text-sm text-muted-foreground">
                            No activity yet.
                          </p>
                        )}
                      </CardContent>
                    </Card>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </div>
        </section>

        {/* How it works */}
        <section id="how" className="mx-auto max-w-7xl scroll-mt-24 px-4 pb-20 sm:px-6">
          <Reveal className="mx-auto max-w-xl text-center">
            <Badge variant="outline" className="rounded-full">
              <Sparkles className="text-primary" /> How it works
            </Badge>
            <h2 className="mt-4 text-3xl font-bold tracking-tight">
              From a keyword to a clean Sheet
            </h2>
            <p className="mt-3 text-muted-foreground">
              One queued job does discovery, enrichment and syncing — while you
              watch every profile land in real time.
            </p>
          </Reveal>

          <div className="relative mt-10 grid gap-4 md:grid-cols-3">
            <div
              aria-hidden="true"
              className="absolute top-10 right-[16%] left-[16%] hidden border-t border-dashed border-border md:block"
            />
            {steps.map((step, index) => (
              <Reveal key={step.title} delay={index * 0.12}>
                <motion.div
                  whileHover={{ y: -6 }}
                  transition={{ type: "spring", stiffness: 300, damping: 22 }}
                  className="h-full"
                >
                  <Card className="h-full shadow-md">
                    <CardContent className="pt-2">
                      <span className="relative z-10 grid size-12 place-items-center rounded-2xl bg-gradient-to-br from-primary to-brand-teal/80 text-white shadow-lg shadow-primary/25">
                        <step.icon className="size-6" />
                      </span>
                      <span className="mt-4 block font-mono text-xs text-muted-foreground">
                        0{index + 1}
                      </span>
                      <h3 className="mt-1 text-base font-semibold">{step.title}</h3>
                      <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                        {step.text}
                      </p>
                    </CardContent>
                  </Card>
                </motion.div>
              </Reveal>
            ))}
          </div>
        </section>
      </main>

      <footer className="relative z-10 border-t border-border/60 bg-background/60 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-6 text-sm text-muted-foreground sm:px-6">
          <span className="inline-flex items-center gap-2">
            <Radar className="size-4 text-primary" />
            <span className="font-semibold text-foreground">Influence Radar</span>
            <span className="hidden sm:inline">
              · Instagram discovery, streamed to Google Sheets
            </span>
          </span>
          <span className="inline-flex items-center gap-2">
            <Badge variant="secondary" className="rounded-full">
              {config?.stats?.results ?? 0} profiles discovered
            </Badge>
            <span className="hidden md:inline">Toggle the sun/moon for light &amp; dark</span>
          </span>
        </div>
      </footer>
    </div>
  );
}
