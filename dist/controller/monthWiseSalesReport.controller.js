"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.upsertMonthWiseSalesReport = exports.getMonthWiseSalesDetail = exports.getMonthWiseSalesReport = void 0;
const prisma_1 = require("../lib/prisma");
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
const salesReturnInclude = {
    SalesReturnItem: {
        select: { productId: true, quantity: true },
    },
    order: { select: monthWiseSalesReportAmount_1.RETURN_CREDIT_ORDER_SELECT },
};
const creditNoteInclude = {
    CreditNoteItem: {
        select: { productId: true, quantity: true },
    },
    order: { select: monthWiseSalesReportAmount_1.RETURN_CREDIT_ORDER_SELECT },
};
const MONTH_SALE_DETAIL_ORDER_SELECT = {
    id: true,
    ...orderSaleAmount_1.REPORT_ORDER_SELECT,
    Customer: {
        select: {
            CustomerDetail: {
                select: { dbName: true, dbCategory: true },
                take: 1,
            },
        },
    },
};
const getMonthWiseSalesReport = async (req, res) => {
    try {
        const { timeZone, financialYear } = parseReportQuery(req);
        const fyRange = getFinancialYearRange(financialYear, timeZone);
        const priorMarch = (0, monthWiseSalesReportAmount_1.getMarchPriorFyBucket)(financialYear, timeZone);
        const queryStart = priorMarch.start;
        const queryEnd = fyRange.end;
        const completedOrderFilter = await (0, orderSaleAmount_1.getCompletedOrderFilter)();
        const [orders, salesReturns, creditNotes, persistedRows] = await Promise.all([
            prisma_1.prisma.order.findMany({
                where: {
                    ...completedOrderFilter,
                    orderDate: { gte: queryStart, lt: queryEnd },
                },
                select: orderSaleAmount_1.REPORT_ORDER_SELECT,
            }),
            prisma_1.prisma.salesReturn.findMany({
                where: { returnDate: { gte: queryStart, lt: queryEnd } },
                include: salesReturnInclude,
            }),
            prisma_1.prisma.creditNote.findMany({
                where: { noteDate: { gte: queryStart, lt: queryEnd } },
                include: creditNoteInclude,
            }),
            prisma_1.prisma.monthWiseSalesReport.findMany({
                where: { financialYear },
            }),
        ]);
        const computedRows = (0, monthWiseSalesReportAmount_1.computeMonthWiseSalesReportRows)(financialYear, orders, salesReturns, creditNotes, timeZone);
        const persistedByIndex = new Map(persistedRows.map((r) => [r.monthIndex, r]));
        const rows = computedRows.map((computed) => {
            const persisted = persistedByIndex.get(computed.monthIndex);
            return {
                monthIndex: computed.monthIndex,
                monthLabel: computed.monthLabel,
                primaryTarget: persisted?.primaryTarget ?? null,
                tallyAchieved: computed.tallyAchieved,
                dmsAchieved: persisted?.dmsAchieved ?? null,
                compareFromPreviousMonth: computed.compareFromPreviousMonth,
                remark: persisted?.remark ?? null,
            };
        });
        res.json({ financialYear, rows });
    }
    catch (error) {
        console.error("Month-wise sales report error:", error);
        res.status(500).json({ message: "Failed to load month-wise sales report" });
    }
};
exports.getMonthWiseSalesReport = getMonthWiseSalesReport;
const getMonthWiseSalesDetail = async (req, res) => {
    try {
        const requestTimeZone = typeof req.query.timeZone === "string" ? req.query.timeZone : undefined;
        const timeZone = resolveSafeTimeZoneLocal(requestTimeZone);
        const financialYear = typeof req.query.financialYear === "string" ? req.query.financialYear : undefined;
        const monthIndexRaw = req.query.monthIndex;
        if (!financialYear || !isValidFinancialYear(financialYear)) {
            return res.status(400).json({ message: "Valid financialYear is required" });
        }
        const monthIndex = typeof monthIndexRaw === "string" ? parseInt(monthIndexRaw, 10) : Number(monthIndexRaw);
        if (!Number.isInteger(monthIndex) || monthIndex < 0 || monthIndex > 11) {
            return res.status(400).json({ message: "monthIndex must be an integer from 0 to 11" });
        }
        const buckets = (0, monthWiseSalesReportAmount_1.buildFyMonthBuckets)(financialYear, timeZone);
        const bucket = buckets[monthIndex];
        const completedOrderFilter = await (0, orderSaleAmount_1.getCompletedOrderFilter)();
        const orders = await prisma_1.prisma.order.findMany({
            where: {
                ...completedOrderFilter,
                orderDate: { gte: bucket.start, lt: bucket.end },
            },
            select: MONTH_SALE_DETAIL_ORDER_SELECT,
            orderBy: { orderDate: "desc" },
        });
        const orderRows = orders.map((o) => ({
            orderId: o.id,
            orderDate: new Date(o.orderDate).toISOString(),
            partyName: o.Customer?.CustomerDetail?.[0]?.dbName ?? "—",
            orderValueBasic: (0, orderSaleAmount_1.computeOrderGrossSaleForReport)(o),
        }));
        const totalSale = orderRows.reduce((sum, row) => sum + row.orderValueBasic, 0);
        res.json({
            financialYear,
            monthIndex,
            monthLabel: bucket.monthLabel,
            totalSale,
            orderCount: orderRows.length,
            orders: orderRows,
        });
    }
    catch (error) {
        console.error("Month-wise sales detail error:", error);
        res.status(500).json({ message: "Failed to load month-wise sales detail" });
    }
};
exports.getMonthWiseSalesDetail = getMonthWiseSalesDetail;
const upsertMonthWiseSalesReport = async (req, res) => {
    try {
        const { financialYear, monthIndex, primaryTarget, dmsAchieved, remark } = req.body;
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
        if (primaryTarget !== undefined)
            updateData.primaryTarget = primaryTarget;
        if (dmsAchieved !== undefined)
            updateData.dmsAchieved = dmsAchieved;
        if (remark !== undefined)
            updateData.remark = remark;
        const entry = await prisma_1.prisma.monthWiseSalesReport.upsert({
            where: {
                financialYear_monthIndex: { financialYear, monthIndex },
            },
            update: updateData,
            create: {
                financialYear,
                monthIndex,
                primaryTarget: primaryTarget ?? null,
                dmsAchieved: dmsAchieved ?? null,
                remark: remark ?? null,
            },
        });
        res.json({ entry });
    }
    catch (error) {
        console.error("Upsert month-wise sales report error:", error);
        res.status(500).json({ message: "Failed to save month-wise sales report entry" });
    }
};
exports.upsertMonthWiseSalesReport = upsertMonthWiseSalesReport;
//# sourceMappingURL=monthWiseSalesReport.controller.js.map