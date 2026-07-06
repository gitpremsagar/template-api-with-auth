"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.getPartyWiseSalesReport = void 0;
const prisma_1 = require("../lib/prisma");
const orderSaleAmount_1 = require("../lib/orderSaleAmount");
function emptyMetrics(daysInMonth) {
    return {
        avgMonthlyVehicles: 0,
        vehiclesSoldTillDate: 0,
        dailySales: Array.from({ length: daysInMonth }, () => 0),
        dailyOrderIds: Array.from({ length: daysInMonth }, () => []),
        monthTotals: { current: 0, prev1: 0, prev2: 0 },
    };
}
function sumMetrics(a, b) {
    return {
        avgMonthlyVehicles: a.avgMonthlyVehicles + b.avgMonthlyVehicles,
        vehiclesSoldTillDate: a.vehiclesSoldTillDate + b.vehiclesSoldTillDate,
        dailySales: a.dailySales.map((v, i) => v + (b.dailySales[i] ?? 0)),
        dailyOrderIds: a.dailyOrderIds.map((ids, i) => [...ids, ...(b.dailyOrderIds[i] ?? [])]),
        monthTotals: {
            current: a.monthTotals.current + b.monthTotals.current,
            prev1: a.monthTotals.prev1 + b.monthTotals.prev1,
            prev2: a.monthTotals.prev2 + b.monthTotals.prev2,
        },
    };
}
function metricsToRow(metrics, lastBillingDate) {
    return {
        lastBillingDate,
        avgMonthlyVehicles: metrics.avgMonthlyVehicles,
        vehiclesSoldTillDate: metrics.vehiclesSoldTillDate,
        dailySales: metrics.dailySales,
        monthTotals: metrics.monthTotals,
    };
}
function metricsToPartyRow(metrics, lastBillingDate) {
    return {
        ...metricsToRow(metrics, lastBillingDate),
        dailyOrderIds: metrics.dailyOrderIds,
    };
}
function percentChange(current, previous) {
    if (previous === 0)
        return null;
    return Math.round(((current - previous) / previous) * 100);
}
const getPartyWiseSalesReport = async (req, res) => {
    try {
        const timeZone = (0, orderSaleAmount_1.resolveSafeTimeZone)(typeof req.query.timeZone === "string" ? req.query.timeZone : undefined);
        const now = new Date();
        const nowParts = (0, orderSaleAmount_1.getZonedDateParts)(now, timeZone);
        const year = req.query.year
            ? parseInt(req.query.year, 10)
            : nowParts.year;
        const month = req.query.month
            ? parseInt(req.query.month, 10)
            : nowParts.month;
        if (!year || month < 1 || month > 12) {
            return res.status(400).json({ message: "Invalid year or month" });
        }
        const daysInMonth = (0, orderSaleAmount_1.getDaysInMonth)(year, month);
        const isCurrentMonth = year === nowParts.year && month === nowParts.month;
        const todayDay = isCurrentMonth ? nowParts.day : daysInMonth;
        const prev1 = (0, orderSaleAmount_1.addMonths)(year, month, -1);
        const prev2 = (0, orderSaleAmount_1.addMonths)(year, month, -2);
        const monthEnd = (0, orderSaleAmount_1.zonedDateTimeToUtcDate)(timeZone, year, month - 1, daysInMonth, 23, 59, 59, 999);
        const tillDateEnd = (0, orderSaleAmount_1.zonedDateTimeToUtcDate)(timeZone, year, month - 1, todayDay, 23, 59, 59, 999);
        const prev2Start = (0, orderSaleAmount_1.zonedDateTimeToUtcDate)(timeZone, prev2.year, prev2.month - 1, 1, 0, 0, 0, 0);
        const queryStart = prev2Start;
        const queryEnd = isCurrentMonth ? tillDateEnd : monthEnd;
        const tags = await prisma_1.prisma.partyReportTag.findMany({
            orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
            include: {
                CustomerDetails: {
                    select: {
                        dbUserId: true,
                        dbName: true,
                    },
                    orderBy: { dbName: "asc" },
                },
            },
        });
        const taggedParties = tags.flatMap((tag) => tag.CustomerDetails.map((cd) => ({
            customerId: cd.dbUserId,
            partyName: cd.dbName,
            tagId: tag.id,
            tagName: tag.name,
            headerColor: tag.headerColor,
            sortOrder: tag.sortOrder,
        })));
        if (taggedParties.length === 0) {
            return res.json({
                monthLabel: (0, orderSaleAmount_1.formatMonthLabel)(year, month),
                year,
                month,
                daysInMonth,
                todayDay,
                isCurrentMonth,
                sundays: Array.from({ length: daysInMonth }, (_, i) => (0, orderSaleAmount_1.isSunday)(year, month, i + 1)),
                monthLabels: {
                    current: (0, orderSaleAmount_1.formatMonthLabel)(year, month),
                    prev1: (0, orderSaleAmount_1.formatMonthLabel)(prev1.year, prev1.month),
                    prev2: (0, orderSaleAmount_1.formatMonthLabel)(prev2.year, prev2.month),
                },
                vehicleSoldTillLabel: (0, orderSaleAmount_1.formatMonthLabel)(year, month),
                tags: [],
                grandTotal: metricsToRow(emptyMetrics(daysInMonth), null),
                compare: {
                    prev1Percent: null,
                    prev2Percent: null,
                    vehicleSoldPercent: null,
                },
            });
        }
        const customerIds = taggedParties.map((p) => p.customerId);
        const completedOrderFilter = await (0, orderSaleAmount_1.getCompletedOrderFilter)();
        const [orders, lastBillingGroups] = await Promise.all([
            prisma_1.prisma.order.findMany({
                where: {
                    ...completedOrderFilter,
                    customerId: { in: customerIds },
                    orderDate: { gte: queryStart, lte: queryEnd },
                },
                select: { id: true, ...orderSaleAmount_1.REPORT_ORDER_SELECT },
            }),
            prisma_1.prisma.order.groupBy({
                by: ["customerId"],
                where: {
                    ...completedOrderFilter,
                    customerId: { in: customerIds },
                },
                _max: { orderDate: true },
            }),
        ]);
        const lastBillingByCustomer = new Map();
        for (const g of lastBillingGroups) {
            lastBillingByCustomer.set(g.customerId, g._max.orderDate ? (0, orderSaleAmount_1.formatBillingDate)(g._max.orderDate, timeZone) : null);
        }
        const metricsByCustomer = new Map();
        const vehicleCountPrev1 = new Map();
        const vehicleCountPrev2 = new Map();
        for (const id of customerIds) {
            metricsByCustomer.set(id, emptyMetrics(daysInMonth));
            vehicleCountPrev1.set(id, 0);
            vehicleCountPrev2.set(id, 0);
        }
        for (const order of orders) {
            const parts = (0, orderSaleAmount_1.getZonedDateParts)(order.orderDate, timeZone);
            const saleAmount = (0, orderSaleAmount_1.computeOrderGrossSaleForReport)(order);
            const customerId = order.customerId;
            const metrics = metricsByCustomer.get(customerId);
            if (!metrics)
                continue;
            if (parts.year === prev2.year && parts.month === prev2.month) {
                vehicleCountPrev2.set(customerId, (vehicleCountPrev2.get(customerId) ?? 0) + 1);
                metrics.monthTotals.prev2 += saleAmount;
            }
            else if (parts.year === prev1.year && parts.month === prev1.month) {
                vehicleCountPrev1.set(customerId, (vehicleCountPrev1.get(customerId) ?? 0) + 1);
                metrics.monthTotals.prev1 += saleAmount;
            }
            else if (parts.year === year && parts.month === month) {
                const dayIndex = parts.day - 1;
                if (dayIndex >= 0 && dayIndex < daysInMonth) {
                    metrics.dailySales[dayIndex] += saleAmount;
                    metrics.monthTotals.current += saleAmount;
                    metrics.dailyOrderIds[dayIndex].push(order.id);
                }
                if (!isCurrentMonth || parts.day <= todayDay) {
                    metrics.vehiclesSoldTillDate += 1;
                }
            }
        }
        for (const id of customerIds) {
            const metrics = metricsByCustomer.get(id);
            const c1 = vehicleCountPrev1.get(id) ?? 0;
            const c2 = vehicleCountPrev2.get(id) ?? 0;
            metrics.avgMonthlyVehicles = Math.round((c1 + c2) / 2);
        }
        const tagMap = new Map();
        for (const tag of tags) {
            tagMap.set(tag.id, {
                id: tag.id,
                name: tag.name,
                headerColor: tag.headerColor,
                sortOrder: tag.sortOrder,
                parties: [],
                subtotalMetrics: emptyMetrics(daysInMonth),
            });
        }
        for (const party of taggedParties) {
            const metrics = metricsByCustomer.get(party.customerId) ?? emptyMetrics(daysInMonth);
            const tagEntry = tagMap.get(party.tagId);
            tagEntry.parties.push({
                customerId: party.customerId,
                partyName: party.partyName,
                ...metricsToPartyRow(metrics, lastBillingByCustomer.get(party.customerId) ?? null),
            });
            tagEntry.subtotalMetrics = sumMetrics(tagEntry.subtotalMetrics, metrics);
        }
        const reportTags = Array.from(tagMap.values())
            .filter((t) => t.parties.length > 0)
            .map((t) => ({
            id: t.id,
            name: t.name,
            headerColor: t.headerColor,
            sortOrder: t.sortOrder,
            parties: t.parties,
            subtotal: metricsToRow(t.subtotalMetrics, null),
        }));
        let grandTotalMetrics = emptyMetrics(daysInMonth);
        for (const tag of reportTags) {
            const tagMetrics = tagMap.get(tag.id).subtotalMetrics;
            grandTotalMetrics = sumMetrics(grandTotalMetrics, tagMetrics);
        }
        const grandTotal = metricsToRow(grandTotalMetrics, null);
        res.json({
            monthLabel: (0, orderSaleAmount_1.formatMonthLabel)(year, month),
            year,
            month,
            daysInMonth,
            todayDay,
            isCurrentMonth,
            sundays: Array.from({ length: daysInMonth }, (_, i) => (0, orderSaleAmount_1.isSunday)(year, month, i + 1)),
            monthLabels: {
                current: (0, orderSaleAmount_1.formatMonthLabel)(year, month),
                prev1: (0, orderSaleAmount_1.formatMonthLabel)(prev1.year, prev1.month),
                prev2: (0, orderSaleAmount_1.formatMonthLabel)(prev2.year, prev2.month),
            },
            vehicleSoldTillLabel: (0, orderSaleAmount_1.formatMonthLabel)(year, month),
            tags: reportTags,
            grandTotal,
            compare: {
                prev1Percent: percentChange(grandTotal.monthTotals.current, grandTotal.monthTotals.prev1),
                prev2Percent: percentChange(grandTotal.monthTotals.prev1, grandTotal.monthTotals.prev2),
                vehicleSoldPercent: percentChange(grandTotal.vehiclesSoldTillDate, grandTotal.avgMonthlyVehicles),
            },
        });
    }
    catch (error) {
        console.error("Party-wise sales report error:", error);
        res.status(500).json({ message: "Failed to load party-wise sales report" });
    }
};
exports.getPartyWiseSalesReport = getPartyWiseSalesReport;
//# sourceMappingURL=partyWiseSalesReport.controller.js.map