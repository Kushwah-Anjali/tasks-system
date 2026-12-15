const express = require("express");
const authMiddleware = require("../middleware/authMiddleware");
const csrfOriginMiddleware = require("../middleware/csrfOriginMiddleware");
const roleMiddleware = require("../middleware/roleMiddleware");
const profilePhotoUpload = require("../middleware/profilePhotoUpload");
const controller = require("../controllers/profileController");

const router = express.Router();
router.use(authMiddleware, roleMiddleware("admin", "manager", "employee", "department_manager"));
router.get("/", controller.getMyProfile);
router.patch("/avatar", csrfOriginMiddleware, controller.updateMyAvatar);
router.post("/photo", csrfOriginMiddleware, profilePhotoUpload, controller.uploadMyPhoto);
router.delete("/photo", csrfOriginMiddleware, controller.removeMyPhoto);

module.exports = router;
