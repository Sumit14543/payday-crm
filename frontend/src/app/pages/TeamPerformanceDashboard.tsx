import React, { useState, useEffect, useCallback, useMemo } from "react";
import {
  PhoneCall,
  Clock,
  AlertTriangle,
  Award,
  Download,
  RefreshCw,
  TrendingUp,
  Zap,
  IndianRupee,
  Calendar,
  Search,
  CheckCircle2,
  ShieldAlert,
} from "lucide-react";
import { apiGet, apiGetBlob } from "../lib/api";

type TelecallerMetrics = {
  rank: number;
  actor: string;
  totalCalls: number;
  interestedCalls: number;
  notReachableCalls: number;
  switchedOffCalls: number;
  callbackCalls: number;
  notInterestedCalls: number;
  wrongNumberCalls: number;
  languageIssueCalls: number;
  avgCallDurationSec: number;
  totalAssignedLeads: number;
  convertedLeads: number;
  conversionRate: number;
  disbursedLoans: number;
  disbursedPrincipalAmount: number;
  disbursedNetAmount: number;
  lastCallAt?: string;
};

type DailyDisbursementRow = {
  date: string;
  actor: string;
  isTelecaller: boolean;
  disbursedLoans: number;
  principalAmount: number;
  netDisbursedAmount: number;
};

type CreditManagerMetrics = {
  rank: number;
  managerName: string;
  camCount: number;
  sanctionCount: number;
  totalReviewed: number;
  approvedCount: number;
  rejectedCount: number;
  approvalRate: number;
  avgApprovedAmount: number;
  avgProcessingMins: number;
};

type BottleneckAlerts = {
  uncontactedCount: number;
  pendingCreditCount: number;
  uncontactedLeads: Array<{
    id: string;
    name: string;
    phone: string;
    assignedTo: string;
    status: string;
    uncontactedMins: number;
  }>;
  pendingCreditReviews: Array<{
    id: string;
    name: string;
    phone: string;
    loanAmount: number;
    assignedTo: string;
    status: string;
    pendingMins: number;
  }>;
};

type TeamPerformanceDashboardProps = {
  embedded?: boolean;
  refreshTrigger?: number;
};

const PERIOD_OPTIONS = [
  { id: "today", label: "Today" },
  { id: "last7days", label: "7 Days" },
  { id: "last30days", label: "30 Days" },
  { id: "all", label: "All Time" },
  { id: "custom", label: "Custom" },
];

function formatInr(amount: number | undefined | null) {
  return `₹${Math.round(Number(amount || 0)).toLocaleString("en-IN")}`;
}

function formatDateLabel(dateStr: string) {
  if (!dateStr || dateStr === "Unknown") return dateStr || "-";
  const parsed = new Date(`${dateStr}T00:00:00+05:30`);
  if (Number.isNaN(parsed.getTime())) return dateStr;
  return parsed.toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  });
}

function formatDurationMins(mins: number | undefined | null) {
  const n = Number(mins || 0);
  if (n <= 0) return "—";
  if (n < 60) return `${n}m`;
  const hrs = Math.floor(n / 60);
  const rem = n % 60;
  return rem > 0 ? `${hrs}h ${rem}m` : `${hrs}h`;
}

function getInitials(name: string) {
  const parts = String(name || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function defaultDateBounds() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return {
    start: `${y}-${m}-01`,
    end: `${y}-${m}-${d}`,
  };
}

function rankBadgeClass(rank: number) {
  if (rank === 1) return "bg-amber-100 text-amber-700 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800";
  if (rank === 2) return "bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700";
  if (rank === 3) return "bg-orange-100 text-orange-700 border-orange-200 dark:bg-orange-950/60 dark:text-orange-300 dark:border-orange-800";
  return "bg-slate-50 text-slate-500 border-slate-200 dark:bg-slate-800/60 dark:text-slate-400 dark:border-slate-700";
}

export function TeamPerformanceDashboard({ embedded = false, refreshTrigger = 0 }: TeamPerformanceDashboardProps) {
  const initialBounds = useMemo(() => defaultDateBounds(), []);
  const [period, setPeriod] = useState<string>("last30days");
  const [startDate, setStartDate] = useState<string>(initialBounds.start);
  const [endDate, setEndDate] = useState<string>(initialBounds.end);
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [telecallerData, setTelecallerData] = useState<{
    summary?: any;
    telecallers?: TelecallerMetrics[];
    dailyDisbursements?: DailyDisbursementRow[];
  }>({});
  const [creditData, setCreditData] = useState<{ summary?: any; creditManagers?: CreditManagerMetrics[]; rejectionReasons?: any[] }>({});
  const [bottlenecks, setBottlenecks] = useState<BottleneckAlerts | null>(null);
  const [loadErrors, setLoadErrors] = useState<string[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [exporting, setExporting] = useState<boolean>(false);
  const [activeTab, setActiveTab] = useState<"telecallers" | "daily" | "credit" | "bottlenecks">("telecallers");
  const [selectedDailyActor, setSelectedDailyActor] = useState<string>("all");

  const queryParams = useMemo(() => {
    const params = new URLSearchParams();
    params.set("period", period);
    if (period === "custom" && startDate && endDate) {
      params.set("startDate", startDate);
      params.set("endDate", endDate);
    }
    return params.toString();
  }, [period, startDate, endDate]);

  const fetchData = useCallback(async () => {
    if (period === "custom" && (!startDate || !endDate)) return;
    setLoading(true);
    setLoadErrors([]);
    try {
      const [tResult, cResult, bResult] = await Promise.allSettled([
        apiGet<any>(`/performance/telecallers?${queryParams}`),
        apiGet<any>(`/performance/credit-managers?${queryParams}`),
        apiGet<BottleneckAlerts>(`/performance/bottlenecks`),
      ]);

      const errors: string[] = [];
      if (tResult.status === "fulfilled") {
        setTelecallerData(tResult.value || {});
      } else {
        errors.push("Telecaller metrics unavailable");
        console.error("Telecaller metrics failed:", tResult.reason);
      }

      if (cResult.status === "fulfilled") {
        setCreditData(cResult.value || {});
      } else {
        errors.push("Credit manager metrics unavailable");
        console.error("Credit metrics failed:", cResult.reason);
      }

      if (bResult.status === "fulfilled") {
        setBottlenecks(bResult.value || null);
      } else {
        errors.push("SLA bottlenecks unavailable");
        console.error("Bottlenecks failed:", bResult.reason);
      }

      setLoadErrors(errors);
    } finally {
      setLoading(false);
    }
  }, [period, startDate, endDate, queryParams]);

  useEffect(() => {
    fetchData();
  }, [fetchData, refreshTrigger]);

  const handleExportCsv = async () => {
    try {
      setExporting(true);
      const blob = await apiGetBlob(`/performance/export?${queryParams}`);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      const suffix = period === "custom" && startDate && endDate ? `${startDate}_to_${endDate}` : period;
      link.href = url;
      link.download = `staff-performance-report-${suffix}.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      console.error("Failed to export performance CSV:", err);
    } finally {
      setExporting(false);
    }
  };

  const telecallers = telecallerData.telecallers || [];
  const dailyDisbursements = telecallerData.dailyDisbursements || [];
  const creditManagers = creditData.creditManagers || [];
  const tSummary = telecallerData.summary || {};
  const cSummary = creditData.summary || {};

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const filteredTelecallers = useMemo(
    () => (normalizedQuery
      ? telecallers.filter((t) => t.actor.toLowerCase().includes(normalizedQuery))
      : telecallers),
    [telecallers, normalizedQuery],
  );

  const filteredCreditManagers = useMemo(
    () => (normalizedQuery
      ? creditManagers.filter((c) => c.managerName.toLowerCase().includes(normalizedQuery))
      : creditManagers),
    [creditManagers, normalizedQuery],
  );

  const dailyActors = useMemo(
    () => Array.from(new Set(dailyDisbursements.map((row) => row.actor))).sort((a, b) => a.localeCompare(b)),
    [dailyDisbursements],
  );

  const filteredDailyDisbursements = useMemo(
    () => dailyDisbursements.filter((row) => {
      if (selectedDailyActor !== "all" && row.actor !== selectedDailyActor) return false;
      if (normalizedQuery && !row.actor.toLowerCase().includes(normalizedQuery) && !row.date.includes(normalizedQuery)) {
        return false;
      }
      return true;
    }),
    [dailyDisbursements, selectedDailyActor, normalizedQuery],
  );

  const filteredDailyTotals = useMemo(
    () => filteredDailyDisbursements.reduce(
      (acc, row) => ({
        loans: acc.loans + Number(row.disbursedLoans || 0),
        principal: acc.principal + Number(row.principalAmount || 0),
        net: acc.net + Number(row.netDisbursedAmount || 0),
      }),
      { loans: 0, principal: 0, net: 0 },
    ),
    [filteredDailyDisbursements],
  );

  const totalAlertsCount = (bottlenecks?.uncontactedCount || 0) + (bottlenecks?.pendingCreditCount || 0);

  return (
    <div className="w-full min-w-0 space-y-5">
      {!embedded && (
        <header className="rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-50 dark:bg-indigo-950/60 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider text-indigo-700 dark:text-indigo-300">
              <Zap className="h-3 w-3" /> Performance Analytics
            </span>
            <h1 className="mt-1.5 text-xl font-bold tracking-tight text-slate-950 dark:text-white">
              Staff &amp; Role Performance Tracker
            </h1>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Per-telecaller disbursements, daily volume breakdown, call conversions, and credit SLA.
            </p>
          </div>
        </header>
      )}

      {/* Compact Controls Toolbar */}
      <div className="rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="inline-flex flex-wrap items-center rounded-xl bg-slate-100/90 dark:bg-slate-800/90 p-1">
            {PERIOD_OPTIONS.map((p) => (
              <button
                key={p.id}
                onClick={() => setPeriod(p.id)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition cursor-pointer ${
                  period === p.id
                    ? "bg-white dark:bg-slate-900 text-indigo-700 dark:text-indigo-300 shadow-xs"
                    : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          {period === "custom" && (
            <div className="flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 px-3 py-1.5">
              <Calendar className="h-3.5 w-3.5 text-slate-400" />
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="bg-transparent text-xs font-semibold text-slate-800 dark:text-slate-200 outline-none"
                aria-label="Start date"
              />
              <span className="text-xs text-slate-400">→</span>
              <input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="bg-transparent text-xs font-semibold text-slate-800 dark:text-slate-200 outline-none"
                aria-label="End date"
              />
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 sm:flex-initial">
            <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter staff name..."
              className="w-full sm:w-52 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/70 pl-8 pr-3 py-1.5 text-xs font-medium text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
            />
          </div>

          <button
            onClick={fetchData}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 transition cursor-pointer disabled:opacity-60"
            title="Refresh Metrics"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>

          <button
            onClick={handleExportCsv}
            disabled={exporting}
            className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs transition cursor-pointer disabled:opacity-60"
          >
            <Download className="h-3.5 w-3.5" />
            {exporting ? "Exporting..." : "Export CSV"}
          </button>
        </div>
      </div>

      {loadErrors.length > 0 && (
        <div className="rounded-xl border border-amber-200 bg-amber-50/80 dark:border-amber-900/50 dark:bg-amber-950/30 px-4 py-2.5 flex items-center justify-between gap-3 text-xs text-amber-800 dark:text-amber-300">
          <div className="flex items-center gap-2 font-medium">
            <ShieldAlert className="h-4 w-4 shrink-0" />
            <span>Partial data loaded: {loadErrors.join(" · ")}</span>
          </div>
          <button onClick={fetchData} className="font-bold underline hover:no-underline cursor-pointer">
            Retry
          </button>
        </div>
      )}

      {/* KPI Summary Cards (matched to Team Operations aesthetic) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="rounded-2xl border border-slate-200/90 border-t-4 border-t-emerald-500 bg-gradient-to-br from-emerald-50/40 via-white to-white dark:from-emerald-950/20 dark:via-slate-900 dark:to-slate-900 dark:border-slate-800 dark:border-t-emerald-500 p-5 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Disbursed Volume
            </span>
            <div className="h-9 w-9 rounded-xl bg-emerald-100/80 dark:bg-emerald-950/70 flex items-center justify-center text-emerald-600 dark:text-emerald-400">
              <IndianRupee className="h-4 w-4" />
            </div>
          </div>
          <div className="mt-3 flex items-baseline gap-2">
            <p className="text-2xl font-extrabold text-slate-950 dark:text-white tabular-nums">
              {formatInr(tSummary.totalDisbursedPrincipal)}
            </p>
            <span className="rounded-full bg-emerald-100 dark:bg-emerald-950/70 px-2 py-0.5 text-[11px] font-bold text-emerald-700 dark:text-emerald-300 tabular-nums">
              {tSummary.totalDisbursedLoans || 0} Loans
            </span>
          </div>
          <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
            Net transfer: <strong className="text-emerald-700 dark:text-emerald-400 tabular-nums">{formatInr(tSummary.totalDisbursedNet)}</strong>
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200/90 border-t-4 border-t-blue-500 bg-gradient-to-br from-blue-50/40 via-white to-white dark:from-blue-950/20 dark:via-slate-900 dark:to-slate-900 dark:border-slate-800 dark:border-t-blue-500 p-5 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Telecaller Activity
            </span>
            <div className="h-9 w-9 rounded-xl bg-blue-100/80 dark:bg-blue-950/70 flex items-center justify-center text-blue-600 dark:text-blue-400">
              <PhoneCall className="h-4 w-4" />
            </div>
          </div>
          <div className="mt-3 flex items-baseline gap-2">
            <p className="text-2xl font-extrabold text-slate-950 dark:text-white tabular-nums">
              {tSummary.totalCallsMade || 0} <span className="text-sm font-semibold text-slate-500">Calls</span>
            </p>
            <span className="rounded-full bg-blue-100 dark:bg-blue-950/70 px-2 py-0.5 text-[11px] font-bold text-blue-700 dark:text-blue-300 tabular-nums">
              {tSummary.overallConversionRate || 0}% Conv.
            </span>
          </div>
          <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
            Active staff: <strong className="text-slate-800 dark:text-slate-200">{tSummary.activeTelecallersCount || 0}</strong> · Sent to credit: <strong className="text-slate-800 dark:text-slate-200">{tSummary.totalConvertedLeads || 0}</strong>
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200/90 border-t-4 border-t-purple-500 bg-gradient-to-br from-purple-50/40 via-white to-white dark:from-purple-950/20 dark:via-slate-900 dark:to-slate-900 dark:border-slate-800 dark:border-t-purple-500 p-5 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Credit Approval &amp; SLA
            </span>
            <div className="h-9 w-9 rounded-xl bg-purple-100/80 dark:bg-purple-950/70 flex items-center justify-center text-purple-600 dark:text-purple-400">
              <TrendingUp className="h-4 w-4" />
            </div>
          </div>
          <div className="mt-3 flex items-baseline gap-2">
            <p className="text-2xl font-extrabold text-slate-950 dark:text-white tabular-nums">
              {cSummary.overallApprovalRate || 0}%
            </p>
            <span className="rounded-full bg-purple-100 dark:bg-purple-950/70 px-2 py-0.5 text-[11px] font-bold text-purple-700 dark:text-purple-300 tabular-nums">
              SLA {formatDurationMins(cSummary.avgSlaMins)}
            </span>
          </div>
          <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
            Reviewed: <strong className="text-slate-800 dark:text-slate-200">{cSummary.totalReviewed ?? cSummary.totalApplicationsReviewed ?? 0}</strong> · Approved: <strong className="text-emerald-700 dark:text-emerald-400">{cSummary.totalApproved || 0}</strong>
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200/90 border-t-4 border-t-amber-500 bg-gradient-to-br from-amber-50/40 via-white to-white dark:from-amber-950/20 dark:via-slate-900 dark:to-slate-900 dark:border-slate-800 dark:border-t-amber-500 p-5 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              SLA Bottleneck Alerts
            </span>
            <div className="h-9 w-9 rounded-xl bg-amber-100/80 dark:bg-amber-950/70 flex items-center justify-center text-amber-600 dark:text-amber-400">
              <AlertTriangle className="h-4 w-4" />
            </div>
          </div>
          <div className="mt-3 flex items-baseline gap-2">
            <p className={`text-2xl font-extrabold tabular-nums ${totalAlertsCount > 0 ? "text-amber-600 dark:text-amber-400" : "text-emerald-600 dark:text-emerald-400"}`}>
              {totalAlertsCount}
            </p>
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
              {totalAlertsCount === 0 ? "All clear" : "Needs attention"}
            </span>
          </div>
          <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
            Uncontacted: <strong>{bottlenecks?.uncontactedCount || 0}</strong> · Stalled Credit: <strong>{bottlenecks?.pendingCreditCount || 0}</strong>
          </p>
        </div>
      </div>

      {/* Rounded Pill Sub-Tab Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex flex-wrap items-center gap-1 rounded-2xl bg-slate-100/90 dark:bg-slate-800/80 p-1 border border-slate-200/70 dark:border-slate-700/60">
          {[
            { id: "telecallers" as const, label: "Telecaller Leaderboard", count: filteredTelecallers.length },
            { id: "daily" as const, label: "Daily Disbursements", count: filteredDailyDisbursements.length },
            { id: "credit" as const, label: "Credit Scorecard", count: filteredCreditManagers.length },
            { id: "bottlenecks" as const, label: "Delay & SLA Alerts", count: totalAlertsCount, isAlert: true },
          ].map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-bold transition cursor-pointer ${
                  active
                    ? "bg-white dark:bg-slate-900 text-slate-950 dark:text-white shadow-xs"
                    : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                }`}
              >
                <span>{tab.label}</span>
                <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-extrabold tabular-nums ${
                  tab.isAlert && tab.count > 0
                    ? "bg-amber-500 text-white"
                    : active
                    ? "bg-indigo-50 text-indigo-700 dark:bg-indigo-950/70 dark:text-indigo-300"
                    : "bg-slate-200/70 text-slate-600 dark:bg-slate-700 dark:text-slate-300"
                }`}>
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Tab Content 1: Telecaller Leaderboard */}
      {activeTab === "telecallers" && (
        <div className="rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xs overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200/80 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-slate-950 dark:text-white">Telecaller Leaderboard &amp; Disbursed Volume</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Disbursed loans, principal &amp; net payout attributed per telecaller alongside calls &amp; conversions.
              </p>
            </div>
            {Number(tSummary.directOrReloanDisbursedLoans || 0) > 0 && (
              <span className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-1.5 text-xs text-slate-700 dark:text-slate-300">
                Direct / Reloan (no telecaller): <strong>{tSummary.directOrReloanDisbursedLoans}</strong> loans · <strong>{formatInr(tSummary.directOrReloanDisbursedPrincipal)}</strong>
              </span>
            )}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50/90 dark:bg-slate-800/60 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                  <th className="px-5 py-3.5">Rank</th>
                  <th className="px-5 py-3.5">Telecaller</th>
                  <th className="px-5 py-3.5 text-center">Disbursed</th>
                  <th className="px-5 py-3.5 text-right">Principal</th>
                  <th className="px-5 py-3.5 text-right">Net Disbursed</th>
                  <th className="px-5 py-3.5 text-center">Calls</th>
                  <th className="px-5 py-3.5">Dispositions</th>
                  <th className="px-5 py-3.5 text-center">Leads / Credit</th>
                  <th className="px-5 py-3.5 text-right">Conv. %</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                {loading && filteredTelecallers.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="px-6 py-12 text-center text-slate-500">
                      Loading telecaller performance...
                    </td>
                  </tr>
                ) : filteredTelecallers.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="px-6 py-12 text-center text-slate-500">
                      No telecaller call or disbursement activity found for this period.
                    </td>
                  </tr>
                ) : (
                  filteredTelecallers.map((t) => (
                    <tr key={t.actor} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors">
                      <td className="px-5 py-3.5">
                        <span className={`inline-flex items-center justify-center h-7 min-w-7 px-2 rounded-lg border text-xs font-bold ${rankBadgeClass(t.rank)}`}>
                          {t.rank === 1 ? <Award className="h-3.5 w-3.5 mr-1" /> : null}
                          #{t.rank}
                        </span>
                      </td>
                      <td className="px-5 py-3.5">
                        <div className="flex items-center gap-3">
                          <div className="h-9 w-9 rounded-xl bg-gradient-to-br from-indigo-500 to-blue-600 text-white text-xs font-bold flex items-center justify-center shrink-0 shadow-xs">
                            {getInitials(t.actor)}
                          </div>
                          <div>
                            <p className="font-bold text-slate-950 dark:text-white leading-tight">{t.actor}</p>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400">
                              Avg call: {t.avgCallDurationSec > 0 ? `${t.avgCallDurationSec}s` : "—"}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="px-5 py-3.5 text-center">
                        <span className="inline-flex items-center rounded-lg bg-emerald-50 dark:bg-emerald-950/60 px-2.5 py-1 text-xs font-extrabold text-emerald-700 dark:text-emerald-300 tabular-nums">
                          {t.disbursedLoans || 0}
                        </span>
                      </td>
                      <td className="px-5 py-3.5 text-right font-bold text-slate-900 dark:text-white tabular-nums">
                        {formatInr(t.disbursedPrincipalAmount)}
                      </td>
                      <td className="px-5 py-3.5 text-right font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
                        {formatInr(t.disbursedNetAmount)}
                      </td>
                      <td className="px-5 py-3.5 text-center font-bold text-slate-900 dark:text-white tabular-nums">
                        {t.totalCalls}
                      </td>
                      <td className="px-5 py-3.5">
                        <div className="flex flex-wrap gap-1.5 text-[11px]">
                          <span className="rounded-md bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-400 px-2 py-0.5 font-semibold">
                            Interested: {t.interestedCalls}
                          </span>
                          <span className="rounded-md bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-400 px-2 py-0.5 font-semibold">
                            Callback: {t.callbackCalls}
                          </span>
                          <span className="rounded-md bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300 px-2 py-0.5 font-semibold">
                            Unreachable: {t.notReachableCalls}
                          </span>
                          {t.notInterestedCalls > 0 && (
                            <span className="rounded-md bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-400 px-2 py-0.5 font-semibold">
                              Not Int.: {t.notInterestedCalls}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-5 py-3.5 text-center font-medium text-slate-700 dark:text-slate-300 tabular-nums">
                        {t.totalAssignedLeads} / <span className="text-emerald-600 dark:text-emerald-400 font-bold">{t.convertedLeads}</span>
                      </td>
                      <td className="px-5 py-3.5 text-right">
                        <span className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-bold tabular-nums ${
                          t.conversionRate >= 40
                            ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
                            : t.conversionRate >= 20
                            ? "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300"
                            : "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300"
                        }`}>
                          {t.conversionRate}%
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
              {filteredTelecallers.length > 0 && (
                <tfoot>
                  <tr className="bg-slate-50/90 dark:bg-slate-800/80 border-t-2 border-slate-200 dark:border-slate-700 text-sm font-bold text-slate-950 dark:text-white">
                    <td colSpan={2} className="px-5 py-3.5">Telecaller Subtotal</td>
                    <td className="px-5 py-3.5 text-center tabular-nums">{tSummary.telecallerDisbursedLoans || 0}</td>
                    <td className="px-5 py-3.5 text-right tabular-nums">{formatInr(tSummary.telecallerDisbursedPrincipal)}</td>
                    <td className="px-5 py-3.5 text-right text-emerald-700 dark:text-emerald-400 tabular-nums">{formatInr(tSummary.telecallerDisbursedNet)}</td>
                    <td className="px-5 py-3.5 text-center tabular-nums">{tSummary.totalCallsMade || 0}</td>
                    <td colSpan={3} className="px-5 py-3.5 text-right text-xs font-semibold text-slate-500 dark:text-slate-400 tabular-nums">
                      Grand Total (incl. Direct/Reloan): {tSummary.totalDisbursedLoans || 0} loans · {formatInr(tSummary.totalDisbursedPrincipal)}
                    </td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </div>
      )}

      {/* Tab Content 2: Per-Day Disbursements Breakdown */}
      {activeTab === "daily" && (
        <div className="rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xs overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200/80 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-slate-950 dark:text-white">Per-Day Telecaller Disbursement Breakdown</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Date-wise disbursed count, principal sanctioned, and net payout per telecaller.
              </p>
            </div>
            <select
              value={selectedDailyActor}
              onChange={(e) => setSelectedDailyActor(e.target.value)}
              className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100 outline-none"
              aria-label="Filter by telecaller"
            >
              <option value="all">All Staff &amp; Direct ({dailyActors.length})</option>
              {dailyActors.map((actor) => (
                <option key={actor} value={actor}>{actor}</option>
              ))}
            </select>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50/90 dark:bg-slate-800/60 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                  <th className="px-6 py-3.5">Disbursed Date</th>
                  <th className="px-6 py-3.5">Telecaller / Channel</th>
                  <th className="px-6 py-3.5 text-center">Channel</th>
                  <th className="px-6 py-3.5 text-center">Loans Disbursed</th>
                  <th className="px-6 py-3.5 text-right">Principal Amount</th>
                  <th className="px-6 py-3.5 text-right">Net Disbursed</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                {filteredDailyDisbursements.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-6 py-12 text-center text-slate-500">
                      No disbursements recorded for this period.
                    </td>
                  </tr>
                ) : (
                  filteredDailyDisbursements.map((row) => (
                    <tr key={`${row.date}-${row.actor}`} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors">
                      <td className="px-6 py-3.5 font-semibold text-slate-900 dark:text-white whitespace-nowrap">
                        {formatDateLabel(row.date)}
                      </td>
                      <td className="px-6 py-3.5 font-bold text-slate-950 dark:text-white">
                        {row.actor}
                      </td>
                      <td className="px-6 py-3.5 text-center">
                        <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                          row.isTelecaller
                            ? "bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300"
                            : "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300"
                        }`}>
                          {row.isTelecaller ? "Telecaller" : "Direct / Reloan"}
                        </span>
                      </td>
                      <td className="px-6 py-3.5 text-center font-extrabold text-slate-900 dark:text-white tabular-nums">
                        {row.disbursedLoans}
                      </td>
                      <td className="px-6 py-3.5 text-right font-bold text-slate-900 dark:text-white tabular-nums">
                        {formatInr(row.principalAmount)}
                      </td>
                      <td className="px-6 py-3.5 text-right font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
                        {formatInr(row.netDisbursedAmount)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
              {filteredDailyDisbursements.length > 0 && (
                <tfoot>
                  <tr className="bg-slate-50/90 dark:bg-slate-800/80 border-t-2 border-slate-200 dark:border-slate-700 text-sm font-bold text-slate-950 dark:text-white">
                    <td colSpan={3} className="px-6 py-3.5">Total ({selectedDailyActor === "all" ? "All" : selectedDailyActor})</td>
                    <td className="px-6 py-3.5 text-center tabular-nums">{filteredDailyTotals.loans}</td>
                    <td className="px-6 py-3.5 text-right tabular-nums">{formatInr(filteredDailyTotals.principal)}</td>
                    <td className="px-6 py-3.5 text-right text-emerald-700 dark:text-emerald-400 tabular-nums">{formatInr(filteredDailyTotals.net)}</td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </div>
      )}

      {/* Tab Content 3: Credit Manager Scorecard */}
      {activeTab === "credit" && (
        <div className="rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xs overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200/80 dark:border-slate-800">
            <h2 className="text-base font-bold text-slate-950 dark:text-white">Credit Manager Decision &amp; SLA Scorecard</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              CAM sheets prepared, sanctions issued, approval/rejection ratio, and processing turnaround time.
            </p>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50/90 dark:bg-slate-800/60 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                  <th className="px-6 py-3.5">Rank</th>
                  <th className="px-6 py-3.5">Credit Manager</th>
                  <th className="px-6 py-3.5 text-center">CAM Sheets</th>
                  <th className="px-6 py-3.5 text-center">Sanctions</th>
                  <th className="px-6 py-3.5 text-right">Avg Approved</th>
                  <th className="px-6 py-3.5 text-center">Decisions</th>
                  <th className="px-6 py-3.5 text-center">Avg SLA</th>
                  <th className="px-6 py-3.5 text-right">Approval Rate</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                {filteredCreditManagers.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-6 py-12 text-center text-slate-500">
                      No credit manager activity recorded for this period.
                    </td>
                  </tr>
                ) : (
                  filteredCreditManagers.map((c) => (
                    <tr key={c.managerName} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors">
                      <td className="px-6 py-3.5">
                        <span className={`inline-flex items-center justify-center h-7 min-w-7 px-2 rounded-lg border text-xs font-bold ${rankBadgeClass(c.rank)}`}>
                          #{c.rank}
                        </span>
                      </td>
                      <td className="px-6 py-3.5">
                        <div className="flex items-center gap-3">
                          <div className="h-9 w-9 rounded-xl bg-gradient-to-br from-purple-500 to-indigo-600 text-white text-xs font-bold flex items-center justify-center shrink-0">
                            {getInitials(c.managerName)}
                          </div>
                          <span className="font-bold text-slate-950 dark:text-white">{c.managerName}</span>
                        </div>
                      </td>
                      <td className="px-6 py-3.5 text-center font-semibold text-slate-900 dark:text-white tabular-nums">
                        {c.camCount}
                      </td>
                      <td className="px-6 py-3.5 text-center font-semibold text-slate-900 dark:text-white tabular-nums">
                        {c.sanctionCount}
                      </td>
                      <td className="px-6 py-3.5 text-right font-semibold text-slate-900 dark:text-white tabular-nums">
                        {c.avgApprovedAmount > 0 ? formatInr(c.avgApprovedAmount) : "—"}
                      </td>
                      <td className="px-6 py-3.5 text-center">
                        <div className="inline-flex items-center gap-2 text-xs font-bold">
                          <span className="rounded-md bg-emerald-50 dark:bg-emerald-950/60 px-2 py-0.5 text-emerald-700 dark:text-emerald-400">
                            {c.approvedCount} Approved
                          </span>
                          <span className="rounded-md bg-rose-50 dark:bg-rose-950/60 px-2 py-0.5 text-rose-700 dark:text-rose-400">
                            {c.rejectedCount} Rejected
                          </span>
                        </div>
                      </td>
                      <td className="px-6 py-3.5 text-center font-semibold text-purple-600 dark:text-purple-400 tabular-nums">
                        {formatDurationMins(c.avgProcessingMins)}
                      </td>
                      <td className="px-6 py-3.5 text-right">
                        <span className="inline-flex items-center rounded-full bg-emerald-100 dark:bg-emerald-950 px-2.5 py-1 text-xs font-bold text-emerald-800 dark:text-emerald-300 tabular-nums">
                          {c.approvalRate}%
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Tab Content 4: Delay & Bottleneck Alerts */}
      {activeTab === "bottlenecks" && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Uncontacted Leads Warning */}
          <div className="rounded-2xl border border-slate-200/90 border-t-4 border-t-amber-500 dark:border-slate-800 dark:border-t-amber-500 bg-white dark:bg-slate-900 p-5 shadow-xs">
            <div className="flex items-center justify-between gap-3 mb-4">
              <div className="flex items-center gap-3">
                <div className="h-9 w-9 rounded-xl bg-amber-100 dark:bg-amber-950 text-amber-700 dark:text-amber-400 flex items-center justify-center shrink-0">
                  <AlertTriangle className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-950 dark:text-white">Uncontacted Leads (&gt; 30m)</h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">Assigned leads with no logged call over 30 minutes.</p>
                </div>
              </div>
              <span className="rounded-full bg-amber-100 dark:bg-amber-950 px-2.5 py-0.5 text-xs font-bold text-amber-800 dark:text-amber-300 tabular-nums">
                {bottlenecks?.uncontactedCount || 0}
              </span>
            </div>

            {!bottlenecks?.uncontactedLeads || bottlenecks.uncontactedLeads.length === 0 ? (
              <div className="flex items-center gap-2 text-sm text-emerald-700 dark:text-emerald-400 font-medium bg-emerald-50 dark:bg-emerald-950/40 p-4 rounded-xl">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>All assigned leads contacted within the 30-minute SLA.</span>
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-96 overflow-y-auto pr-1">
                {bottlenecks.uncontactedLeads.map((item) => (
                  <div key={item.id} className="py-3 flex items-center justify-between gap-3 text-sm">
                    <div className="min-w-0">
                      <p className="font-bold text-slate-950 dark:text-white truncate">
                        {item.id} · {item.name}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {item.phone || "No phone"} · Assigned: <strong className="text-slate-700 dark:text-slate-300">{item.assignedTo}</strong>
                      </p>
                    </div>
                    <span className="shrink-0 rounded-full bg-amber-100 dark:bg-amber-950 px-2.5 py-0.5 text-xs font-bold text-amber-800 dark:text-amber-300 tabular-nums">
                      {formatDurationMins(item.uncontactedMins)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Pending Credit Reviews Warning */}
          <div className="rounded-2xl border border-slate-200/90 border-t-4 border-t-purple-500 dark:border-slate-800 dark:border-t-purple-500 bg-white dark:bg-slate-900 p-5 shadow-xs">
            <div className="flex items-center justify-between gap-3 mb-4">
              <div className="flex items-center gap-3">
                <div className="h-9 w-9 rounded-xl bg-purple-100 dark:bg-purple-950 text-purple-700 dark:text-purple-400 flex items-center justify-center shrink-0">
                  <Clock className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-950 dark:text-white">Stalled Credit Reviews (&gt; 2h)</h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">Pending in credit review queue over 2 hours.</p>
                </div>
              </div>
              <span className="rounded-full bg-rose-100 dark:bg-rose-950 px-2.5 py-0.5 text-xs font-bold text-rose-800 dark:text-rose-300 tabular-nums">
                {bottlenecks?.pendingCreditCount || 0}
              </span>
            </div>

            {!bottlenecks?.pendingCreditReviews || bottlenecks.pendingCreditReviews.length === 0 ? (
              <div className="flex items-center gap-2 text-sm text-emerald-700 dark:text-emerald-400 font-medium bg-emerald-50 dark:bg-emerald-950/40 p-4 rounded-xl">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>No applications stalled in the Credit Manager queue.</span>
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-96 overflow-y-auto pr-1">
                {bottlenecks.pendingCreditReviews.map((item) => (
                  <div key={item.id} className="py-3 flex items-center justify-between gap-3 text-sm">
                    <div className="min-w-0">
                      <p className="font-bold text-slate-950 dark:text-white truncate">
                        {item.id} · {item.name}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Loan: <strong>{formatInr(item.loanAmount)}</strong> · {item.assignedTo}
                      </p>
                    </div>
                    <span className="shrink-0 rounded-full bg-rose-100 dark:bg-rose-950 px-2.5 py-0.5 text-xs font-bold text-rose-800 dark:text-rose-300 tabular-nums">
                      {formatDurationMins(item.pendingMins)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
export default TeamPerformanceDashboard;
