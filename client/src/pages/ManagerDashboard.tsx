import { Link } from "react-router-dom";
import {
    CalendarCheck2,
    ClipboardList,
    ContactRound,
    UserX,
    Users,
} from "../components/ui/icons";
import { useEffect, useState } from "react";

import DashboardLayout from "../components/layout/DashboardLayout";
import RecentAttendance from "../components/dashboard/RecentAttendance";
import StatisticsSection from "../components/dashboard/StatisticsSection";
import type { StatCard } from "../components/dashboard/StatsCard";
import WelcomeCard from "../components/dashboard/WelcomeCard";
import {
    getDashboardStats,
    getRecentAttendance,
    type DashboardStats,
    type RecentAttendanceRecord,
} from "../services/dashboardService";
import { listLeads } from "../services/leadService";
import { getCurrentUser } from "../utils/authStorage";
import { businessDateISO } from "../utils/businessDateTime";

const initialStats: DashboardStats = {
    totalEmployees: 0,
    presentToday: 0,
    absentToday: 0,
    openTasks: 0,
};

export default function ManagerDashboard() {
    const user = getCurrentUser();

    const [stats, setStats] =
        useState<DashboardStats>(initialStats);

    const [recentAttendance, setRecentAttendance] =
        useState<RecentAttendanceRecord[]>([]);

    const [isLoading, setIsLoading] =
        useState(true);

    const [errorMessage, setErrorMessage] =
        useState("");
    const [leadCount, setLeadCount] = useState<number | null>(null);

    useEffect(() => {
        const loadDashboard = async () => {
            try {
                setIsLoading(true);
                setErrorMessage("");

                const [dashboardStats, attendance] =
                    await Promise.all([
                        getDashboardStats(),
                        getRecentAttendance(),
                    ]);

                setStats(dashboardStats);
                setRecentAttendance(attendance);
            } catch {
                setErrorMessage(
                    "Unable to load dashboard data."
                );
            } finally {
                setIsLoading(false);
            }
        };

        void loadDashboard();
    }, []);

    useEffect(() => {
        let active = true;
        void listLeads({
            view: "All",
            search: "",
            assignedTo: "all",
            needsReviewOnly: false,
            leadType: "all",
            page: 1,
            pageSize: 10,
            sortBy: "leadDate",
            sortDirection: "desc",
        }).then((result) => {
            if (active) setLeadCount(result.counts.All);
        }).catch(() => {
            if (active) setLeadCount(null);
        });

        return () => {
            active = false;
        };
    }, []);

    if (!user) return null;

    const value = (count: number) =>
        isLoading ? "\u2014" : String(count);
    const today = businessDateISO();

    const statCards: StatCard[] = [
        {
            label: "Total Employees",
            tone: "blue",
            value: value(stats.totalEmployees),
            icon: <Users className="h-4 w-4" />,
            to: "/employees",
        },
        {
            label: "Present Today",
            tone: "green",
            value: value(stats.presentToday),
            icon: <CalendarCheck2 className="h-4 w-4" />,
            to: `/attendance?date=${today}&status=present`,
        },
        {
            label: "Absent Today",
            tone: "red",
            value: value(stats.absentToday),
            icon: <UserX className="h-4 w-4" />,
            to: `/attendance?date=${today}&status=absent`,
        },
        {
            label: "Open Tasks",
            tone: "amber",
            value: value(stats.openTasks),
            icon: <ClipboardList className="h-4 w-4" />,
            to: "/tasks?view=active&scope=all",
        },
        {
            label: "Leads",
            tone: "blue",
            value: leadCount === null ? "\u2014" : String(leadCount),
            icon: <ContactRound className="h-4 w-4" />,
            to: "/leads",
        },
    ];

    return (
        <DashboardLayout user={user}>
            <WelcomeCard name={user.full_name} /><Link to="/managers" className="group app-glass mt-4 flex min-w-0 cursor-pointer items-center gap-3 rounded-xl border border-blue-200 bg-blue-50/50 p-4 font-bold text-slate-800 shadow-sm outline-none transition duration-200 ease-out hover:-translate-y-0.5 hover:border-blue-300 hover:bg-blue-100/70 hover:shadow-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 active:translate-y-0 active:bg-blue-100 motion-reduce:transform-none motion-reduce:transition-none motion-reduce:hover:translate-y-0"><span className="app-shortcut-icon bg-blue-100 text-blue-800" aria-hidden="true"><Users className="h-5 w-5"/></span><span>Managers</span></Link>

            {errorMessage ? (
                <div className="mt-4 rounded-xl border border-red-100 bg-red-50 px-4 py-3 text-sm font-medium text-red-700">
                    {errorMessage}
                </div>
            ) : null}

            <div className="mt-4">
                <StatisticsSection
                    stats={statCards}
                />
            </div>

            <div className="mt-4">
                <RecentAttendance
                    rows={recentAttendance}
                    isLoading={isLoading}
                />
            </div>
        </DashboardLayout>
    );
}
