const express = require("express");

const dashboardController = require("../controllers/dashboardController");
const exportController = require("../controllers/exportController");
const authMiddleware = require("../middleware/authMiddleware");
const managerMiddleware = require("../middleware/managerMiddleware");

const router = express.Router();

router.get(
    "/stats",
    authMiddleware,
    managerMiddleware,
    dashboardController.getDashboardStats
);

router.get(
    "/recent-attendance",
    authMiddleware,
    managerMiddleware,
    dashboardController.getRecentAttendance
);

router.get("/recent-attendance/export", authMiddleware, managerMiddleware, exportController.exportTodayAttendance);

module.exports = router;
