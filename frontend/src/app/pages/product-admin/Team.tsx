import React, { useState, useEffect, useMemo, useCallback } from "react";
import { useOutletContext } from "react-router-dom";
import { motion, AnimatePresence } from "motion/react";
import {
  Search,
  Trophy,
  Clock,
  Briefcase,
  Users,
  UserCheck,
  Zap,
  RefreshCw,
  X,
  AlertCircle,
  Sparkles,
  Phone,
  Mail,
  GraduationCap,
  FileText,
  Eye,
  User,
  PhoneCall,
  IndianRupee,
  Power,
  UserX,
} from "lucide-react";
import { apiGet, apiPatch, apiPost } from "../../lib/api";
import { TeamPerformanceDashboard } from "../TeamPerformanceDashboard";

type WorkExperience = {
  role: string;
  company: string;
  duration: string;
  highlights: string[];
};

type EducationItem = {
  degree: string;
  year: string;
};

type TelecallerPerfRow = {
  actor: string;
  totalCalls: number;
  convertedLeads: number;
  conversionRate: number;
  disbursedLoans: number;
  disbursedPrincipalAmount: number;
  disbursedNetAmount: number;
  lastCallAt?: string | null;
};

type TeamMember = {
  id: string;
  rawId: number;
  tenantSlug: string;
  name: string;
  email: string;
  role: string;
  onDuty: boolean;
  isActive: boolean;
  products: string[];
  lastActivityAt: string | null;
  disbursedLoans: number;
  disbursedPrincipalAmount: number;
  totalCalls: number;
  convertedLeads: number;
  conversionRate: number;
  avatar?: string;
  aboutMe?: string;
  phone?: string;
  experience?: WorkExperience[];
  education?: EducationItem[];
  skills?: string[];
  personalInfo?: {
    fatherName: string;
    dob: string;
    nationality: string;
    languages: string;
    address: string;
  };
};

function getAgentKey(value: string | undefined | null): string {
  if (!value) return "";
  const rawLower = String(value).trim().toLowerCase();
  if (rawLower === "support@waqtfinance.com" || rawLower === "telecaller@waqtfinance.com") {
    return "waqtplaceholder";
  }
  if (
    rawLower === "support@waqtmoney.in" ||
    rawLower.includes("support telecaller (all leads)") ||
    rawLower === "support telecaller"
  ) {
    return "shivani";
  }
  let str = rawLower;
  if (str.includes("@")) {
    str = str.split("@")[0];
  }
  str = str.replace(/[^a-z0-9]/g, "");
  if (str.startsWith("shruti")) return "shrutisingh";
  if (str.startsWith("stella") || str.startsWith("nandini") || str.startsWith("nandni")) return "nandini";
  if (str.startsWith("kajal")) return "kajal";
  if (str.startsWith("bharti")) return "bharti";
  if (str.startsWith("shivani")) return "shivani";
  return str;
}

function formatInr(amount: number | undefined | null) {
  return `₹${Math.round(Number(amount || 0)).toLocaleString("en-IN")}`;
}

function formatActivityTime(value: string | null | undefined) {
  if (!value) return "No recent activity";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return "—";
  return parsed.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
    timeZone: "Asia/Kolkata",
  });
}

const STATIC_PROFILES: Record<string, Partial<TeamMember>> = {
  nandini: {
    phone: "+91 92174 02920",
    avatar: "/nandini.jpg",
    aboutMe:
      "Commerce Graduate with experience in Sales, Credit Card Sales and Loan Sales. Skilled in customer acquisition, lead generation, relationship management, sales conversion and team handling.",
    skills: [
      "Sales & Lead Generation",
      "Loan Sales",
      "Credit Card Sales",
      "Customer Relationship (CRM)",
      "Team Leadership",
      "Communication Skills",
      "Microsoft Excel",
    ],
    experience: [
      {
        company: "HDB Financial Services",
        role: "Sales Executive (Loans)",
        duration: "02 Dec 2025 – 02 Jun 2026 (6 Months)",
        highlights: [
          "Generated and converted leads for loan products.",
          "Assisted customers in selecting suitable loan options.",
          "Achieved monthly sales targets through customer engagement.",
        ],
      },
      {
        company: "My Money Mantra",
        role: "Relationship Manager (Loan Sales)",
        duration: "03 Mar 2025 – 20 Nov 2025 (9 Months)",
        highlights: [
          "Handled sales of personal and business loan products.",
          "Guided customers through the loan application process.",
          "Built strong customer relationships to increase conversions.",
        ],
      },
      {
        company: "Teleone Enterprise",
        role: "Axis Bank Credit Card Process",
        duration: "01 Feb 2024 – 08 Feb 2025 (1 Year)",
        highlights: [
          "Promoted Axis Bank credit cards to potential customers.",
          "Generated leads and converted prospects into customers.",
        ],
      },
    ],
    education: [
      { degree: "Bachelor of Commerce (B.Com)", year: "Completed 2022" },
      { degree: "Intermediate", year: "Completed 2019" },
      { degree: "High School", year: "Completed 2017" },
    ],
    personalInfo: {
      fatherName: "Lt. Satish Gupta",
      dob: "05-09-2001",
      nationality: "Indian",
      languages: "Hindi, English",
      address: "H-15 Noida Sector 63",
    },
  },
  bharti: {
    avatar: "/bharti.jpg",
    aboutMe:
      "Customer-focused Sales and Telecalling professional with extensive experience in loan origination, telephonic verification, lead qualification, and CRM documentation.",
    skills: [
      "Sales & Lead Generation",
      "Loan Sales",
      "Customer Relationship (CRM)",
      "Documentation & KYC Verification",
      "Communication Skills",
      "Microsoft Excel",
    ],
  },
};

export function Team() {
  const context = useOutletContext<{ activeProduct?: string }>() || {};
  const activeProduct = context.activeProduct || "Payday Loan (Standard)";

  const [telecallers, setTelecallers] = useState<any[]>([]);
  const [perfSummary, setPerfSummary] = useState<any>({});
  const [perfRows, setPerfRows] = useState<TelecallerPerfRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [rosterError, setRosterError] = useState<string | null>(null);
  const [togglingUserId, setTogglingUserId] = useState<number | null>(null);
  const [confirmRemoveId, setConfirmRemoveId] = useState<number | null>(null);
  const [removingUserId, setRemovingUserId] = useState<number | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [dutyFilter, setDutyFilter] = useState("all");
  const [selectedMemberId, setSelectedMemberId] = useState<string | null>(null);
  const [activeMainTab, setActiveMainTab] = useState<"performance" | "roster">("performance");
  const [refreshTrigger, setRefreshTrigger] = useState(0);

  const fetchTeamAndMetrics = useCallback(async () => {
    setLoading(true);
    setRosterError(null);
    try {
      const [rosterRes, perfRes] = await Promise.allSettled([
        apiGet<any[]>("/superadmin/telecallers?tenantSlug=all"),
        apiGet<any>("/performance/telecallers?period=last30days"),
      ]);

      if (rosterRes.status === "fulfilled" && Array.isArray(rosterRes.value)) {
        setTelecallers(rosterRes.value);
      } else {
        setRosterError("Could not load telecaller roster from server.");
        console.error("Failed to load telecallers list:", rosterRes.status === "rejected" ? rosterRes.reason : "Invalid response");
      }

      if (perfRes.status === "fulfilled" && perfRes.value) {
        setPerfSummary(perfRes.value.summary || {});
        setPerfRows(Array.isArray(perfRes.value.telecallers) ? perfRes.value.telecallers : []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchTeamAndMetrics();
  }, [fetchTeamAndMetrics]);

  const handleRefreshAll = () => {
    fetchTeamAndMetrics();
    setRefreshTrigger((prev) => prev + 1);
  };

  const handleToggleDuty = async (member: TeamMember, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    if (!member.rawId) return;
    const nextDuty = !member.onDuty;
    setTogglingUserId(member.rawId);
    try {
      await apiPost("/superadmin/telecallers/status", {
        tenantSlug: member.tenantSlug || "waqtfinance",
        userId: member.rawId,
        onDuty: nextDuty,
      });
      setTelecallers((prev) =>
        prev.map((row) =>
          Number(row.id) === member.rawId ? { ...row, on_duty: nextDuty ? 1 : 0 } : row,
        ),
      );
    } catch (err) {
      console.error("Failed to toggle duty status:", err);
      setRosterError("Failed to update duty status. Please try again.");
    } finally {
      setTogglingUserId(null);
    }
  };

  const handleDeactivateMember = async (member: TeamMember, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    if (!member.rawId) return;
    setRemovingUserId(member.rawId);
    try {
      await apiPatch(`/superadmin/users/${member.rawId}`, {
        tenantSlug: member.tenantSlug || "waqtfinance",
        is_active: false,
      });
      setTelecallers((prev) => prev.filter((row) => Number(row.id) !== member.rawId));
      if (selectedMemberId === member.id) {
        setSelectedMemberId(null);
      }
      setConfirmRemoveId(null);
    } catch (err) {
      console.error("Failed to remove telecaller from roster:", err);
      setRosterError("Failed to remove telecaller. Please try again.");
    } finally {
      setRemovingUserId(null);
    }
  };

  const perfByKey = useMemo(() => {
    const map = new Map<string, TelecallerPerfRow>();
    for (const row of perfRows) {
      const key = getAgentKey(row.actor);
      if (key && !map.has(key)) {
        map.set(key, row);
      }
    }
    return map;
  }, [perfRows]);

  const teamList = useMemo<TeamMember[]>(() => {
    return telecallers
      .filter((t) => {
        if (Number(t.is_active ?? 1) !== 1) return false;
        const email = String(t.email || "").trim().toLowerCase();
        if (email.startsWith("telecaller@") || email === "support@waqtfinance.com") return false;
        return true;
      })
      .map((t) => {
        const cleanEmail = String(t.email || "").trim().toLowerCase();
        const displayName = cleanEmail === "support@waqtmoney.in"
          ? "Shivani"
          : String(t.name || t.username || t.email || "Telecaller").trim();
        const nameKey = getAgentKey(displayName);
        const emailKey = getAgentKey(t.email);
        const perf = perfByKey.get(nameKey) || perfByKey.get(emailKey);
        const profileExtra = STATIC_PROFILES[nameKey] || STATIC_PROFILES[emailKey] || {};

        return {
          id: `TM-${t.id}`,
          rawId: Number(t.id),
          tenantSlug: String(t.tenantSlug || "waqtfinance"),
          name: displayName,
          email: String(t.email || "").trim(),
          role: "Sales & Support Telecaller",
          onDuty: Boolean(Number(t.on_duty ?? t.is_on_duty ?? 0)),
          isActive: Boolean(Number(t.is_active ?? 1)),
          products: Array.isArray(t.products) ? t.products : [],
          lastActivityAt: perf?.lastCallAt || t.last_assigned_at || null,
          disbursedLoans: Number(perf?.disbursedLoans || 0),
          disbursedPrincipalAmount: Number(perf?.disbursedPrincipalAmount || 0),
          totalCalls: Number(perf?.totalCalls || 0),
          convertedLeads: Number(perf?.convertedLeads || 0),
          conversionRate: Number(perf?.conversionRate || 0),
          avatar: profileExtra.avatar,
          aboutMe: profileExtra.aboutMe,
          phone: profileExtra.phone,
          experience: profileExtra.experience,
          education: profileExtra.education,
          skills: profileExtra.skills,
          personalInfo: profileExtra.personalInfo,
        };
      });
  }, [telecallers, perfByKey]);

  const selectedMember = useMemo(
    () => (selectedMemberId ? teamList.find((m) => m.id === selectedMemberId) || null : null),
    [teamList, selectedMemberId],
  );

  const filteredTeam = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return teamList.filter((t) => {
      const matchesSearch =
        !q ||
        t.name.toLowerCase().includes(q) ||
        t.role.toLowerCase().includes(q) ||
        t.email.toLowerCase().includes(q);
      const matchesDuty =
        dutyFilter === "all" || (dutyFilter === "present" ? t.onDuty : !t.onDuty);
      return matchesSearch && matchesDuty;
    });
  }, [teamList, searchQuery, dutyFilter]);

  const leaderboard = useMemo(() => {
    return [...teamList].sort(
      (a, b) =>
        b.disbursedLoans - a.disbursedLoans ||
        b.disbursedPrincipalAmount - a.disbursedPrincipalAmount ||
        b.convertedLeads - a.convertedLeads ||
        b.totalCalls - a.totalCalls,
    );
  }, [teamList]);

  const kpis = useMemo(() => {
    const totalMembers = teamList.length;
    const onDutyMembers = teamList.filter((t) => t.onDuty).length;
    const totalDisbursedLoans = Number(
      perfSummary.telecallerDisbursedLoans ??
      teamList.reduce((sum, t) => sum + t.disbursedLoans, 0),
    );
    const totalDisbursedPrincipal = Number(
      perfSummary.telecallerDisbursedPrincipal ??
      teamList.reduce((sum, t) => sum + t.disbursedPrincipalAmount, 0),
    );
    const totalCallsMade = Number(
      perfSummary.totalCallsMade ??
      teamList.reduce((sum, t) => sum + t.totalCalls, 0),
    );
    const overallConversionRate = Number(perfSummary.overallConversionRate ?? 0);
    const totalConvertedLeads = Number(perfSummary.totalConvertedLeads ?? 0);

    return {
      totalMembers,
      onDutyMembers,
      totalDisbursedLoans,
      totalDisbursedPrincipal,
      totalCallsMade,
      overallConversionRate,
      totalConvertedLeads,
    };
  }, [teamList, perfSummary]);

  const getInitials = (name: string) => {
    if (!name) return "T";
    return name
      .split(/\s+/)
      .filter(Boolean)
      .map((n) => n[0])
      .join("")
      .substring(0, 2)
      .toUpperCase();
  };

  const getRankBadge = (index: number) => {
    if (index === 0) return { bg: "bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/30", label: "#1 Top" };
    if (index === 1) return { bg: "bg-slate-200/80 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-300", label: "#2 Rank" };
    if (index === 2) return { bg: "bg-orange-500/10 text-orange-600 dark:text-orange-400 border-orange-500/30", label: "#3 Rank" };
    return { bg: "bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 border-indigo-500/20", label: `#${index + 1}` };
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 15 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3 }}
      className="space-y-6"
    >
      {/* Top Operations Header */}
      <div className="relative overflow-hidden bg-white/90 dark:bg-slate-900/90 border border-indigo-500/25 dark:border-indigo-500/35 p-4.5 rounded-2xl backdrop-blur-md flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 shadow-sm">
        <div className="absolute top-0 left-0 right-0 h-1 bg-gradient-to-r from-amber-500 via-indigo-500 to-purple-500" />
        <div className="absolute inset-0 bg-gradient-to-br from-amber-500/5 via-indigo-500/2 to-transparent pointer-events-none" />

        <div className="relative z-10 flex flex-col sm:flex-row sm:items-center gap-3">
          <div>
            <div className="flex items-center gap-2">
              <span className="text-[10px] font-black uppercase tracking-wider text-amber-600 dark:text-amber-400">
                Team &amp; Performance
              </span>
              <span className="text-slate-300 dark:text-slate-700">•</span>
              <span className="bg-gradient-to-r from-indigo-500 to-purple-600 text-white px-2.5 py-0.5 rounded-lg font-black text-[9px] uppercase tracking-wider shadow-xs">
                {activeProduct}
              </span>
            </div>
            <h1 className="text-xl font-black text-slate-950 dark:text-white tracking-tight flex items-center gap-2 mt-0.5">
              <span>Team Operations Center</span>
              <Briefcase className="w-5 h-5 text-indigo-500" />
            </h1>
          </div>
        </div>

        {/* Main Section Switcher */}
        <div className="relative z-10 flex items-center gap-2 bg-slate-100 dark:bg-slate-800/80 p-1 rounded-xl">
          <button
            type="button"
            onClick={() => setActiveMainTab("performance")}
            className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-black transition cursor-pointer ${
              activeMainTab === "performance"
                ? "bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-xs"
                : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
            }`}
          >
            <Zap className="w-4 h-4" />
            <span>Staff Performance &amp; Scorecards</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveMainTab("roster")}
            className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-black transition cursor-pointer ${
              activeMainTab === "roster"
                ? "bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-xs"
                : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
            }`}
          >
            <Users className="w-4 h-4" />
            <span>Team Roster ({teamList.length})</span>
          </button>
        </div>

        {/* Refresh Button */}
        <div className="relative z-10 flex items-center gap-3">
          <button
            type="button"
            onClick={handleRefreshAll}
            disabled={loading}
            className="inline-flex h-9 items-center justify-center gap-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3.5 text-xs font-extrabold text-slate-700 dark:text-slate-300 transition hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60 cursor-pointer shadow-xs"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            <span>Sync Data</span>
          </button>
        </div>
      </div>

      {/* Main Tab Content */}
      {activeMainTab === "performance" ? (
        <TeamPerformanceDashboard embedded refreshTrigger={refreshTrigger} />
      ) : (
        <>
          {rosterError && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 dark:border-amber-900/50 dark:bg-amber-950/30 px-4 py-2.5 flex items-center justify-between text-xs font-semibold text-amber-800 dark:text-amber-300">
              <div className="flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{rosterError}</span>
              </div>
              <button onClick={handleRefreshAll} className="underline hover:no-underline cursor-pointer">
                Retry
              </button>
            </div>
          )}

          {/* KPI Cards Grid (Live Data Only) */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            {[
              {
                label: "Active Telecallers",
                value: loading ? "..." : kpis.totalMembers,
                desc: "Active sales & support roster",
                icon: Users,
                accentClasses:
                  "border border-blue-200/90 dark:border-blue-900/60 border-t-4 border-t-blue-500 border-l-4 border-l-blue-500 bg-gradient-to-br from-blue-500/10 via-blue-500/5 to-white dark:from-blue-950/40 dark:via-slate-900 dark:to-slate-900",
                iconBg:
                  "bg-blue-100/80 dark:bg-blue-900/40 text-blue-600 dark:text-blue-300 border border-blue-200 dark:border-blue-700/60 shadow-xs",
                numColor: "text-blue-700 dark:text-blue-400",
              },
              {
                label: "On Duty Right Now",
                value: loading ? "..." : `${kpis.onDutyMembers} On Duty`,
                desc: "Receiving round-robin leads",
                icon: UserCheck,
                accentClasses:
                  "border border-emerald-200/90 dark:border-emerald-900/60 border-t-4 border-t-emerald-500 border-l-4 border-l-emerald-500 bg-gradient-to-br from-emerald-500/10 via-emerald-500/5 to-white dark:from-emerald-950/40 dark:via-slate-900 dark:to-slate-900",
                iconBg:
                  "bg-emerald-100/80 dark:bg-emerald-900/40 text-emerald-600 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-700/60 shadow-xs",
                numColor: "text-emerald-700 dark:text-emerald-400",
              },
              {
                label: "Loans Disbursed (30d)",
                value: loading ? "..." : `${kpis.totalDisbursedLoans} Disbursed`,
                desc: `${formatInr(kpis.totalDisbursedPrincipal)} principal via telecallers`,
                icon: IndianRupee,
                accentClasses:
                  "border border-purple-200/90 dark:border-purple-900/60 border-t-4 border-t-purple-500 border-l-4 border-l-purple-500 bg-gradient-to-br from-purple-500/10 via-purple-500/5 to-white dark:from-purple-950/40 dark:via-slate-900 dark:to-slate-900",
                iconBg:
                  "bg-purple-100/80 dark:bg-purple-900/40 text-purple-600 dark:text-purple-300 border border-purple-200 dark:border-purple-700/60 shadow-xs",
                numColor: "text-purple-700 dark:text-purple-400",
              },
              {
                label: "Calls & Credit Sent (30d)",
                value: loading ? "..." : `${kpis.totalCallsMade} Calls`,
                desc: `${kpis.totalConvertedLeads} sent to credit (${kpis.overallConversionRate}%)`,
                icon: PhoneCall,
                accentClasses:
                  "border border-amber-200/90 dark:border-amber-900/60 border-t-4 border-t-amber-500 border-l-4 border-l-amber-500 bg-gradient-to-br from-amber-500/10 via-amber-500/5 to-white dark:from-amber-950/40 dark:via-slate-900 dark:to-slate-900",
                iconBg:
                  "bg-amber-100/80 dark:bg-amber-900/40 text-amber-600 dark:text-amber-300 border border-amber-200 dark:border-amber-700/60 shadow-xs",
                numColor: "text-amber-700 dark:text-amber-400",
              },
            ].map((card) => {
              const Icon = card.icon;
              return (
                <div
                  key={card.label}
                  className={`relative overflow-hidden ${card.accentClasses} rounded-2xl p-4 flex flex-col justify-between shadow-sm hover:shadow-md hover:-translate-y-0.5 transition-all duration-200 group`}
                >
                  <div className="relative z-10 flex items-center justify-between">
                    <span className="text-[10px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      {card.label}
                    </span>
                    <div className={`p-2 rounded-xl ${card.iconBg}`}>
                      <Icon className="w-4 h-4" />
                    </div>
                  </div>
                  <div className="relative z-10 mt-3">
                    <h3 className={`text-2xl font-black ${card.numColor} tracking-tight tabular-nums`}>
                      {card.value}
                    </h3>
                    <p className="text-[10px] font-extrabold text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                      {card.desc}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Search & Duty Filters */}
          <div className="bg-white/90 dark:bg-slate-900/90 border border-slate-200/80 dark:border-slate-800 p-4 rounded-2xl backdrop-blur-md flex flex-col md:flex-row md:items-center justify-between gap-4 shadow-xs">
            <div className="relative flex-1 max-w-md">
              <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
              <input
                type="text"
                placeholder="Search by agent name or email..."
                className="w-full h-10 pl-10 pr-10 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 text-xs font-bold text-slate-900 dark:text-white placeholder:text-slate-400 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/10 transition"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
              {searchQuery && (
                <button
                  onClick={() => setSearchQuery("")}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 transition cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-3 justify-end">
              <select
                value={dutyFilter}
                onChange={(e) => setDutyFilter(e.target.value)}
                className="h-10 px-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-extrabold text-slate-700 dark:text-slate-200 outline-none cursor-pointer focus:border-indigo-500 transition"
              >
                <option value="all">All Duty Statuses</option>
                <option value="present">On Duty Only</option>
                <option value="absent">Off Duty Only</option>
              </select>
            </div>
          </div>

          {loading ? (
            <div className="py-24 flex flex-col items-center justify-center gap-3 text-slate-400 dark:text-slate-500">
              <span className="w-6 h-6 rounded-full border-2 border-indigo-600 border-t-transparent animate-spin" />
              <span className="text-xs font-extrabold uppercase tracking-wider">Syncing live telecaller roster...</span>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              {/* Team Members List */}
              <div className="lg:col-span-2 bg-white/90 dark:bg-slate-900/90 border border-slate-200/80 dark:border-slate-800 rounded-2xl p-5 shadow-xs backdrop-blur-md space-y-4">
                <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
                  <div>
                    <h3 className="text-xs font-black text-slate-900 dark:text-white uppercase tracking-wider">
                      Telecaller Roster &amp; Live Duty Controls
                    </h3>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      Click the duty badge to switch round-robin lead routing On/Off Duty.
                    </p>
                  </div>
                  <span className="bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 text-[10px] font-black px-2.5 py-0.5 rounded-full">
                    {filteredTeam.length} members
                  </span>
                </div>

                {filteredTeam.length === 0 ? (
                  <div className="py-16 text-center">
                    <AlertCircle className="w-8 h-8 text-slate-300 dark:text-slate-600 mx-auto mb-3" />
                    <h4 className="text-xs font-black text-slate-900 dark:text-white uppercase tracking-wider">
                      No Telecallers Found
                    </h4>
                    <p className="text-[10px] font-extrabold text-slate-400 mt-1">
                      No active telecaller accounts match your current filters.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {filteredTeam.map((member) => (
                      <div
                        key={member.id}
                        onClick={() => setSelectedMemberId(member.id)}
                        className="p-4 bg-slate-50/70 dark:bg-slate-950/40 border border-slate-200/60 dark:border-slate-800 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:border-indigo-500/40 hover:shadow-md transition duration-200 group cursor-pointer"
                      >
                        <div className="flex items-center gap-3.5 min-w-0">
                          {member.avatar ? (
                            <img
                              src={member.avatar}
                              alt={member.name}
                              className="w-12 h-12 rounded-2xl object-cover border-2 border-indigo-500/30 shadow-xs shrink-0"
                            />
                          ) : (
                            <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-indigo-500 to-purple-600 text-white font-black text-sm flex items-center justify-center shadow-xs shrink-0">
                              {getInitials(member.name)}
                            </div>
                          )}
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <h4 className="text-xs font-black text-slate-900 dark:text-white leading-tight group-hover:text-indigo-600 dark:group-hover:text-indigo-400 transition-colors">
                                {member.name}
                              </h4>
                              {member.products.map((prod) => (
                                <span
                                  key={prod}
                                  className="text-[9px] font-extrabold uppercase bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 px-2 py-0.5 rounded-full border border-indigo-500/20"
                                >
                                  {prod}
                                </span>
                              ))}
                            </div>
                            <span className="text-[11px] text-slate-500 dark:text-slate-400 font-medium block mt-0.5 truncate">
                              {member.email}
                            </span>
                            <div className="flex flex-wrap items-center gap-2 mt-1.5 text-[10px] font-bold">
                              <span className="rounded-md bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 px-2 py-0.5 tabular-nums">
                                {member.disbursedLoans} Disbursed · {formatInr(member.disbursedPrincipalAmount)}
                              </span>
                              <span className="rounded-md bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 px-2 py-0.5 tabular-nums">
                                {member.totalCalls} Calls
                              </span>
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                          <div className="hidden xl:flex flex-col text-right">
                            <span className="text-[9px] font-black text-slate-400 uppercase tracking-wider">Last Activity</span>
                            <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-300 mt-0.5 flex items-center justify-end gap-1">
                              <Clock className="w-3 h-3 text-slate-400" />
                              <span>{formatActivityTime(member.lastActivityAt)}</span>
                            </span>
                          </div>

                          <button
                            type="button"
                            disabled={togglingUserId === member.rawId}
                            onClick={(e) => handleToggleDuty(member, e)}
                            title={member.onDuty ? "Click to mark Off Duty" : "Click to mark On Duty"}
                            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[10px] font-black border shadow-2xs transition cursor-pointer disabled:opacity-60 ${
                              member.onDuty
                                ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30 hover:bg-emerald-500/20"
                                : "bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/30 hover:bg-rose-500/20"
                            }`}
                          >
                            <span
                              className={`w-1.5 h-1.5 rounded-full ${
                                member.onDuty ? "bg-emerald-500 animate-pulse" : "bg-rose-500"
                              }`}
                            />
                            <span>
                              {togglingUserId === member.rawId
                                ? "Updating..."
                                : member.onDuty
                                ? "On Duty"
                                : "Off Duty"}
                            </span>
                            <Power className="w-3 h-3 opacity-70" />
                          </button>

                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedMemberId(member.id);
                            }}
                            className="p-1.5 rounded-xl text-slate-400 hover:text-indigo-600 hover:bg-indigo-500/10 transition cursor-pointer"
                            title="View Details"
                          >
                            <Eye className="w-4 h-4" />
                          </button>

                          {confirmRemoveId === member.rawId ? (
                            <div
                              onClick={(e) => e.stopPropagation()}
                              className="inline-flex items-center gap-1"
                            >
                              <button
                                type="button"
                                disabled={removingUserId === member.rawId}
                                onClick={(e) => handleDeactivateMember(member, e)}
                                className="rounded-lg bg-rose-600 hover:bg-rose-700 px-2 py-1 text-[10px] font-bold text-white cursor-pointer disabled:opacity-60"
                              >
                                {removingUserId === member.rawId ? "..." : "Remove"}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmRemoveId(null)}
                                className="rounded-lg border border-slate-200 dark:border-slate-700 px-2 py-1 text-[10px] font-semibold text-slate-600 dark:text-slate-300 cursor-pointer"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setConfirmRemoveId(member.rawId);
                              }}
                              className="p-1.5 rounded-xl text-slate-400 hover:text-rose-600 hover:bg-rose-500/10 transition cursor-pointer"
                              title="Remove / Deactivate Telecaller"
                            >
                              <UserX className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Leaderboard Card (Real Disbursed Loans over Last 30 Days) */}
              <div className="bg-white/90 dark:bg-slate-900/90 border border-slate-200/80 dark:border-slate-800 rounded-2xl p-5 shadow-xs backdrop-blur-md flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3 mb-4">
                    <div className="flex items-center gap-2">
                      <div className="p-1.5 rounded-lg bg-amber-500/10 text-amber-600 dark:text-amber-400">
                        <Trophy className="w-4 h-4" />
                      </div>
                      <h3 className="text-xs font-black text-slate-900 dark:text-white uppercase tracking-wider">
                        Top Disbursed Performers
                      </h3>
                    </div>
                    <span className="text-[9px] font-extrabold text-amber-700 dark:text-amber-300 bg-amber-500/10 px-2 py-0.5 rounded-full border border-amber-500/20">
                      Last 30 Days
                    </span>
                  </div>

                  <div className="space-y-3">
                    {leaderboard.map((member, index) => {
                      const rankInfo = getRankBadge(index);
                      return (
                        <div
                          key={member.id}
                          onClick={() => setSelectedMemberId(member.id)}
                          className="p-3.5 bg-slate-50/70 dark:bg-slate-950/40 border border-slate-100 dark:border-slate-800 rounded-xl flex items-center justify-between gap-2 transition hover:border-indigo-300 dark:hover:border-indigo-700 cursor-pointer"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span className={`px-2 py-0.5 rounded-lg text-[10px] font-black border shrink-0 ${rankInfo.bg}`}>
                              {rankInfo.label}
                            </span>
                            {member.avatar && (
                              <img src={member.avatar} alt={member.name} className="w-7 h-7 rounded-lg object-cover shrink-0" />
                            )}
                            <div className="min-w-0">
                              <div className="text-xs font-black text-slate-900 dark:text-white leading-tight truncate">
                                {member.name}
                              </div>
                              <span className="text-[10px] font-semibold text-slate-500 dark:text-slate-400 block mt-0.5 tabular-nums">
                                {member.totalCalls} calls · {member.convertedLeads} credit
                              </span>
                            </div>
                          </div>
                          <div className="text-right shrink-0">
                            <span className="inline-block text-xs font-black text-emerald-700 dark:text-emerald-300 bg-emerald-500/10 px-2.5 py-1 rounded-lg tabular-nums">
                              {member.disbursedLoans} Disbursed
                            </span>
                            <span className="block text-[10px] font-bold text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                              {formatInr(member.disbursedPrincipalAmount)}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="border-t border-slate-100 dark:border-slate-800 pt-4 mt-6 text-center">
                  <p className="text-[10px] text-slate-500 dark:text-slate-400 font-bold flex items-center justify-center gap-1">
                    <Sparkles className="w-3 h-3 text-amber-500 shrink-0" />
                    <span>Live rankings based on 30-day disbursed loan volume.</span>
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* Detailed Agent Profile & Metrics Drawer */}
          <AnimatePresence>
            {selectedMember && (
              <>
                <motion.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 0.5 }}
                  exit={{ opacity: 0 }}
                  onClick={() => setSelectedMemberId(null)}
                  className="fixed inset-0 bg-black z-50 backdrop-blur-xs"
                />
                <motion.div
                  initial={{ x: "100%" }}
                  animate={{ x: 0 }}
                  exit={{ x: "100%" }}
                  transition={{ type: "tween", duration: 0.28 }}
                  className="fixed top-0 bottom-0 right-0 w-full max-w-xl bg-white dark:bg-slate-900 shadow-2xl z-[60] p-6 flex flex-col justify-between border-l border-slate-200 dark:border-slate-800 overflow-y-auto"
                >
                  <div>
                    <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-4 mb-5">
                      <div className="flex items-center gap-4">
                        {selectedMember.avatar ? (
                          <img
                            src={selectedMember.avatar}
                            alt={selectedMember.name}
                            className="w-16 h-16 rounded-2xl object-cover border-2 border-indigo-500 shadow-md shrink-0"
                          />
                        ) : (
                          <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-indigo-500 to-purple-600 text-white font-black text-xl flex items-center justify-center shadow-md shrink-0">
                            {getInitials(selectedMember.name)}
                          </div>
                        )}
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="font-black text-lg text-slate-900 dark:text-white leading-tight">
                              {selectedMember.name}
                            </h3>
                            <button
                              type="button"
                              disabled={togglingUserId === selectedMember.rawId}
                              onClick={() => handleToggleDuty(selectedMember)}
                              className={`text-[10px] font-black uppercase tracking-wider px-2.5 py-0.5 rounded-full border cursor-pointer ${
                                selectedMember.onDuty
                                  ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30"
                                  : "bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/30"
                              }`}
                            >
                              {selectedMember.onDuty ? "On Duty" : "Off Duty"}
                            </button>
                          </div>
                          <p className="text-xs font-bold text-slate-500 dark:text-slate-400 mt-1">
                            {selectedMember.role}
                          </p>
                          <div className="flex flex-wrap items-center gap-3 mt-1.5 text-[10px] font-bold text-slate-400">
                            {selectedMember.phone && (
                              <span className="flex items-center gap-1">
                                <Phone className="w-3 h-3 text-indigo-500" /> {selectedMember.phone}
                              </span>
                            )}
                            <span className="flex items-center gap-1">
                              <Mail className="w-3 h-3 text-indigo-500" /> {selectedMember.email}
                            </span>
                          </div>
                        </div>
                      </div>
                      <button
                        onClick={() => setSelectedMemberId(null)}
                        className="p-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 hover:text-slate-600 transition cursor-pointer"
                      >
                        <X className="w-5 h-5" />
                      </button>
                    </div>

                    {/* Live 30-Day Performance Summary */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-6">
                      <div className="p-3 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200/70 dark:border-emerald-900/40">
                        <span className="text-[10px] font-bold uppercase text-emerald-700 dark:text-emerald-400">Disbursed</span>
                        <p className="text-lg font-black text-slate-900 dark:text-white mt-0.5 tabular-nums">
                          {selectedMember.disbursedLoans}
                        </p>
                      </div>
                      <div className="p-3 rounded-xl bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200/70 dark:border-blue-900/40">
                        <span className="text-[10px] font-bold uppercase text-blue-700 dark:text-blue-400">Principal</span>
                        <p className="text-sm font-black text-slate-900 dark:text-white mt-1 tabular-nums">
                          {formatInr(selectedMember.disbursedPrincipalAmount)}
                        </p>
                      </div>
                      <div className="p-3 rounded-xl bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-200/70 dark:border-indigo-900/40">
                        <span className="text-[10px] font-bold uppercase text-indigo-700 dark:text-indigo-400">Calls (30d)</span>
                        <p className="text-lg font-black text-slate-900 dark:text-white mt-0.5 tabular-nums">
                          {selectedMember.totalCalls}
                        </p>
                      </div>
                      <div className="p-3 rounded-xl bg-purple-50/70 dark:bg-purple-950/30 border border-purple-200/70 dark:border-purple-900/40">
                        <span className="text-[10px] font-bold uppercase text-purple-700 dark:text-purple-400">Credit Sent</span>
                        <p className="text-lg font-black text-slate-900 dark:text-white mt-0.5 tabular-nums">
                          {selectedMember.convertedLeads}
                        </p>
                      </div>
                    </div>

                    <div className="space-y-6 text-xs font-bold">
                      {selectedMember.aboutMe && (
                        <div className="p-4 bg-gradient-to-br from-indigo-500/10 via-purple-500/5 to-transparent border border-indigo-500/20 rounded-2xl space-y-2">
                          <h4 className="text-[10px] font-black text-indigo-600 dark:text-indigo-400 uppercase tracking-widest flex items-center gap-1.5">
                            <FileText className="w-3.5 h-3.5" />
                            <span>Professional Bio &amp; Summary</span>
                          </h4>
                          <p className="text-xs text-slate-700 dark:text-slate-300 font-medium leading-relaxed">
                            {selectedMember.aboutMe}
                          </p>
                        </div>
                      )}

                      {selectedMember.skills && selectedMember.skills.length > 0 && (
                        <div>
                          <h4 className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-2.5">
                            Core Competencies &amp; Skills
                          </h4>
                          <div className="flex flex-wrap gap-2">
                            {selectedMember.skills.map((skill, i) => (
                              <span
                                key={i}
                                className="bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 border border-slate-200/80 dark:border-slate-700 px-3 py-1 rounded-xl text-[11px] font-extrabold"
                              >
                                {skill}
                              </span>
                            ))}
                          </div>
                        </div>
                      )}

                      {selectedMember.experience && selectedMember.experience.length > 0 && (
                        <div>
                          <h4 className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-3">
                            Work Experience Timeline
                          </h4>
                          <div className="space-y-3.5">
                            {selectedMember.experience.map((exp, idx) => (
                              <div
                                key={idx}
                                className="p-4 bg-slate-50/80 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800 rounded-2xl space-y-2"
                              >
                                <div className="flex items-start justify-between">
                                  <div>
                                    <h5 className="font-black text-xs text-slate-900 dark:text-white">{exp.role}</h5>
                                    <span className="text-[10px] font-extrabold text-indigo-600 dark:text-indigo-400 block">
                                      {exp.company}
                                    </span>
                                  </div>
                                  <span className="text-[9px] font-extrabold bg-slate-200/70 dark:bg-slate-800 text-slate-600 dark:text-slate-300 px-2.5 py-0.5 rounded-full">
                                    {exp.duration}
                                  </span>
                                </div>
                                <ul className="list-disc list-inside space-y-1 text-[11px] font-medium text-slate-600 dark:text-slate-400">
                                  {exp.highlights.map((item, hIdx) => (
                                    <li key={hIdx}>{item}</li>
                                  ))}
                                </ul>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {selectedMember.personalInfo && (
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                          <div className="p-4 bg-slate-50/80 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800 rounded-2xl space-y-2">
                            <h4 className="text-[10px] font-black text-slate-400 uppercase tracking-widest flex items-center gap-1.5">
                              <GraduationCap className="w-3.5 h-3.5 text-indigo-500" />
                              <span>Education</span>
                            </h4>
                            <div className="space-y-1.5 text-[11px]">
                              {selectedMember.education?.map((edu, eIdx) => (
                                <div key={eIdx} className="flex items-center justify-between">
                                  <span className="font-black text-slate-800 dark:text-slate-200">{edu.degree}</span>
                                  <span className="text-[10px] text-slate-400 font-extrabold">{edu.year}</span>
                                </div>
                              ))}
                            </div>
                          </div>

                          <div className="p-4 bg-slate-50/80 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800 rounded-2xl space-y-2">
                            <h4 className="text-[10px] font-black text-slate-400 uppercase tracking-widest flex items-center gap-1.5">
                              <User className="w-3.5 h-3.5 text-indigo-500" />
                              <span>Personal Record</span>
                            </h4>
                            <div className="space-y-1 text-[10px] font-bold text-slate-600 dark:text-slate-400">
                              <div>
                                Father: <span className="text-slate-900 dark:text-white font-black">{selectedMember.personalInfo.fatherName}</span>
                              </div>
                              <div>
                                DOB: <span className="text-slate-900 dark:text-white font-black">{selectedMember.personalInfo.dob}</span>
                              </div>
                              <div>
                                Languages: <span className="text-slate-900 dark:text-white font-black">{selectedMember.personalInfo.languages}</span>
                              </div>
                              <div className="truncate">
                                Address: <span className="text-slate-900 dark:text-white font-black">{selectedMember.personalInfo.address}</span>
                              </div>
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>

                  <button
                    onClick={() => setSelectedMemberId(null)}
                    className="w-full h-11 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 font-extrabold text-xs shadow hover:bg-slate-800 transition cursor-pointer shrink-0 mt-6"
                  >
                    Close Agent Profile
                  </button>
                </motion.div>
              </>
            )}
          </AnimatePresence>
        </>
      )}
    </motion.div>
  );
}
export default Team;
