const BUSINESS_TIME_ZONE = "Asia/Kolkata";

const businessDateISO = (value = new Date()) => new Intl.DateTimeFormat("en-CA", {
  timeZone: BUSINESS_TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit",
}).format(value);

module.exports = { BUSINESS_TIME_ZONE, businessDateISO };
