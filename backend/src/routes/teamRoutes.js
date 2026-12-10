const express = require("express");
const authMiddleware = require("../middleware/authMiddleware");
const roleMiddleware = require("../middleware/roleMiddleware");
const controller = require("../controllers/teamController");

const router = express.Router();
router.get("/", authMiddleware, roleMiddleware("department_manager"), controller.getMyTeam);
module.exports = router;
