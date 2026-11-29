const express = require("express");

const employeeController = require("../controllers/employeeController");
const authMiddleware = require("../middleware/authMiddleware");
const managerMiddleware = require("../middleware/managerMiddleware");
const exportController = require("../controllers/exportController");

const router = express.Router();

router.post(
  "/",
  authMiddleware,
  managerMiddleware,
  employeeController.createEmployee
);

router.get(
  "/",
  authMiddleware,
  managerMiddleware,
  employeeController.getAllEmployees
);
router.get("/export", authMiddleware, managerMiddleware, exportController.exportEmployees);

router.patch(
  "/:userId/attendance-permission",
  authMiddleware,
  managerMiddleware,
  employeeController.updateAttendancePermission
);

router.patch(
  "/:userId",
  authMiddleware,
  managerMiddleware,
  employeeController.updateEmployee
);

router.patch(
  "/:userId/deactivate",
  authMiddleware,
  managerMiddleware,
  employeeController.deactivateEmployee
);

module.exports = router;
