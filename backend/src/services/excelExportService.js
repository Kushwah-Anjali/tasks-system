const ExcelJS = require("exceljs");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pipeline } = require("node:stream/promises");

const MAX_EXPORT_ROWS = 20000;

const safeText = (value) => {
  if (value === null || value === undefined) return "";
  if (value instanceof Date || typeof value === "number" || typeof value === "boolean") return value;
  return String(value);
};

const createWorkbookFile = async ({ sheetName, columns, filters, rows, summarySheet }) => {
  const filePath = path.join(os.tmpdir(), `tasks-export-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}.xlsx`);
  const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({ filename: filePath, useStyles: true, useSharedStrings: false });
  if (summarySheet) {
    const summary = workbook.addWorksheet(summarySheet.name.slice(0, 31), { views: [{ state: "frozen", ySplit: 2 }] });
    summary.columns = summarySheet.columns.map((column) => ({ key: column.key, width: column.width || 24, style: { ...(column.numFmt ? { numFmt: column.numFmt } : {}), ...(column.wrap ? { alignment: { wrapText: true, vertical: "top" } } : {}) } }));
    const details = summary.addRow([summarySheet.filters || "Monthly expense summary"]);
    details.font = { italic: true, color: { argb: "FF475569" } };
    details.commit();
    const header = summary.addRow(summarySheet.columns.map((column) => column.label));
    header.font = { bold: true, color: { argb: "FFFFFFFF" } };
    header.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1D4ED8" } };
    header.commit();
    for (const record of summarySheet.rows) {
      const row = summary.addRow(summarySheet.columns.map((column) => safeText(record[column.key])));
      if (record.numFmt) row.getCell(2).numFmt = record.numFmt;
      row.commit();
    }
  }
  const sheet = workbook.addWorksheet(sheetName.slice(0, 31), { views: [{ state: "frozen", ySplit: 2 }] });
  sheet.columns = columns.map((column) => ({ key: column.key, width: column.width || 18, style: { ...(column.numFmt ? { numFmt: column.numFmt } : {}), ...(column.wrap ? { alignment: { wrapText: true, vertical: "top" } } : {}) } }));
  const metadata = sheet.addRow([`Exported ${new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date())} (Asia/Kolkata) - ${filters || "All records"}`]);
  metadata.font = { italic: true, color: { argb: "FF475569" } };
  metadata.commit();
  const header = sheet.addRow(columns.map((column) => column.label));
  sheet.autoFilter = { from: "A2", to: `${sheet.getColumn(columns.length).letter}2` };
  header.font = { bold: true, color: { argb: "FFFFFFFF" } };
  header.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1D4ED8" } };
  header.commit();
  let count = 0;
  try {
    for await (const record of rows) {
      if (++count > MAX_EXPORT_ROWS) throw Object.assign(new Error("This export contains more than 20,000 records. Narrow your filters and try again."), { statusCode: 413 });
      const row = sheet.addRow(columns.map((column) => safeText(record[column.key])));
      row.commit();
    }
    await workbook.commit();
    return { filePath, count };
  } catch (error) {
    try { await workbook.commit(); } catch { /* close writer after a row limit or query failure */ }
    await fs.promises.rm(filePath, { force: true }).catch(() => {});
    throw error;
  }
};

const sendWorkbook = async (res, spec) => {
  const { filePath } = await createWorkbookFile(spec);
  res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  res.setHeader("Content-Disposition", `attachment; filename="${spec.filename}"`);
  res.setHeader("Cache-Control", "private, no-store");
  try {
    await pipeline(fs.createReadStream(filePath), res);
  } finally {
    await fs.promises.rm(filePath, { force: true }).catch(() => {});
  }
};

module.exports = { MAX_EXPORT_ROWS, createWorkbookFile, sendWorkbook };
