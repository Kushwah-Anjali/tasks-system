import { useForm } from "react-hook-form";
import { motion } from "framer-motion";
import { ChevronDown } from "../ui/icons";
import PasswordInput from "./PasswordInput";
import type { Department } from "../../types/department";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { businessDateISO } from "../../utils/businessDateTime";

const registerSchema = z
  .object({
    fullName: z
      .string()
      .trim()
      .min(1, "Full name is required."),

    email: z
      .string()
      .email("Enter a valid email address."),

    phone: z
      .string()
      .regex(
        /^[0-9]{10}$/,
        "Enter a valid 10-digit phone number."
      ),

    password: z
      .string()
      .min(6, "Password must contain at least 6 characters"),

    confirmPassword: z.string(),

    dateOfBirth: z
      .string()
      .min(1, "Date of birth is required.")
      .refine((val) => {
        const [year, month, day] = businessDateISO().split("-").map(Number);
        const [birthYear, birthMonth, birthDay] = val.split("-").map(Number);
        return year - birthYear > 18 || (year - birthYear === 18 && (month > birthMonth || (month === birthMonth && day >= birthDay)));
      }, "Employee must be at least 18 years old."),

    departmentId: z
      .number()
      .int()
      .positive("Please select a department"),

    designation: z
      .string()
      .trim()
      .min(1, "Designation is required."),

    joiningDate: z
      .string()
      .min(1, "Joining date is required."),
    role: z.enum(["employee", "department_manager"]).default("employee"),
    reportsToUserId: z.string().default(""),
  })
  .refine(
    (data) => data.password === data.confirmPassword,
    {
      message: "Passwords do not match.",
      path: ["confirmPassword"],
    }
  );

export type RegisterFormValues =
  z.infer<typeof registerSchema>;

const inputClass =
  "h-12 w-full rounded-xl border border-[#E2E8F0] bg-white px-4 text-sm text-[#0F172A] placeholder:text-[#94A3B8] outline-none transition-all duration-150 focus:border-[#2563EB] focus:ring-4 focus:ring-[#2563EB]/10";

function FieldLabel({
  htmlFor,
  children,
}: {
  htmlFor: string;
  children: string;
}) {
  return (
    <label
      htmlFor={htmlFor}
      className="text-sm font-semibold text-[#0F172A]"
    >
      {children}
    </label>
  );
}

function FieldError({
  message,
}: {
  message?: string;
}) {
  if (!message) return null;

  return (
    <p className="text-xs font-medium text-[#EF4444]">
      {message}
    </p>
  );
}

interface RegisterFormProps {
  departments: Department[];
  isLoadingDepartments?: boolean;
  onSubmit: (values: RegisterFormValues) => void;
  isSubmitting?: boolean;
  errorMessage?: string;
  onCancel?: () => void;
  showHierarchyControls?: boolean;
  reportingOptions?: { id: number; full_name: string; role: "manager" | "department_manager" }[];
}

export default function RegisterForm({
  departments,
  isLoadingDepartments = false,
  onSubmit,
  isSubmitting = false,
  errorMessage,
  onCancel,
  showHierarchyControls = false,
  reportingOptions = [],
}: RegisterFormProps) {
  const {
    register,
    handleSubmit,
    watch,
    setValue,
    formState: { errors },
  } = useForm<z.input<typeof registerSchema>, unknown, RegisterFormValues>({
    resolver: zodResolver(registerSchema),
    mode: "onBlur",

    defaultValues: {
      fullName: "",
      email: "",
      phone: "",
      password: "",
      confirmPassword: "",
      dateOfBirth: "",
      departmentId: 0,
      designation: "",
      joiningDate: "",
      role: "employee",
      reportsToUserId: "",
    },
  });

  const onFormSubmit = (
    values: RegisterFormValues
  ) => {
    if (isSubmitting) return;
    onSubmit(values);
  };

  return (
    <form
      onSubmit={handleSubmit(onFormSubmit)}
      className="flex flex-col gap-4"
      noValidate
    >
      {errorMessage ? (
        <div role="alert" className="rounded-xl border border-red-100 bg-red-50 px-4 py-3 text-sm font-medium text-red-700">
          {errorMessage}
        </div>
      ) : null}

      {/* Full Name */}
      <div className="flex flex-col gap-1.5">
        <FieldLabel htmlFor="fullName">
          Full name
        </FieldLabel>

        <input
          id="fullName"
          type="text"
          autoComplete="name"
          placeholder="Jordan Ellis"
          {...register("fullName")}
          className={inputClass}
        />

        <FieldError
          message={errors.fullName?.message}
        />
      </div>

      {/* Email + Phone */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4">
        {/* Email */}
        <div className="flex flex-col gap-1.5">
          <FieldLabel htmlFor="email">
            Work email
          </FieldLabel>

          <input
            id="email"
            type="email"
            autoComplete="email"
            placeholder="you@company.com"
            {...register("email")}
            className={inputClass}
          />

          <FieldError
            message={errors.email?.message}
          />
        </div>

        {/* Phone */}
        <div className="flex flex-col gap-1.5">
          <FieldLabel htmlFor="phone">
            Phone number
          </FieldLabel>

          <input
            id="phone"
            type="tel"
            inputMode="numeric"
            autoComplete="tel"
            maxLength={10}
            placeholder="9876543210"
            {...register("phone", {
              onChange: (e) => {
                e.target.value = e.target.value
                  .replace(/\D/g, "")
                  .slice(0, 10);
              },
            })}
            className={inputClass}
          />

          <FieldError
            message={errors.phone?.message}
          />
        </div>
      </div>

      {/* Password + Confirm Password */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4">
        {/* Password */}
        <div className="flex flex-col gap-1.5">
          <PasswordInput
            id="password"
            label="Temporary password"
            autoComplete="new-password"
            value={watch("password")}
            onChange={(value) =>
              setValue("password", value, {
                shouldValidate: true,
              })
            }
          />

          <p className="text-xs leading-5 text-[#64748B]">
            Share this password privately. The employee can change it in Settings.
          </p>

          <FieldError
            message={errors.password?.message}
          />
        </div>

        {/* Confirm Password */}
        <div className="flex flex-col gap-1.5">
          <PasswordInput
            id="confirmPassword"
            label="Confirm password"
            value={watch("confirmPassword")}
            onChange={(value) =>
              setValue("confirmPassword", value, {
                shouldValidate: true,
              })
            }
            autoComplete="new-password"
          />

          <FieldError
            message={errors.confirmPassword?.message}
          />
        </div>
      </div>

      {/* DOB + Department */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4">
        {/* Date of Birth */}
        <div className="flex flex-col gap-1.5">
          <FieldLabel htmlFor="dateOfBirth">
            Date of birth
          </FieldLabel>

          <input
            id="dateOfBirth"
            type="date"
            {...register("dateOfBirth")}
            className={inputClass}
          />

          <FieldError
            message={errors.dateOfBirth?.message}
          />
        </div>

        {/* Department */}
        <div className="flex flex-col gap-1.5">
          <FieldLabel htmlFor="departmentId">
            Department
          </FieldLabel>

          <div className="relative">
            <select
              id="departmentId"
              disabled={isLoadingDepartments}
              {...register("departmentId", {
                valueAsNumber: true,
              })}
              className={`${inputClass} appearance-none pr-10 disabled:cursor-not-allowed disabled:opacity-60`}
            >
              <option value="" disabled>
                {isLoadingDepartments
                  ? "Loading departments..."
                  : "Select department"}
              </option>

              {departments.map((department) => (
                <option
                  key={department.id}
                  value={department.id}
                >
                  {department.name}
                </option>
              ))}
            </select>

            <ChevronDown
              className="pointer-events-none absolute right-4 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64748B]"
              strokeWidth={2}
            />
          </div>

          <FieldError
            message={errors.departmentId?.message}
          />
        </div>
      </div>

      {/* Designation + Joining Date */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4">
        {/* Designation */}
        <div className="flex flex-col gap-1.5">
          <FieldLabel htmlFor="designation">
            Designation
          </FieldLabel>

          <input
            id="designation"
            type="text"
            placeholder="Software Engineer"
            {...register("designation")}
            className={inputClass}
          />

          <FieldError
            message={errors.designation?.message}
          />
        </div>

        {/* Joining Date */}
        <div className="flex flex-col gap-1.5">
          <FieldLabel htmlFor="joiningDate">
            Joining date
          </FieldLabel>

          <input
            id="joiningDate"
            type="date"
            max={businessDateISO()}
            {...register("joiningDate")}
            className={inputClass}
          />

          <FieldError
            message={errors.joiningDate?.message}
          />
        </div>
      </div>

      {/* Submit */}
      {showHierarchyControls ? <div className="grid gap-4 sm:grid-cols-2"><label className="flex flex-col gap-1.5 text-sm font-semibold text-[#0F172A]">Role<select {...register("role", { onChange: () => setValue("reportsToUserId", "") })} className={inputClass}><option value="employee">Employee</option><option value="department_manager">Department Manager</option></select></label><label className="flex flex-col gap-1.5 text-sm font-semibold text-[#0F172A]">Reports to<select {...register("reportsToUserId")} className={inputClass}><option value="">Unassigned</option>{reportingOptions.filter((option) => option.role === (watch("role") === "employee" ? "department_manager" : "manager")).map((option) => <option key={option.id} value={option.id}>{option.full_name}</option>)}</select></label></div> : null}
      <motion.button
        type="submit"
        disabled={isSubmitting}
        whileHover={{
          scale: isSubmitting ? 1 : 1.01,
        }}
        whileTap={{
          scale: isSubmitting ? 1 : 0.98,
        }}
        className="mt-1 flex h-12 w-full items-center justify-center rounded-xl bg-blue-700 text-sm font-semibold text-white shadow-sm transition-colors duration-150 hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-60"
      >
        {isSubmitting ? (
          <span className="flex items-center gap-2">
            <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" />
            Creating employee
          </span>
        ) : (
          "Create Employee"
        )}
      </motion.button>
      {onCancel ? (
        <button
          type="button"
          onClick={onCancel}
          disabled={isSubmitting}
          className="app-glass flex h-11 w-full items-center justify-center rounded-xl border border-[#CBD5E1]  text-sm font-semibold text-[#334155] transition-colors hover:bg-[#F8FAFC] disabled:cursor-not-allowed disabled:opacity-60"
        >
          Cancel
        </button>
      ) : null}
    </form>
  );
}
