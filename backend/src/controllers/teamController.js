const teamService = require("../services/teamService");

const getMyTeam = async (req, res) => {
  try {
    const employees = await teamService.getMyTeam(req.user.id);
    return res.status(200).json({ employees });
  } catch (error) {
    console.error("My team error:", error.code || "UNKNOWN");
    return res.status(500).json({ message: "Unable to load your team." });
  }
};

module.exports = { getMyTeam };
