const labels = require("../../../shared/leadPresentation.json");
const leadStatusLabel = (status) => labels.statuses[status] || status;
const contactActionLabel = (action) => labels.actions[action] || action;
module.exports = { leadStatusLabel, contactActionLabel };
