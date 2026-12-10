const employeeService = require("../services/employeeService");
const { businessDateISO } = require("../utils/businessDateTime");

const isValidDate = (value) => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }

  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
};

const isAtLeastEighteen = (value) => {
  const [year, month, day] = businessDateISO().split("-").map(Number);
  const [birthYear, birthMonth, birthDay] = value.split("-").map(Number);
  return year - birthYear > 18 || (year - birthYear === 18 && (month > birthMonth || (month === birthMonth && day >= birthDay)));
};

const createEmployee = async (req, res) => {
  const body = req.body || {};
  const isDepartmentManager = req.user?.role === "department_manager";
  if (isDepartmentManager && !req.user.can_add_team_employees) return res.status(403).json({ message: "You do not have permission to add employees to your team." });
  if (isDepartmentManager && ((body.role && body.role !== "employee") || (body.reports_to_user_id != null && Number(body.reports_to_user_id) !== Number(req.user.id)))) return res.status(403).json({ message: "Department Managers may create only Employees reporting to themselves." });
  if (
    Object.prototype.hasOwnProperty.call(body, "role") &&
    !["employee", "department_manager"].includes(body.role)
  ) {
    return res.status(400).json({
      message: "Role must be Employee or Department Manager.",
    });
  }

  const {
    full_name: fullName,
    email,
    phone,
    password,
    confirm_password: confirmPassword,
    date_of_birth: dateOfBirth,
    department_id: departmentId,
    designation,
    joining_date: joiningDate,
  } = body;
  const role = isDepartmentManager ? "employee" : (body.role || "employee");
  const reportsToUserId = isDepartmentManager ? Number(req.user.id) : (body.reports_to_user_id == null ? null : body.reports_to_user_id);
  if (reportsToUserId !== null && (!Number.isSafeInteger(reportsToUserId) || reportsToUserId <= 0)) return res.status(400).json({ message: "Invalid reporting manager id." });

  if (
    typeof fullName !== "string" || !fullName.trim() ||
    fullName.trim().length > 100 ||
    typeof email !== "string" || !email.trim() ||
    email.trim().length > 255 ||
    typeof phone !== "string" || !/^\d{10}$/.test(phone) ||
    typeof password !== "string" || password.length < 6 ||
    typeof confirmPassword !== "string" || confirmPassword !== password ||
    !isValidDate(dateOfBirth) ||
    !isAtLeastEighteen(dateOfBirth) ||
    !Number.isSafeInteger(Number(departmentId)) || Number(departmentId) <= 0 ||
    typeof designation !== "string" || !designation.trim() ||
    designation.trim().length > 100 ||
    !isValidDate(joiningDate)
  ) {
    return res.status(400).json({
      message: "Enter all required employee details with a matching password and valid dates, phone number, and department.",
    });
  }

  const normalizedEmail = email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
    return res.status(400).json({ message: "Enter a valid email address." });
  }

  try {
    const result = await employeeService.createEmployee({
      fullName: fullName.trim(),
      email: normalizedEmail,
      phone,
      password,
      dateOfBirth,
      departmentId: Number(departmentId),
      designation: designation.trim(),
      joiningDate,
      role,
      reportsToUserId,
      actorUserId: req.user.id,
    });

    return res.status(201).json({
      message: "Employee created successfully.",
      registrationNumber: result.registrationNumber,
    });
  } catch (error) {
    if (error.code === "INVALID_REPORTING") return res.status(400).json({ message: error.message });
    if (error.code === "DUPLICATE_EMAIL" || error.code === "ER_DUP_ENTRY") {
      return res.status(409).json({
        message: "An account with this email already exists.",
      });
    }
    if (error.code === "INVALID_DEPARTMENT" || error.code === "ER_NO_REFERENCED_ROW_2") {
      return res.status(400).json({ message: "Selected department does not exist." });
    }

    console.error("Create employee error:", error.code || "UNKNOWN");
    return res.status(500).json({
      message: "Unable to create employee. Please try again.",
    });
  }
};

const getAllEmployees = async (req, res) => {
  try {
    const employees = await employeeService.getAllEmployees();

    res.status(200).json({
      employees,
    });
  } catch (error) {
    console.error("Get employees error:", error);

    res.status(500).json({
      message: "Unable to retrieve employee records.",
    });
  }
};
const getReportingOptions = async (_req, res) => {
  try { res.status(200).json({ managers: await employeeService.getReportingOptions() }); }
  catch (error) { console.error("Reporting options error:", error.code || "UNKNOWN"); res.status(500).json({ message: "Unable to retrieve reporting options." }); }
};
const updateAttendancePermission = async (req, res) => {
  try {
    const userId = Number(req.params.userId);
    const { canManageAttendance } = req.body;

    if (!Number.isSafeInteger(userId) || userId <= 0) {
      return res.status(400).json({
        message: "Valid user id is required",
      });
    }

    if (typeof canManageAttendance !== "boolean") {
      return res.status(400).json({
        message: "canManageAttendance must be true or false",
      });
    }

    const result =
      await employeeService.updateAttendancePermission(
        userId,
        canManageAttendance
      );

    if (result.affectedRows === 0) {
      return res.status(404).json({
        message: "User not found",
      });
    }

    res.status(200).json({
      message: "Attendance permission updated successfully",
    });
  } catch (error) {
    console.error("Attendance permission error:", error);

    res.status(500).json({
      message: "Unable to update attendance permission",
    });
  }
};
const updateTeamPermissions = async (req, res) => {
  const userId = Number(req.params.userId);
  const body = req.body || {};
  const fields = { canManageTeamAttendance: body.canManageTeamAttendance, canReviewTeamExpenses: body.canReviewTeamExpenses, canAddTeamEmployees: body.canAddTeamEmployees };
  if (!Number.isSafeInteger(userId) || userId <= 0 || Object.values(fields).some(value => typeof value !== "boolean")) return res.status(400).json({ message: "A valid Department Manager and all three permission choices are required." });
  try {
    const result = await employeeService.updateTeamPermissions(userId, fields);
    if (!result.affectedRows) return res.status(404).json({ message: "Department Manager not found." });
    return res.status(200).json({ message: "Team permissions updated.", permissions: fields });
  } catch (error) {
    if (error.code === "HAS_PENDING_EXPENSES") return res.status(409).json({ message: error.message });
    console.error("Team permissions error:", error.code || "UNKNOWN");
    return res.status(500).json({ message: "Unable to update team permissions." });
  }
};
const updateEmployee = async (req, res) => {
  try {
    const userId = Number(req.params.userId);

    if (!Number.isSafeInteger(userId) || userId <= 0) {

      return res.status(400).json({
        message: "Valid user id is required.",
      });
    }

    const body = req.body || {};
    const protectedFields = ["can_manage_attendance", "canManageAttendance", "status", "password", "is_admin", "permissions"];
    if (protectedFields.some((field) => Object.prototype.hasOwnProperty.call(body, field))) return res.status(400).json({ message: "Protected account fields cannot be changed here." });
    if (Object.hasOwn(body, "role") && !["employee", "department_manager"].includes(body.role)) return res.status(400).json({ message: "Invalid employee role." });
    if (Object.hasOwn(body, "reports_to_user_id") && body.reports_to_user_id !== null && (!Number.isSafeInteger(body.reports_to_user_id) || body.reports_to_user_id <= 0)) return res.status(400).json({ message: "Invalid reporting manager id." });

    const {
      fullName,
      email,
      phone = null,
      registrationNumber,
      dateOfBirth = null,
      departmentId = null,
      designation = null,
      joiningDate = null,
      isActive,
    } = body;

    if (
      typeof fullName !== "string" || !fullName.trim() ||
      typeof email !== "string" || !email.trim() ||
      typeof registrationNumber !== "string" || !registrationNumber.trim()
    ) {
      return res.status(400).json({
        message:
          "Full name, email and registration number are required.",
      });
    }

    if (typeof isActive !== "boolean") {
      return res.status(400).json({
        message: "isActive must be true or false.",
      });
    }

    if (
      departmentId !== null &&
      (!Number.isInteger(Number(departmentId)) ||
        Number(departmentId) <= 0)
    ) {
      return res.status(400).json({
        message: "Invalid department id.",
      });
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      return res.status(400).json({ message: "A valid email is required." });
    }
    for (const value of [dateOfBirth, joiningDate]) {
      if (value === null || value === "") continue;
      if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
          !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value ||
          Number(value.slice(0, 4)) < 1000) {
        return res.status(400).json({ message: "Dates must be valid YYYY-MM-DD values." });
      }
    }
    if ([phone, designation].some(value => value !== null && typeof value !== "string")) {
      return res.status(400).json({ message: "Phone and designation must be text." });
    }

    const employee = await employeeService.updateEmployee(
      userId,
      {
        fullName: fullName.trim(),
        email: email.trim(),
        phone:
          typeof phone === "string" && phone.trim()
            ? phone.trim()
            : null,
        registrationNumber: registrationNumber.trim(),
        dateOfBirth: dateOfBirth || null,
        departmentId:
          departmentId === null ? null : Number(departmentId),
        designation:
          typeof designation === "string" && designation.trim()
            ? designation.trim()
            : null,
        joiningDate: joiningDate || null,
        isActive,
        role: body.role,
        reportsToUserId: body.reports_to_user_id,
        actorUserId: req.user.id,
      }
    );

    if (!employee) {
      return res.status(404).json({
        message: "Employee not found.",
      });
    }

    res.status(200).json({
      message: "Employee updated successfully.",
      employee,
    });
  } catch (error) {
    if (["INVALID_REPORTING", "INVALID_ROLE", "HAS_REPORTS"].includes(error.code)) return res.status(error.code === "HAS_REPORTS" ? 409 : 400).json({ message: error.message });
    if (error.code === "HAS_PENDING_EXPENSES") return res.status(409).json({ message: error.message });
    console.error("Update employee error:", error);

    if (error.code === "ER_DUP_ENTRY") {
      return res.status(409).json({
        message:
          "Email or registration number already exists.",
      });
    }

    if (error.code === "ER_NO_REFERENCED_ROW_2") {
      return res.status(400).json({ message: "Selected department does not exist." });
    }
    res.status(500).json({
      message: "Unable to update employee.",
    });
  }
};

const deactivateEmployee = async (req, res) => {
  try {
    const userId = Number(req.params.userId);

    if (!Number.isSafeInteger(userId) || userId <= 0) {
      return res.status(400).json({
        message: "Valid user id is required.",
      });
    }

    const employee =
      await employeeService.deactivateEmployee(userId);

    if (!employee) {
      return res.status(404).json({
        message: "Employee account not found.",
      });
    }

    return res.status(200).json({
      message: "Employee deactivated successfully.",
      employee,
    });
  } catch (error) {
    if (error.code === "HAS_REPORTS") return res.status(409).json({ message: error.message });
    console.error("Deactivate employee error:", error.code || "UNKNOWN");
    return res.status(500).json({ message: "Unable to deactivate employee." });
  }
};

module.exports = {
  createEmployee,
  getAllEmployees,
  getReportingOptions,
  updateAttendancePermission,
  updateTeamPermissions,
  updateEmployee,
  deactivateEmployee,
};
