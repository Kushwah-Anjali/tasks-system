const profileService = require("../services/profileService");

const getMyProfile = async (req, res) => {
  try { return res.set("Cache-Control", "no-store").status(200).json({ profile: await profileService.getMyProfile(req.user.id) }); }
  catch (error) { return res.status(error.statusCode || 500).json({ message: error.statusCode ? error.message : "Unable to load your profile.", code: error.code }); }
};

const updateMyAvatar = async (req, res) => {
  try { return res.set("Cache-Control", "no-store").status(200).json({ profile: await profileService.updateMyAvatar(req.user.id, req.body) }); }
  catch (error) { return res.status(error.statusCode || 500).json({ message: error.statusCode ? error.message : "Unable to update your profile avatar.", code: error.code }); }
};

const uploadMyPhoto = async (req, res) => {
  try {
    const profile = await profileService.uploadMyPhoto(req.user.id, req.file?.buffer);
    return res.set("Cache-Control", "no-store").status(200).json({ profile });
  } catch (error) {
    return res.status(error.statusCode || 500).json({ message: error.statusCode ? error.message : "Unable to upload your profile photo.", code: error.code || "PROFILE_PHOTO_UPLOAD_FAILED" });
  }
};

const removeMyPhoto = async (req, res) => {
  try { return res.set("Cache-Control", "no-store").status(200).json({ profile: await profileService.removeMyPhoto(req.user.id) }); }
  catch (error) { return res.status(error.statusCode || 500).json({ message: error.statusCode ? error.message : "Unable to remove your profile photo.", code: error.code || "PROFILE_PHOTO_REMOVE_FAILED" }); }
};

module.exports = { getMyProfile, removeMyPhoto, updateMyAvatar, uploadMyPhoto };
