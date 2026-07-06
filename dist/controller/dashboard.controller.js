"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.deleteDocument = exports.createDocument = exports.deleteContact = exports.createContact = exports.upsertShipmentTarget = exports.getShipmentTargets = exports.getDocuments = exports.getContacts = exports.getActualStock = exports.getNearExpiry = exports.getDbForecastCurrent = exports.getSsForecastYearly = exports.getSsForecastCurrent = exports.getShipmentVsAchieve = exports.getMonthWisePurchases = exports.getMonthWiseSales = exports.getTillDatePurchase = exports.getTillDateSale = exports.getDashboardSummary = void 0;
const prisma_1 = require("../lib/prisma");
const orderItemPriceSnapshot_1 = require("../lib/orderItemPriceSnapshot");
function getZonedDateParts(date, timeZone) {
    const formatter = new Intl.DateTimeFormat("en-US", {
        timeZone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: false,
    });
    const parts = formatter.formatToParts(date);
    const mapped = Object.fromEntries(parts.map((p) => [p.type, p.value]));
    return {
        year: Number(mapped.year),
        month: Number(mapped.month),
        day: Number(mapped.day),
        hour: Number(mapped.hour),
        minute: Number(mapped.minute),
        second: Number(mapped.second),
    };
}
function resolveSafeTimeZone(timeZone) {
    if (!timeZone)
        return "UTC";
    try {
        Intl.DateTimeFormat("en-US", { timeZone }).format(new Date());
        return timeZone;
    }
    catch {
        return "UTC";
    }
}
function getTimeZoneOffsetMs(date, timeZone) {
    const parts = getZonedDateParts(date, timeZone);
    const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second, 0);
    return asUtc - date.getTime();
}
function zonedDateTimeToUtcDate(timeZone, year, monthIndex, day, hour = 0, minute = 0, second = 0, millisecond = 0) {
    let utcMillis = Date.UTC(year, monthIndex, day, hour, minute, second, millisecond);
    for (let i = 0; i < 2; i += 1) {
        const offset = getTimeZoneOffsetMs(new Date(utcMillis), timeZone);
        utcMillis = Date.UTC(year, monthIndex, day, hour, minute, second, millisecond) - offset;
    }
    return new Date(utcMillis);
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
    return ((startYear + 1) % 100) === endTwoDigits;
}
function getFinancialYearRange(fy, timeZone) {
    const startYear = parseInt(fy.split("-")[0], 10);
    const start = zonedDateTimeToUtcDate(timeZone, startYear, 3, 1, 0, 0, 0, 0);
    const end = zonedDateTimeToUtcDate(timeZone, startYear + 1, 3, 1, 0, 0, 0, 0);
    return { start, end };
}
function getQuarterRange(fy, quarter, timeZone) {
    const startYear = parseInt(fy.split("-")[0], 10);
    const quarterStartMonths = [3, 6, 9, 0];
    const startMonth = quarterStartMonths[quarter - 1];
    const startYearForQuarter = quarter === 4 ? startYear + 1 : startYear;
    const start = zonedDateTimeToUtcDate(timeZone, startYearForQuarter, startMonth, 1, 0, 0, 0, 0);
    const nextQuarterStartMonth = quarter === 4 ? 3 : startMonth + 3;
    const nextQuarterStartYear = quarter === 4 ? startYear + 1 : startYearForQuarter;
    const end = zonedDateTimeToUtcDate(timeZone, nextQuarterStartYear, nextQuarterStartMonth, 1, 0, 0, 0, 0);
    return { start, end };
}
const DASHBOARD_ORDER_SELECT = {
    totalPrice: true,
    orderDate: true,
    customerId: true,
    cashDiscountPercent: true,
    ledgerBalance: true,
    OrderItem: {
        select: {
            quantity: true,
            schemeDiscountPercent: true,
            pricingTier: true,
            gstPercentage: true,
            packetsPerCarton: true,
            costPricePerCarton: true,
            costPricePerPacket: true,
            sellingPricePerCartonForDb: true,
            sellingPricePerPacketForDb: true,
            sellingPricePerCartonForRss: true,
            sellingPricePerPacketForRss: true,
        },
    },
};
const TILL_DATE_SALE_ORDER_SELECT = {
    ...DASHBOARD_ORDER_SELECT,
    id: true,
    Customer: {
        select: {
            CustomerDetail: {
                select: { dbName: true },
                take: 1,
            },
        },
    },
};
function computeOrderSaleFromSnapshots(order) {
    if (order.OrderItem.length === 0) {
        return order.totalPrice ?? 0;
    }
    let totalTaxable = 0;
    let totalWithGst = 0;
    let hasAtLeastOneDerivableLine = false;
    for (const item of order.OrderItem) {
        const qty = item.quantity ?? 0;
        const resolved = (0, orderItemPriceSnapshot_1.resolveOrderItemSnapshotRates)(item);
        const rate = resolved?.carton ?? 0;
        const gstPercent = resolved?.gstPercent ?? 0;
        const base = qty * rate;
        if (base > 0)
            hasAtLeastOneDerivableLine = true;
        const schemePercent = item.schemeDiscountPercent ?? 0;
        const schemeAmount = base * (schemePercent / 100);
        const taxable = base - schemeAmount;
        const gstAmount = taxable * (gstPercent / 100);
        totalTaxable += taxable;
        totalWithGst += taxable + gstAmount;
    }
    if (!hasAtLeastOneDerivableLine) {
        return order.totalPrice ?? 0;
    }
    const cashDiscountPercent = order.cashDiscountPercent ?? 0;
    const cashDiscountAmount = totalTaxable * (cashDiscountPercent / 100);
    const chargeableAmount = totalWithGst - cashDiscountAmount;
    const ledgerAdjustment = order.ledgerBalance ?? 0;
    return chargeableAmount + ledgerAdjustment;
}
function computeOrderSaleAfterScheme(order) {
    if (order.OrderItem.length === 0) {
        return order.totalPrice ?? 0;
    }
    let totalAfterScheme = 0;
    let hasAtLeastOneDerivableLine = false;
    for (const item of order.OrderItem) {
        const qty = item.quantity ?? 0;
        const resolved = (0, orderItemPriceSnapshot_1.resolveOrderItemSnapshotRates)(item);
        const rate = resolved?.carton ?? 0;
        const base = qty * rate;
        if (base > 0)
            hasAtLeastOneDerivableLine = true;
        const schemePercent = item.schemeDiscountPercent ?? 0;
        const schemeAmount = base * (schemePercent / 100);
        totalAfterScheme += base - schemeAmount;
    }
    if (!hasAtLeastOneDerivableLine) {
        return order.totalPrice ?? 0;
    }
    return totalAfterScheme;
}
async function getCompletedOrderFilter() {
    const completedOrderStatusType = await prisma_1.prisma.orderStatusType.findFirst({
        where: { name: { in: ["COMPLETE", "COMPLETED"] } },
        select: { id: true },
    });
    return completedOrderStatusType
        ? {
            OR: [{ orderStatusTypeId: completedOrderStatusType.id }, { status: "COMPLETED" }],
        }
        : { status: "COMPLETED" };
}
function parseDashboardQuery(req) {
    const requestTimeZone = typeof req.query.timeZone === "string" ? req.query.timeZone : undefined;
    const timeZone = resolveSafeTimeZone(requestTimeZone);
    const nowRaw = typeof req.query.nowIso === "string" ? new Date(req.query.nowIso) : new Date();
    const now = Number.isNaN(nowRaw.getTime()) ? new Date() : nowRaw;
    const nowParts = getZonedDateParts(now, timeZone);
    const monthStart = zonedDateTimeToUtcDate(timeZone, nowParts.year, nowParts.month - 1, 1, 0, 0, 0, 0);
    const queryFinancialYear = typeof req.query.financialYear === "string" ? req.query.financialYear : undefined;
    const currentFY = isValidFinancialYear(queryFinancialYear)
        ? queryFinancialYear
        : getFinancialYearFromZonedParts(nowParts);
    return { timeZone, now, nowParts, monthStart, currentFY };
}
function computeTillDateSale(orders, monthStart, now) {
    return orders
        .filter((o) => {
        const d = new Date(o.orderDate);
        return d >= monthStart && d <= now;
    })
        .reduce((s, o) => s + computeOrderSaleAfterScheme(o), 0);
}
function computeTillDatePurchase(invoices) {
    return invoices.reduce((s, inv) => s + (inv.invoiceAmount ?? 0), 0);
}
function computeMonthWiseSales(orders, currentFY, timeZone) {
    const monthNames = ["Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec", "Jan", "Feb", "Mar"];
    const fyStartYear = parseInt(currentFY.split("-")[0], 10);
    return monthNames.map((name, i) => {
        const m = (3 + i) % 12;
        const y = m >= 3 ? fyStartYear : fyStartYear + 1;
        const mStart = zonedDateTimeToUtcDate(timeZone, y, m, 1, 0, 0, 0, 0);
        const mEnd = zonedDateTimeToUtcDate(timeZone, y, m + 1, 1, 0, 0, 0, 0);
        const value = orders
            .filter((o) => {
            const d = new Date(o.orderDate);
            return d >= mStart && d < mEnd;
        })
            .reduce((s, o) => s + computeOrderSaleFromSnapshots(o), 0);
        return { month: name, value };
    });
}
function computeMonthWisePurchases(invoices, currentFY, timeZone) {
    const monthNames = ["Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec", "Jan", "Feb", "Mar"];
    const fyStartYear = parseInt(currentFY.split("-")[0], 10);
    return monthNames.map((name, i) => {
        const m = (3 + i) % 12;
        const y = m >= 3 ? fyStartYear : fyStartYear + 1;
        const mStart = zonedDateTimeToUtcDate(timeZone, y, m, 1, 0, 0, 0, 0);
        const mEnd = zonedDateTimeToUtcDate(timeZone, y, m + 1, 1, 0, 0, 0, 0);
        const value = invoices
            .filter((inv) => {
            if (!inv.invoiceDate)
                return false;
            const d = new Date(inv.invoiceDate);
            return d >= mStart && d < mEnd;
        })
            .reduce((s, inv) => s + (inv.invoiceAmount ?? 0), 0);
        return { month: name, value };
    });
}
function buildQuarterly(orders, targets, fy, timeZone) {
    return [1, 2, 3, 4].map((q) => {
        const range = getQuarterRange(fy, q, timeZone);
        const achieved = orders
            .filter((o) => {
            const d = new Date(o.orderDate);
            return d >= range.start && d < range.end;
        })
            .reduce((s, o) => s + computeOrderSaleFromSnapshots(o), 0);
        const target = targets.find((t) => t.quarter === q)?.targetAmount ?? 0;
        return { quarter: `Q${q}`, target, achieved };
    });
}
function buildForecastAndAchievedMaps(forecastItemsCurrentMonth, forecastItemsCurrentFY, allCompletedOrdersCurrentFY, monthStart, now) {
    const forecastMonthByDist = new Map();
    for (const fi of forecastItemsCurrentMonth) {
        const val = fi.quantity * (fi.Product?.costPricePerCarton ?? 0);
        forecastMonthByDist.set(fi.distributorId, (forecastMonthByDist.get(fi.distributorId) ?? 0) + val);
    }
    const forecastYearByDist = new Map();
    for (const fi of forecastItemsCurrentFY) {
        const val = fi.quantity * (fi.Product?.costPricePerCarton ?? 0);
        forecastYearByDist.set(fi.distributorId, (forecastYearByDist.get(fi.distributorId) ?? 0) + val);
    }
    const achievedMonthByDist = new Map();
    const achievedYearByDist = new Map();
    for (const o of allCompletedOrdersCurrentFY) {
        const d = new Date(o.orderDate);
        const val = computeOrderSaleFromSnapshots(o);
        achievedYearByDist.set(o.customerId, (achievedYearByDist.get(o.customerId) ?? 0) + val);
        if (d >= monthStart && d <= now) {
            achievedMonthByDist.set(o.customerId, (achievedMonthByDist.get(o.customerId) ?? 0) + val);
        }
    }
    return { forecastMonthByDist, forecastYearByDist, achievedMonthByDist, achievedYearByDist };
}
const getDashboardSummary = async (_req, res) => {
    try {
        const { timeZone, now, monthStart, currentFY } = parseDashboardQuery(_req);
        const fyRange = getFinancialYearRange(currentFY, timeZone);
        const prevFYStartYear = parseInt(currentFY.split("-")[0], 10) - 1;
        const lastFY = `${prevFYStartYear}-${String(prevFYStartYear + 1).slice(2)}`;
        const lastFYRange = getFinancialYearRange(lastFY, timeZone);
        const completedOrderFilter = await getCompletedOrderFilter();
        const [allCompletedOrdersCurrentFY, allCompletedOrdersLastFY, allInvoicesCurrentFY, currentMonthInvoices, currentFYTargets, lastFYTargets, ssDistributors, allDistributors, forecastItemsCurrentMonth, forecastItemsCurrentFY, nearExpiryBatches, activeBatches, contacts, documents,] = await Promise.all([
            prisma_1.prisma.order.findMany({
                where: {
                    ...completedOrderFilter,
                    orderDate: { gte: fyRange.start, lt: fyRange.end },
                },
                select: DASHBOARD_ORDER_SELECT,
            }),
            prisma_1.prisma.order.findMany({
                where: {
                    ...completedOrderFilter,
                    orderDate: { gte: lastFYRange.start, lt: lastFYRange.end },
                },
                select: DASHBOARD_ORDER_SELECT,
            }),
            prisma_1.prisma.purchaseInvoice.findMany({
                where: { invoiceDate: { gte: fyRange.start, lt: fyRange.end } },
                select: { invoiceAmount: true, invoiceDate: true },
            }),
            prisma_1.prisma.purchaseInvoice.findMany({
                where: { invoiceDate: { gte: monthStart, lte: now } },
                select: { invoiceAmount: true },
            }),
            prisma_1.prisma.shipmentTarget.findMany({
                where: { financialYear: currentFY },
                orderBy: { quarter: "asc" },
            }),
            prisma_1.prisma.shipmentTarget.findMany({
                where: { financialYear: lastFY },
                orderBy: { quarter: "asc" },
            }),
            prisma_1.prisma.customerDetail.findMany({
                where: { dbCategory: "SS" },
                select: { dbUserId: true, dbName: true },
            }),
            prisma_1.prisma.customerDetail.findMany({
                where: { dbCategory: { in: ["DISTRIBUTOR", "SS", "RSS"] } },
                select: { dbUserId: true, dbName: true, dbCategory: true },
            }),
            prisma_1.prisma.forecastItem.findMany({
                where: { forecastDate: { gte: monthStart, lte: now } },
                select: {
                    distributorId: true,
                    quantity: true,
                    Product: { select: { costPricePerCarton: true } },
                },
            }),
            prisma_1.prisma.forecastItem.findMany({
                where: { forecastDate: { gte: fyRange.start, lt: fyRange.end } },
                select: {
                    distributorId: true,
                    quantity: true,
                    Product: { select: { costPricePerCarton: true } },
                },
            }),
            prisma_1.prisma.stockBatch.findMany({
                where: {
                    expiryDate: { lte: new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000) },
                    stockQuantity: { gt: 0 },
                    isArchived: false,
                },
                select: {
                    id: true,
                    expiryDate: true,
                    stockQuantity: true,
                    product: { select: { name: true, productCode: true } },
                },
                orderBy: { expiryDate: "asc" },
                take: 20,
            }),
            prisma_1.prisma.stockBatch.findMany({
                where: { isArchived: false },
                select: {
                    productId: true,
                    stockQuantity: true,
                    product: { select: { name: true, productCode: true } },
                },
            }),
            prisma_1.prisma.contact.findMany({ orderBy: { createdAt: "desc" } }),
            prisma_1.prisma.document.findMany({ orderBy: { createdAt: "desc" } }),
        ]);
        const currentMonthSales = computeTillDateSale(allCompletedOrdersCurrentFY, monthStart, now);
        const currentMonthPurchases = computeTillDatePurchase(currentMonthInvoices);
        const monthWiseSales = computeMonthWiseSales(allCompletedOrdersCurrentFY, currentFY, timeZone);
        const monthWisePurchases = computeMonthWisePurchases(allInvoicesCurrentFY, currentFY, timeZone);
        const currentFYQuarterly = buildQuarterly(allCompletedOrdersCurrentFY, currentFYTargets, currentFY, timeZone);
        const lastFYQuarterly = buildQuarterly(allCompletedOrdersLastFY, lastFYTargets, lastFY, timeZone);
        const { forecastMonthByDist, forecastYearByDist, achievedMonthByDist, achievedYearByDist } = buildForecastAndAchievedMaps(forecastItemsCurrentMonth, forecastItemsCurrentFY, allCompletedOrdersCurrentFY, monthStart, now);
        const ssForecastCurrentMonth = ssDistributors.map((dist) => ({
            distributorId: dist.dbUserId,
            distributorName: dist.dbName,
            forecast: forecastMonthByDist.get(dist.dbUserId) ?? 0,
            achieved: achievedMonthByDist.get(dist.dbUserId) ?? 0,
        }));
        const ssForecastYearly = ssDistributors.map((dist) => ({
            distributorId: dist.dbUserId,
            distributorName: dist.dbName,
            forecast: forecastYearByDist.get(dist.dbUserId) ?? 0,
            achieved: achievedYearByDist.get(dist.dbUserId) ?? 0,
        }));
        const dbForecastCurrentMonth = allDistributors
            .map((dist) => {
            const forecast = forecastMonthByDist.get(dist.dbUserId) ?? 0;
            const achieved = achievedMonthByDist.get(dist.dbUserId) ?? 0;
            return {
                distributorId: dist.dbUserId,
                distributorName: dist.dbName,
                category: dist.dbCategory,
                forecast,
                achieved,
            };
        })
            .filter((row) => row.forecast > 0 || row.achieved > 0);
        const productStockMap = new Map();
        for (const sb of activeBatches) {
            const existing = productStockMap.get(sb.productId);
            if (existing) {
                existing.qty += sb.stockQuantity;
            }
            else {
                productStockMap.set(sb.productId, {
                    name: sb.product.name,
                    code: sb.product.productCode,
                    qty: sb.stockQuantity,
                });
            }
        }
        const actualStock = Array.from(productStockMap.values())
            .sort((a, b) => a.name.localeCompare(b.name))
            .map((s) => ({ productName: s.name, productCode: s.code, quantity: s.qty }));
        res.json({
            currentMonth: {
                tillDateSale: currentMonthSales,
                tillDatePurchase: currentMonthPurchases,
            },
            monthWiseSales,
            monthWisePurchases,
            currentFinancialYear: {
                year: currentFY,
                quarterly: currentFYQuarterly,
            },
            lastFinancialYear: {
                year: lastFY,
                quarterly: lastFYQuarterly,
            },
            ssForecastVsAchieve: {
                currentMonth: ssForecastCurrentMonth,
                yearly: ssForecastYearly,
            },
            dbForecastVsAchieve: {
                currentMonth: dbForecastCurrentMonth,
            },
            reports: {
                nearExpiryProducts: nearExpiryBatches,
                actualStock,
            },
            contacts,
            documents,
        });
    }
    catch (error) {
        console.error("Dashboard error:", error);
        res.status(500).json({ message: "Failed to load dashboard data" });
    }
};
exports.getDashboardSummary = getDashboardSummary;
const getTillDateSale = async (req, res) => {
    try {
        const { now, monthStart } = parseDashboardQuery(req);
        const completedOrderFilter = await getCompletedOrderFilter();
        const orders = await prisma_1.prisma.order.findMany({
            where: {
                ...completedOrderFilter,
                orderDate: { gte: monthStart, lte: now },
            },
            select: TILL_DATE_SALE_ORDER_SELECT,
            orderBy: { orderDate: "desc" },
        });
        const orderRows = orders.map((o) => ({
            orderId: o.id,
            distributorName: o.Customer?.CustomerDetail?.[0]?.dbName ?? "—",
            orderDate: new Date(o.orderDate).toISOString(),
            taxableAmount: computeOrderSaleAfterScheme(o),
        }));
        const tillDateSale = orderRows.reduce((s, row) => s + row.taxableAmount, 0);
        res.json({
            tillDateSale,
            orderCount: orderRows.length,
            orders: orderRows,
        });
    }
    catch (error) {
        console.error("Dashboard till-date-sale error:", error);
        res.status(500).json({ message: "Failed to load till date sale" });
    }
};
exports.getTillDateSale = getTillDateSale;
const getTillDatePurchase = async (req, res) => {
    try {
        const { now, monthStart } = parseDashboardQuery(req);
        const currentMonthInvoices = await prisma_1.prisma.purchaseInvoice.findMany({
            where: { invoiceDate: { gte: monthStart, lte: now } },
            select: { invoiceAmount: true },
        });
        res.json({ tillDatePurchase: computeTillDatePurchase(currentMonthInvoices) });
    }
    catch (error) {
        console.error("Dashboard till-date-purchase error:", error);
        res.status(500).json({ message: "Failed to load till date purchase" });
    }
};
exports.getTillDatePurchase = getTillDatePurchase;
const getMonthWiseSales = async (req, res) => {
    try {
        const { timeZone, currentFY } = parseDashboardQuery(req);
        const fyRange = getFinancialYearRange(currentFY, timeZone);
        const completedOrderFilter = await getCompletedOrderFilter();
        const allCompletedOrdersCurrentFY = await prisma_1.prisma.order.findMany({
            where: { ...completedOrderFilter, orderDate: { gte: fyRange.start, lt: fyRange.end } },
            select: DASHBOARD_ORDER_SELECT,
        });
        res.json({ monthWiseSales: computeMonthWiseSales(allCompletedOrdersCurrentFY, currentFY, timeZone) });
    }
    catch (error) {
        console.error("Dashboard month-wise-sales error:", error);
        res.status(500).json({ message: "Failed to load month wise sales" });
    }
};
exports.getMonthWiseSales = getMonthWiseSales;
const getMonthWisePurchases = async (req, res) => {
    try {
        const { timeZone, currentFY } = parseDashboardQuery(req);
        const fyRange = getFinancialYearRange(currentFY, timeZone);
        const allInvoicesCurrentFY = await prisma_1.prisma.purchaseInvoice.findMany({
            where: { invoiceDate: { gte: fyRange.start, lt: fyRange.end } },
            select: { invoiceAmount: true, invoiceDate: true },
        });
        res.json({
            monthWisePurchases: computeMonthWisePurchases(allInvoicesCurrentFY, currentFY, timeZone),
        });
    }
    catch (error) {
        console.error("Dashboard month-wise-purchases error:", error);
        res.status(500).json({ message: "Failed to load month wise purchases" });
    }
};
exports.getMonthWisePurchases = getMonthWisePurchases;
const getShipmentVsAchieve = async (req, res) => {
    try {
        const { timeZone, currentFY } = parseDashboardQuery(req);
        const fyRange = getFinancialYearRange(currentFY, timeZone);
        const prevFYStartYear = parseInt(currentFY.split("-")[0], 10) - 1;
        const lastFY = `${prevFYStartYear}-${String(prevFYStartYear + 1).slice(2)}`;
        const lastFYRange = getFinancialYearRange(lastFY, timeZone);
        const completedOrderFilter = await getCompletedOrderFilter();
        const [allCompletedOrdersCurrentFY, allCompletedOrdersLastFY, currentFYTargets, lastFYTargets] = await Promise.all([
            prisma_1.prisma.order.findMany({
                where: { ...completedOrderFilter, orderDate: { gte: fyRange.start, lt: fyRange.end } },
                select: DASHBOARD_ORDER_SELECT,
            }),
            prisma_1.prisma.order.findMany({
                where: { ...completedOrderFilter, orderDate: { gte: lastFYRange.start, lt: lastFYRange.end } },
                select: DASHBOARD_ORDER_SELECT,
            }),
            prisma_1.prisma.shipmentTarget.findMany({
                where: { financialYear: currentFY },
                orderBy: { quarter: "asc" },
            }),
            prisma_1.prisma.shipmentTarget.findMany({
                where: { financialYear: lastFY },
                orderBy: { quarter: "asc" },
            }),
        ]);
        res.json({
            currentFinancialYear: {
                year: currentFY,
                quarterly: buildQuarterly(allCompletedOrdersCurrentFY, currentFYTargets, currentFY, timeZone),
            },
            lastFinancialYear: {
                year: lastFY,
                quarterly: buildQuarterly(allCompletedOrdersLastFY, lastFYTargets, lastFY, timeZone),
            },
        });
    }
    catch (error) {
        console.error("Dashboard shipment-vs-achieve error:", error);
        res.status(500).json({ message: "Failed to load shipment vs achieve" });
    }
};
exports.getShipmentVsAchieve = getShipmentVsAchieve;
const getSsForecastCurrent = async (req, res) => {
    try {
        const { timeZone, now, monthStart, currentFY } = parseDashboardQuery(req);
        const fyRange = getFinancialYearRange(currentFY, timeZone);
        const completedOrderFilter = await getCompletedOrderFilter();
        const [allCompletedOrdersCurrentFY, ssDistributors, forecastItemsCurrentMonth, forecastItemsCurrentFY] = await Promise.all([
            prisma_1.prisma.order.findMany({
                where: { ...completedOrderFilter, orderDate: { gte: fyRange.start, lt: fyRange.end } },
                select: DASHBOARD_ORDER_SELECT,
            }),
            prisma_1.prisma.customerDetail.findMany({
                where: { dbCategory: "SS" },
                select: { dbUserId: true, dbName: true },
            }),
            prisma_1.prisma.forecastItem.findMany({
                where: { forecastDate: { gte: monthStart, lte: now } },
                select: {
                    distributorId: true,
                    quantity: true,
                    Product: { select: { costPricePerCarton: true } },
                },
            }),
            prisma_1.prisma.forecastItem.findMany({
                where: { forecastDate: { gte: fyRange.start, lt: fyRange.end } },
                select: {
                    distributorId: true,
                    quantity: true,
                    Product: { select: { costPricePerCarton: true } },
                },
            }),
        ]);
        const { forecastMonthByDist, achievedMonthByDist } = buildForecastAndAchievedMaps(forecastItemsCurrentMonth, forecastItemsCurrentFY, allCompletedOrdersCurrentFY, monthStart, now);
        const ssForecastCurrentMonth = ssDistributors.map((dist) => ({
            distributorId: dist.dbUserId,
            distributorName: dist.dbName,
            forecast: forecastMonthByDist.get(dist.dbUserId) ?? 0,
            achieved: achievedMonthByDist.get(dist.dbUserId) ?? 0,
        }));
        res.json({ ssForecastCurrentMonth });
    }
    catch (error) {
        console.error("Dashboard ss-forecast-current error:", error);
        res.status(500).json({ message: "Failed to load SS forecast (current month)" });
    }
};
exports.getSsForecastCurrent = getSsForecastCurrent;
const getSsForecastYearly = async (req, res) => {
    try {
        const { timeZone, now, monthStart, currentFY } = parseDashboardQuery(req);
        const fyRange = getFinancialYearRange(currentFY, timeZone);
        const completedOrderFilter = await getCompletedOrderFilter();
        const [allCompletedOrdersCurrentFY, ssDistributors, forecastItemsCurrentMonth, forecastItemsCurrentFY] = await Promise.all([
            prisma_1.prisma.order.findMany({
                where: { ...completedOrderFilter, orderDate: { gte: fyRange.start, lt: fyRange.end } },
                select: DASHBOARD_ORDER_SELECT,
            }),
            prisma_1.prisma.customerDetail.findMany({
                where: { dbCategory: "SS" },
                select: { dbUserId: true, dbName: true },
            }),
            prisma_1.prisma.forecastItem.findMany({
                where: { forecastDate: { gte: monthStart, lte: now } },
                select: {
                    distributorId: true,
                    quantity: true,
                    Product: { select: { costPricePerCarton: true } },
                },
            }),
            prisma_1.prisma.forecastItem.findMany({
                where: { forecastDate: { gte: fyRange.start, lt: fyRange.end } },
                select: {
                    distributorId: true,
                    quantity: true,
                    Product: { select: { costPricePerCarton: true } },
                },
            }),
        ]);
        const { forecastYearByDist, achievedYearByDist } = buildForecastAndAchievedMaps(forecastItemsCurrentMonth, forecastItemsCurrentFY, allCompletedOrdersCurrentFY, monthStart, now);
        const ssForecastYearly = ssDistributors.map((dist) => ({
            distributorId: dist.dbUserId,
            distributorName: dist.dbName,
            forecast: forecastYearByDist.get(dist.dbUserId) ?? 0,
            achieved: achievedYearByDist.get(dist.dbUserId) ?? 0,
        }));
        res.json({ ssForecastYearly });
    }
    catch (error) {
        console.error("Dashboard ss-forecast-yearly error:", error);
        res.status(500).json({ message: "Failed to load SS forecast (yearly)" });
    }
};
exports.getSsForecastYearly = getSsForecastYearly;
const getDbForecastCurrent = async (req, res) => {
    try {
        const { timeZone, now, monthStart, currentFY } = parseDashboardQuery(req);
        const fyRange = getFinancialYearRange(currentFY, timeZone);
        const completedOrderFilter = await getCompletedOrderFilter();
        const [allCompletedOrdersCurrentFY, allDistributors, forecastItemsCurrentMonth, forecastItemsCurrentFY] = await Promise.all([
            prisma_1.prisma.order.findMany({
                where: { ...completedOrderFilter, orderDate: { gte: fyRange.start, lt: fyRange.end } },
                select: DASHBOARD_ORDER_SELECT,
            }),
            prisma_1.prisma.customerDetail.findMany({
                where: { dbCategory: { in: ["DISTRIBUTOR", "SS", "RSS"] } },
                select: { dbUserId: true, dbName: true, dbCategory: true },
            }),
            prisma_1.prisma.forecastItem.findMany({
                where: { forecastDate: { gte: monthStart, lte: now } },
                select: {
                    distributorId: true,
                    quantity: true,
                    Product: { select: { costPricePerCarton: true } },
                },
            }),
            prisma_1.prisma.forecastItem.findMany({
                where: { forecastDate: { gte: fyRange.start, lt: fyRange.end } },
                select: {
                    distributorId: true,
                    quantity: true,
                    Product: { select: { costPricePerCarton: true } },
                },
            }),
        ]);
        const { forecastMonthByDist, achievedMonthByDist } = buildForecastAndAchievedMaps(forecastItemsCurrentMonth, forecastItemsCurrentFY, allCompletedOrdersCurrentFY, monthStart, now);
        const dbForecastCurrentMonth = allDistributors
            .map((dist) => {
            const forecast = forecastMonthByDist.get(dist.dbUserId) ?? 0;
            const achieved = achievedMonthByDist.get(dist.dbUserId) ?? 0;
            return {
                distributorId: dist.dbUserId,
                distributorName: dist.dbName,
                category: dist.dbCategory,
                forecast,
                achieved,
            };
        })
            .filter((row) => row.forecast > 0 || row.achieved > 0);
        res.json({ dbForecastCurrentMonth });
    }
    catch (error) {
        console.error("Dashboard db-forecast-current error:", error);
        res.status(500).json({ message: "Failed to load DB forecast (current month)" });
    }
};
exports.getDbForecastCurrent = getDbForecastCurrent;
const getNearExpiry = async (req, res) => {
    try {
        const { now } = parseDashboardQuery(req);
        const nearExpiryBatches = await prisma_1.prisma.stockBatch.findMany({
            where: {
                expiryDate: { lte: new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000) },
                stockQuantity: { gt: 0 },
                isArchived: false,
            },
            select: {
                id: true,
                expiryDate: true,
                stockQuantity: true,
                product: { select: { name: true, productCode: true } },
            },
            orderBy: { expiryDate: "asc" },
            take: 20,
        });
        const nearExpiryProducts = nearExpiryBatches.map((p) => ({
            id: p.id,
            expiryDate: p.expiryDate,
            stockQuantity: p.stockQuantity,
            product: { name: p.product.name, productCode: p.product.productCode },
        }));
        res.json({ nearExpiryProducts });
    }
    catch (error) {
        console.error("Dashboard near-expiry error:", error);
        res.status(500).json({ message: "Failed to load near expiry products" });
    }
};
exports.getNearExpiry = getNearExpiry;
const getActualStock = async (_req, res) => {
    try {
        const activeBatches = await prisma_1.prisma.stockBatch.findMany({
            where: { isArchived: false },
            select: {
                productId: true,
                stockQuantity: true,
                product: { select: { name: true, productCode: true } },
            },
        });
        const productStockMap = new Map();
        for (const sb of activeBatches) {
            const existing = productStockMap.get(sb.productId);
            if (existing) {
                existing.qty += sb.stockQuantity;
            }
            else {
                productStockMap.set(sb.productId, {
                    name: sb.product.name,
                    code: sb.product.productCode,
                    qty: sb.stockQuantity,
                });
            }
        }
        const actualStock = Array.from(productStockMap.values())
            .sort((a, b) => a.name.localeCompare(b.name))
            .map((s) => ({ productName: s.name, productCode: s.code, quantity: s.qty }));
        res.json({ actualStock });
    }
    catch (error) {
        console.error("Dashboard actual-stock error:", error);
        res.status(500).json({ message: "Failed to load actual stock" });
    }
};
exports.getActualStock = getActualStock;
const getContacts = async (_req, res) => {
    try {
        const contacts = await prisma_1.prisma.contact.findMany({ orderBy: { createdAt: "desc" } });
        res.json({ contacts });
    }
    catch (error) {
        console.error("Dashboard contacts error:", error);
        res.status(500).json({ message: "Failed to load contacts" });
    }
};
exports.getContacts = getContacts;
const getDocuments = async (_req, res) => {
    try {
        const documents = await prisma_1.prisma.document.findMany({ orderBy: { createdAt: "desc" } });
        res.json({ documents });
    }
    catch (error) {
        console.error("Dashboard documents error:", error);
        res.status(500).json({ message: "Failed to load documents" });
    }
};
exports.getDocuments = getDocuments;
const getShipmentTargets = async (req, res) => {
    try {
        const { financialYear } = req.query;
        const where = financialYear ? { financialYear: financialYear } : {};
        const targets = await prisma_1.prisma.shipmentTarget.findMany({
            where,
            orderBy: [{ financialYear: "desc" }, { quarter: "asc" }],
        });
        res.json({ targets });
    }
    catch (error) {
        console.error("Error fetching shipment targets:", error);
        res.status(500).json({ message: "Failed to fetch shipment targets" });
    }
};
exports.getShipmentTargets = getShipmentTargets;
const upsertShipmentTarget = async (req, res) => {
    try {
        const { financialYear, quarter, targetAmount } = req.body;
        if (!financialYear || !quarter || targetAmount === undefined) {
            return res.status(400).json({ message: "financialYear, quarter, and targetAmount are required" });
        }
        const target = await prisma_1.prisma.shipmentTarget.upsert({
            where: { financialYear_quarter: { financialYear, quarter } },
            update: { targetAmount },
            create: { financialYear, quarter, targetAmount },
        });
        res.json({ target });
    }
    catch (error) {
        console.error("Error upserting shipment target:", error);
        res.status(500).json({ message: "Failed to save shipment target" });
    }
};
exports.upsertShipmentTarget = upsertShipmentTarget;
const createContact = async (req, res) => {
    try {
        const { name, phone, email, role } = req.body;
        const contact = await prisma_1.prisma.contact.create({ data: { name, phone, email, role } });
        res.status(201).json({ contact });
    }
    catch (error) {
        console.error("Error creating contact:", error);
        res.status(500).json({ message: "Failed to create contact" });
    }
};
exports.createContact = createContact;
const deleteContact = async (req, res) => {
    try {
        await prisma_1.prisma.contact.delete({ where: { id: req.params.id } });
        res.json({ message: "Contact deleted" });
    }
    catch (error) {
        console.error("Error deleting contact:", error);
        res.status(500).json({ message: "Failed to delete contact" });
    }
};
exports.deleteContact = deleteContact;
const createDocument = async (req, res) => {
    try {
        const { title, fileUrl, note } = req.body;
        const document = await prisma_1.prisma.document.create({ data: { title, fileUrl, note } });
        res.status(201).json({ document });
    }
    catch (error) {
        console.error("Error creating document:", error);
        res.status(500).json({ message: "Failed to create document" });
    }
};
exports.createDocument = createDocument;
const deleteDocument = async (req, res) => {
    try {
        await prisma_1.prisma.document.delete({ where: { id: req.params.id } });
        res.json({ message: "Document deleted" });
    }
    catch (error) {
        console.error("Error deleting document:", error);
        res.status(500).json({ message: "Failed to delete document" });
    }
};
exports.deleteDocument = deleteDocument;
//# sourceMappingURL=dashboard.controller.js.map