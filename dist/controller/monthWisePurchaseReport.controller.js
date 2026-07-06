"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.upsertMonthWisePurchaseReport = exports.getMonthWisePurchaseReport = void 0;
const prisma_1 = require("../lib/prisma");
const monthWisePurchaseReportAmount_1 = require("../lib/monthWisePurchaseReportAmount");
const monthWiseSalesReportAmount_1 = require("../lib/monthWiseSalesReportAmount");
const orderSaleAmount_1 = require("../lib/orderSaleAmount");
function resolveSafeTimeZoneLocal(timeZone) {
    if (!timeZone)
        return "Asia/Kolkata";
    try {
        Intl.DateTimeFormat("en-US", { timeZone }).format(new Date());
        return timeZone;
    }
    catch {
        return "Asia/Kolkata";
    }
}
function getFinancialYearFromZonedParts(parts) {
    if (parts.month >= 4)
        return `${parts.year}-${String(parts.year + 1).slice(2)}`;
    return `${parts.year - 1}-${String(parts.year).slice(2)}`;
}
function isValidFinancialYear(fy) {
    if (!fy)
        return false;
    const match = /^(\d{4})-(\d{2})$/.exec(fy);
    if (!match)
        return false;
    const startYear = Number(match[1]);
    const endTwoDigits = Number(match[2]);
    return (startYear + 1) % 100 === endTwoDigits;
}
function getFinancialYearRange(fy, timeZone) {
    const startYear = parseInt(fy.split("-")[0], 10);
    const start = (0, orderSaleAmount_1.zonedDateTimeToUtcDate)(timeZone, startYear, 3, 1, 0, 0, 0, 0);
    const end = (0, orderSaleAmount_1.zonedDateTimeToUtcDate)(timeZone, startYear + 1, 3, 1, 0, 0, 0, 0);
    return { start, end };
}
function parseReportQuery(req) {
    const requestTimeZone = typeof req.query.timeZone === "string" ? req.query.timeZone : undefined;
    const timeZone = resolveSafeTimeZoneLocal(requestTimeZone);
    const now = new Date();
    const nowParts = (0, orderSaleAmount_1.getZonedDateParts)(now, timeZone);
    const queryFinancialYear = typeof req.query.financialYear === "string" ? req.query.financialYear : undefined;
    const financialYear = isValidFinancialYear(queryFinancialYear)
        ? queryFinancialYear
        : getFinancialYearFromZonedParts(nowParts);
    return { timeZone, financialYear };
}
const getMonthWisePurchaseReport = async (req, res) => {
    try {
        const { timeZone, financialYear } = parseReportQuery(req);
        const fyRange = getFinancialYearRange(financialYear, timeZone);
        const priorMarch = (0, monthWiseSalesReportAmount_1.getMarchPriorFyBucket)(financialYear, timeZone);
        const queryStart = priorMarch.start;
        const queryEnd = fyRange.end;
        const [invoices, persistedRows] = await Promise.all([
            prisma_1.prisma.purchaseInvoice.findMany({
                where: { invoiceDate: { gte: queryStart, lt: queryEnd } },
                select: { invoiceAmount: true, invoiceDate: true },
            }),
            prisma_1.prisma.monthWisePurchaseReport.findMany({
                where: { financialYear },
            }),
        ]);
        const persistedByIndex = new Map(persistedRows.map((r) => [r.monthIndex, r]));
        const manualTargets = Array.from({ length: 12 }, (_, monthIndex) => {
            const persisted = persistedByIndex.get(monthIndex);
            return persisted?.target ?? null;
        });
        const computedRows = (0, monthWisePurchaseReportAmount_1.computeMonthWisePurchaseReportRows)(financialYear, invoices, manualTargets, timeZone);
        const rows = computedRows.map((computed) => {
            const persisted = persistedByIndex.get(computed.monthIndex);
            return {
                monthIndex: computed.monthIndex,
                monthLabel: computed.monthLabel,
                target: persisted?.target ?? null,
                achieved: computed.achieved,
                qWiseTarget: computed.qWiseTarget,
                qWiseAchieved: computed.qWiseAchieved,
                achievePercent: computed.achievePercent,
                quarterAchievePercent: computed.quarterAchievePercent,
                compareFromPreviousMonth: computed.compareFromPreviousMonth,
                remark: persisted?.remark ?? null,
            };
        });
        res.json({ financialYear, rows });
    }
    catch (error) {
        console.error("Month-wise purchase report error:", error);
        res.status(500).json({ message: "Failed to load month-wise purchase report" });
    }
};
exports.getMonthWisePurchaseReport = getMonthWisePurchaseReport;
const upsertMonthWisePurchaseReport = async (req, res) => {
    try {
        const { financialYear, monthIndex, target, remark } = req.body;
        if (!financialYear || monthIndex === undefined || monthIndex === null) {
            return res.status(400).json({ message: "financialYear and monthIndex are required" });
        }
        if (!isValidFinancialYear(financialYear)) {
            return res.status(400).json({ message: "Invalid financialYear format" });
        }
        if (monthIndex < 0 || monthIndex > 11 || !Number.isInteger(monthIndex)) {
            return res.status(400).json({ message: "monthIndex must be an integer from 0 to 11" });
        }
        const updateData = {};
        if (target !== undefined)
            updateData.target = target;
        if (remark !== undefined)
            updateData.remark = remark;
        const entry = await prisma_1.prisma.monthWisePurchaseReport.upsert({
            where: {
                financialYear_monthIndex: { financialYear, monthIndex },
            },
            update: updateData,
            create: {
                financialYear,
                monthIndex,
                target: target ?? null,
                remark: remark ?? null,
            },
        });
        res.json({ entry });
    }
    catch (error) {
        console.error("Upsert month-wise purchase report error:", error);
        res.status(500).json({ message: "Failed to save month-wise purchase report entry" });
    }
};
exports.upsertMonthWisePurchaseReport = upsertMonthWisePurchaseReport;
//# sourceMappingURL=monthWisePurchaseReport.controller.js.map