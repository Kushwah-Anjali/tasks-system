const express = require("express");
const authMiddleware = require("../middleware/authMiddleware");
const roleMiddleware = require("../middleware/roleMiddleware");
const csrfOriginMiddleware = require("../middleware/csrfOriginMiddleware");
const salesScheduleAccessMiddleware = require("../middleware/salesScheduleAccessMiddleware");
const controller = require("../controllers/leadController");
const exportController = require("../controllers/exportController");

const router = express.Router();
const manager = roleMiddleware("manager");
const employee = roleMiddleware("employee", "department_manager");

router.use(authMiddleware);
router.get("/mine", employee, controller.mine);
router.get("/mine/history", employee, controller.mineHistory);
router.get("/mine/export", employee, exportController.exportEmployeeLeads);
router.get("/schedules", roleMiddleware("manager", "employee", "department_manager"), salesScheduleAccessMiddleware, controller.scheduleList);
router.get("/:id/history/:assignmentId", employee, controller.mineHistoryDetail);
router.get("/assignees", manager, controller.assignees);
router.get("/source-members", manager, controller.sourceMembers);
router.get("/sales-assignees", manager, controller.salesAssignees);
router.get("/execution-assignees", manager, controller.executionAssignees);
router.get("/", manager, controller.list);
router.get("/export", manager, exportController.exportLeads);
router.get("/:id/assignments/export", manager, exportController.exportLeadAssignments);
router.get("/:id", roleMiddleware("manager", "employee", "department_manager"), controller.details);
router.get("/:id/schedules", roleMiddleware("manager", "employee", "department_manager"), salesScheduleAccessMiddleware, controller.leadSchedules);
router.get("/:id/history", roleMiddleware("manager", "employee", "department_manager"), controller.details);

router.post("/", manager, csrfOriginMiddleware, controller.create);
router.patch("/:id/business-details", manager, csrfOriginMiddleware, controller.businessDetails);
router.post("/:id/sales-assignment", manager, csrfOriginMiddleware, controller.salesAssignment);
router.post("/:id/execution", manager, csrfOriginMiddleware, controller.execution);
router.post("/:id/assignments/:assignmentId/review", manager, csrfOriginMiddleware, controller.assignmentReview);
router.post("/:id/update-submission", employee, csrfOriginMiddleware, controller.employeeSubmission);
router.post("/:id/progress-remark", employee, csrfOriginMiddleware, controller.employeeProgressRemark);
router.post("/:id/update-review", manager, csrfOriginMiddleware, controller.employeeUpdateReview);
router.post("/:id/status", manager, csrfOriginMiddleware, controller.managerStatus);
router.post("/:id/return-to-sales", manager, csrfOriginMiddleware, controller.returnFinalToSales);
router.post("/:id/complete", manager, csrfOriginMiddleware, controller.complete);
router.delete("/:id", manager, csrfOriginMiddleware, controller.remove);
router.post("/:id/schedules", roleMiddleware("manager", "employee", "department_manager"), salesScheduleAccessMiddleware, csrfOriginMiddleware, controller.scheduleCreate);
router.patch("/:id/schedules/:scheduleId", roleMiddleware("manager", "employee", "department_manager"), salesScheduleAccessMiddleware, csrfOriginMiddleware, controller.scheduleChange);
router.patch("/:id/schedules/:scheduleId/method", employee, salesScheduleAccessMiddleware, csrfOriginMiddleware, controller.scheduleMethod);
router.post("/:id/schedules/:scheduleId/outcome", employee, salesScheduleAccessMiddleware, csrfOriginMiddleware, controller.scheduleComplete);
router.post("/:id/schedules/:scheduleId/cancel", manager, csrfOriginMiddleware, controller.scheduleCancel);
router.post("/:id/schedule-events/:eventId/acknowledge", manager, csrfOriginMiddleware, controller.scheduleAcknowledge);

module.exports = router;
