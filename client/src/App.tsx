import Managers from "./pages/Managers";
import {
    Navigate,
    Route,
    Routes,
    useLocation,
} from "react-router-dom";

import ProtectedRoute from "./components/auth/ProtectedRoute";

import AttendanceManagement from "./pages/AttendanceManagement";
import AddEmployee from "./pages/AddEmployee";
import EmployeeDashboard from "./pages/EmployeeDashboard";
import EmployeeTasks from "./pages/EmployeeTasks";
import Employees from "./pages/Employees";
import Login from "./pages/Login";
import ManagerDashboard from "./pages/ManagerDashboard";
import Tasks from "./pages/Tasks";
import TaskDetails from "./pages/TaskDetails";
import AdminAccounts from "./pages/AdminAccounts";
import Settings from "./pages/Settings";
import Leads from "./pages/Leads";
import LeadDetails from "./pages/LeadDetails";
import EmployeeLeads from "./pages/EmployeeLeads";
import EmployeeLeadDetails from "./pages/EmployeeLeadDetails";
import ScheduledLeads from "./pages/ScheduledLeads";
import EmployeeAssignmentHistory from "./pages/EmployeeAssignmentHistory";
import MyTeam from "./pages/MyTeam";
import MyAttendance from "./pages/MyAttendance";
import MyExpenses from "./pages/MyExpenses";
import { legacyExpenseDestination } from "./utils/expenseNavigation";

import { getCurrentUser } from "./utils/authStorage";
import ResultNavigationBridge from "./components/layout/ResultNavigationBridge";

function HomeRedirect() {
    const user = getCurrentUser();

    if (!user) {
        return (
            <Navigate
                to="/login"
                replace
            />
        );
    }

    const destination = user.role === "admin"
        ? "/admin/accounts"
        : user.role === "manager"
            ? "/dashboard"
            : "/employee-dashboard";

    return (
        <Navigate
            to={destination}
            replace
        />
    );
}

function TeamEmployeeCreationGate() {
    const user=getCurrentUser();
    if(!user||!(user.role==="manager"||(user.role==="department_manager"&&user.can_add_team_employees))) return <HomeRedirect/>;
    return <AddEmployee/>;
}
function ExpenseAccessGate(){const user=getCurrentUser();const location=useLocation();if(!user||!(user.role==="manager"||user.role==="employee"||user.role==="department_manager"))return <HomeRedirect/>;const legacyDestination=legacyExpenseDestination(user.role,location.pathname,location.search);if(legacyDestination)return <Navigate to={legacyDestination} replace/>;return <MyExpenses/>;}
function ExpenseManagementGate(){const user=getCurrentUser();if(user?.role!=="manager")return <HomeRedirect/>;return <MyExpenses managementOnly/>;}

export default function App() {
    return (
        <>
        <ResultNavigationBridge />
        <Routes>
            {/* Default route */}
            <Route
                path="/"
                element={<HomeRedirect />}
            />

            {/* Public routes */}
            <Route
                path="/login"
                element={<Login />}
            />

            <Route
                path="/register"
                element={<HomeRedirect />}
            />

            <Route
                path="/admin/accounts"
                element={
                    <ProtectedRoute allowedRole="admin">
                        <AdminAccounts />
                    </ProtectedRoute>
                }
            />

            <Route
                path="/settings"
                element={
                    <ProtectedRoute>
                        <Settings />
                    </ProtectedRoute>
                }
            />

            {/* Manager routes */}
            <Route
                path="/dashboard"
                element={
                    <ProtectedRoute allowedRole="manager">
                        <ManagerDashboard />
                    </ProtectedRoute>
                }
            />

            <Route
                path="/employees"
                element={
                    <ProtectedRoute allowedRole="manager">
                        <Employees />
                    </ProtectedRoute>
                }
            />

            <Route
                path="/employees/new"
                element={
                    <ProtectedRoute>
                        <TeamEmployeeCreationGate />
                    </ProtectedRoute>
                }
            />

            <Route
                path="/tasks"
                element={
                    <ProtectedRoute allowedRole="manager">
                        <Tasks />
                    </ProtectedRoute>
                }
            />

            <Route
                path="/tasks/:taskId"
                element={
                    <ProtectedRoute allowedRole="manager">
                        <TaskDetails />
                    </ProtectedRoute>
                }
            />

            <Route path="/leads" element={<ProtectedRoute allowedRole="manager"><Leads /></ProtectedRoute>} />
            <Route path="/leads/scheduled" element={<ProtectedRoute allowedRole="manager"><ScheduledLeads /></ProtectedRoute>} />
            <Route path="/leads/:leadId" element={<ProtectedRoute allowedRole="manager"><LeadDetails /></ProtectedRoute>} />

            <Route
                path="/attendance"
                element={
                    <ProtectedRoute requireAttendanceView>
                        <AttendanceManagement />
                    </ProtectedRoute>
                }
            />

            <Route path="/managers" element={<ProtectedRoute allowedRole="manager"><Managers /></ProtectedRoute>} />
            <Route path="/my-team" element={<ProtectedRoute allowedRole="department_manager"><MyTeam /></ProtectedRoute>} />
            <Route path="/my-attendance" element={<ProtectedRoute allowedRole="employee"><MyAttendance /></ProtectedRoute>} />
            <Route path="/my-expenses" element={<ProtectedRoute><ExpenseAccessGate /></ProtectedRoute>} />
            <Route path="/expense-management" element={<ProtectedRoute allowedRole="manager"><ExpenseManagementGate /></ProtectedRoute>} />
{/* Employee routes */}
            <Route
                path="/employee-dashboard"
                element={
                    <ProtectedRoute allowedRole="employee">
                        <EmployeeDashboard />
                    </ProtectedRoute>
                }
            />

            <Route
                path="/employee-tasks"
                element={
                    <ProtectedRoute allowedRole="employee">
                        <EmployeeTasks />
                    </ProtectedRoute>
                }
            />
            <Route path="/employee-leads" element={<ProtectedRoute allowedRole="employee"><EmployeeLeads /></ProtectedRoute>} />
            <Route path="/employee-leads/scheduled" element={<ProtectedRoute allowedRole="employee" requiredDepartment="Sales"><ScheduledLeads /></ProtectedRoute>} />
            <Route path="/employee-leads/:leadId" element={<ProtectedRoute allowedRole="employee"><EmployeeLeadDetails /></ProtectedRoute>} />
            <Route path="/employee-leads/:leadId/history/:assignmentId" element={<ProtectedRoute allowedRole="employee"><EmployeeAssignmentHistory /></ProtectedRoute>} />

            {/* Unknown route */}
            <Route
                path="*"
                element={<HomeRedirect />}
            />
        </Routes>
        </>
    );
}
