const express = require("express");

const attendanceController = require("../controllers/attendanceController");
const authMiddleware = require("../middleware/authMiddleware");
const attendanceManagerMiddleware = require(
  "../middleware/attendanceManagerMiddleware"
);
const attendanceViewerMiddleware = require(
  "../middleware/attendanceViewerMiddleware"
);
const attendanceRecordAccessMiddleware=require("../middleware/attendanceRecordAccessMiddleware");
const attendanceUserMiddleware = require("../middleware/roleMiddleware")(
  "manager",
  "employee",
  "department_manager"
);
const exportController = require("../controllers/exportController");

const router = express.Router();


// Mark or update attendance
router.post(
  "/",
  authMiddleware,
  attendanceUserMiddleware,
  attendanceManagerMiddleware,
  attendanceController.markAttendance
);


// Get all employees + attendance for selected date
router.get(
  "/daily",
  authMiddleware,
  attendanceUserMiddleware,
  attendanceViewerMiddleware,
  attendanceController.getDailyAttendance
);
router.get("/export", authMiddleware, attendanceUserMiddleware, attendanceViewerMiddleware, exportController.exportAttendance);
router.get("/employee/:employeeId/export", authMiddleware, attendanceUserMiddleware, attendanceRecordAccessMiddleware, exportController.exportEmployeeAttendance);
router.get(
  "/employee/:employeeId/summary",
  authMiddleware,
  attendanceUserMiddleware,
  attendanceRecordAccessMiddleware,
  attendanceController.getEmployeeAttendanceSummary
);

// Get one employee's attendance history
router.get("/me",authMiddleware,attendanceUserMiddleware,attendanceController.getMyAttendanceIdentity);
router.get(
  "/employee/:employeeId",
  authMiddleware,
  attendanceUserMiddleware,
  attendanceRecordAccessMiddleware,
  attendanceController.getEmployeeAttendance
);


module.exports = router;
