import { useState } from "react";


import type { ReactNode } from "react";

import EmployeeNavbar from "./EmployeeNavbar";
import EmployeeSidebar from "./EmployeeSidebar";

interface EmployeeDashboardLayoutProps {
    children: ReactNode;
    employeeId: number;
    employeeName: string;
    employeeInitials: string;
}

export default function EmployeeDashboardLayout({
    children,
    employeeId,
    employeeName,
    employeeInitials,
}: EmployeeDashboardLayoutProps) {
    const [sidebarOpen, setSidebarOpen] =
        useState(false);

    const closeSidebar = () => {
        setSidebarOpen(false);
    };

    return (
        <div className="app-shell min-h-screen w-full bg-[#F8FAFC]">
                {sidebarOpen ? (
                    <button
                        type="button"
                        onClick={closeSidebar}
                        aria-label="Close sidebar"
                        className="fixed inset-0 z-40 h-full w-full bg-[#0F172A]/40 lg:hidden" title="Close sidebar"
                    />
                ) : null}

            <EmployeeSidebar
                isOpen={sidebarOpen}
                onClose={closeSidebar}
            />

            <div className="app-content">
                <EmployeeNavbar
                    sidebarOpen={sidebarOpen}
                    key={employeeId}
                    onMenuClick={() =>
                        setSidebarOpen(true)
                    }
                    employeeId={employeeId}
                    employeeName={
                        employeeName
                    }
                    employeeInitials={
                        employeeInitials
                    }
                />

                <main className="px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
                    {children}
                </main>
            </div>
        </div>
    );
}
