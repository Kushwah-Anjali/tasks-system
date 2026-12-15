const multer = require("multer");

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024, files: 1, fields: 0, parts: 1 },
}).single("photo");

function profilePhotoUpload(req, res, next) {
  upload(req, res, (error) => {
    if (!error) return next();
    if (error instanceof multer.MulterError) {
      if (error.code === "LIMIT_FILE_SIZE") {
        return res.status(413).json({ message: "Profile photos must be 2 MB or smaller.", code: "PROFILE_PHOTO_TOO_LARGE" });
      }
      return res.status(400).json({ message: "Upload one image using the photo field.", code: "INVALID_PROFILE_PHOTO_UPLOAD" });
    }
    return res.status(400).json({ message: "Unable to read the uploaded image.", code: "INVALID_PROFILE_PHOTO_UPLOAD" });
  });
}

module.exports = profilePhotoUpload;
