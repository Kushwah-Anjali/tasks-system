import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { useNavigate } from "react-router-dom";
import RegisterForm, {
  type RegisterFormValues,
} from "../components/auth/RegisterForm";
import DashboardLayout from "../components/layout/DashboardLayout";
import EmployeeDashboardLayout from "../components/layout/EmployeeDashboardLayout";
import { createEmployee, getReportingOptions, type ReportingOption } from "../services/employeeService";
import { getDepartments } from "../services/departmentService";
import type { Department } from "../types/department";
import { getCurrentUser,getInitials } from "../utils/authStorage";

const getApiErrorMessage = (error: unknown): string => {
  if (typeof error === "object" && error !== null && "response" in error) {
    const responseError = error as {
      response?: { data?: { message?: string } };
    };
    return responseError.response?.data?.message || "Unable to create employee.";
  }
  return "Unable to create employee. Please try again.";
};

export default function AddEmployee() {
  const navigate = useNavigate();
  const user = getCurrentUser();
  const [departments, setDepartments] = useState<Department[]>([]);
  const [isLoadingDepartments, setIsLoadingDepartments] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string>();
  const [reportingOptions, setReportingOptions] = useState<ReportingOption[]>([]);

  useEffect(() => {
    let active = true;
    getDepartments()
      .then((items) => { if (active) setDepartments(items); })
      .catch(() => {
        if (active) setErrorMessage("Unable to load departments. Please refresh the page.");
      })
      .finally(() => { if (active) setIsLoadingDepartments(false); });
    return () => { active = false; };
  }, []);

  useEffect(() => { if(user?.role==="manager") getReportingOptions().then(setReportingOptions).catch(() => setErrorMessage("Unable to load reporting managers.")); }, [user?.role]);

  const handleSubmit = async (values: RegisterFormValues) => {
    if (!user) return;
    if (isSubmitting) return;
    setErrorMessage(undefined);
    setIsSubmitting(true);
    try {
      await createEmployee({
        full_name: values.fullName.trim(),
        email: values.email.trim().toLowerCase(),
        phone: values.phone.trim(),
        password: values.password,
        confirm_password: values.confirmPassword,
        date_of_birth: values.dateOfBirth,
        department_id: values.departmentId,
        designation: values.designation.trim(),
        joining_date: values.joiningDate,
        role: user.role === "manager" ? values.role : "employee",
        reports_to_user_id: user.role === "manager" ? (values.reportsToUserId ? Number(values.reportsToUserId) : null) : user.id,
      });
      // The shared result dialog navigates after confirmation.
    } catch (error) {
      setErrorMessage(getApiErrorMessage(error));
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!user) return null;

  const content = (
      <div className="mx-auto max-w-4xl">
        <div className="mb-6">
          <h1 className="text-2xl font-bold tracking-tight text-[#0F172A]">Add Employee</h1>
          <p className="mt-1 text-sm text-[#64748B]">
            Create an active employee account and share the login details directly.
          </p>
        </div>

        <motion.section
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.35, ease: "easeOut" }}
          className="app-glass rounded-2xl border border-[#E2E8F0]  p-5  sm:p-7"
        >
          <RegisterForm
            departments={departments}
            isLoadingDepartments={isLoadingDepartments}
            onSubmit={handleSubmit}
            onCancel={() => navigate("/employees")}
            isSubmitting={isSubmitting}
            errorMessage={errorMessage}
            showHierarchyControls={user.role === "manager"}
            reportingOptions={reportingOptions}
          />
        </motion.section>
      </div>
  );
  return user.role === "manager" ? <DashboardLayout user={user}>{content}</DashboardLayout> : <EmployeeDashboardLayout employeeId={user.id} employeeName={user.full_name} employeeInitials={getInitials(user.full_name)}>{content}</EmployeeDashboardLayout>;
}
