require("dotenv").config();

const app = require("./app");
const db = require("./config/db");
require("./config/dbDiagnostics").runDatabaseDiagnostics(db);

const PORT = process.env.PORT || 5000;

app.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
});
