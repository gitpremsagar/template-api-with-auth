"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.getDailyStockMovements = exports.bulkUpdateOpeningStockFields = exports.getBulkUpdateTemplate = exports.updateOpeningStockField = exports.getDailyStockReport = exports.recordCurrentStockWithDate = exports.OPENING_STOCK_TEXT_FIELDS = exports.OPENING_STOCK_EXTRA_FIELDS = void 0;
exports.recordOpeningStockForDate = recordOpeningStockForDate;
const prisma_1 = require("../lib/prisma");
exports.OPENING_STOCK_EXTRA_FIELDS = [
    "allocation",
    "dip",
    "pendingQuantity",
    "requirement",
    "tallyQuantity",
];
exports.OPENING_STOCK_TEXT_FIELDS = ["remarks"];
const OPENING_STOCK_EDITABLE_FIELDS = [
    ...exports.OPENING_STOCK_EXTRA_FIELDS,
    ...exports.OPENING_STOCK_TEXT_FIELDS,
];
const REMARKS_MAX_LENGTH = 500;
function toNullableInt(value) {
    return value === null || value === undefined ? null : value;
}
function emptyOpeningExtras() {
    return {
        allocation: null,
        dip: null,
        pendingQuantity: null,
        requirement: null,
        tallyQuantity: null,
        remarks: null,
    };
}
function toNullableString(value) {
    if (value === null || value === undefined)
        return null;
    const trimmed = value.trim();
    return trimmed === "" ? null : trimmed;
}
const OPENING_STOCK_NOT_RECORDED_MESSAGE = "Opening stock has not been recorded for this date. Record opening stock before bulk update.";
/** Start of day (00:00:00) and end of day (23:59:59.999) for a YYYY-MM-DD string in local server time. */
function getDayBounds(dateStr) {
    const [y, m, d] = dateStr.split("-").map(Number);
    const dayStart = new Date(y, m - 1, d, 0, 0, 0, 0);
    const dayEnd = new Date(y, m - 1, d, 23, 59, 59, 999);
    // console.log("dayStart", dayStart, "dayEnd", dayEnd)
    return { dayStart, dayEnd };
}
async function countOpeningStockForDate(dayStart, dayEnd) {
    return prisma_1.prisma.openingStock.count({
        where: { snapshotDate: { gte: dayStart, lte: dayEnd } },
    });
}
async function buildBulkTemplateRows(dateStr) {
    const { dayStart, dayEnd } = getDayBounds(dateStr);
    const openingRows = await prisma_1.prisma.openingStock.findMany({
        where: { snapshotDate: { gte: dayStart, lte: dayEnd } },
        select: {
            productId: true,
            quantity: true,
            allocation: true,
            dip: true,
            pendingQuantity: true,
            requirement: true,
            tallyQuantity: true,
            remarks: true,
            Product: {
                select: { id: true, name: true, productCode: true, mrp: true },
            },
        },
    });
    const openingByProduct = new Map();
    for (const r of openingRows) {
        openingByProduct.set(r.productId, {
            quantity: r.quantity,
            extras: mapOpeningStockExtras(r),
            product: r.Product,
        });
    }
    const productIds = [...openingByProduct.keys()];
    if (productIds.length === 0) {
        return [];
    }
    const [inwardAgg, outwardAgg] = await Promise.all([
        prisma_1.prisma.stockRecord.groupBy({
            by: ["productId"],
            where: {
                productId: { in: productIds },
                changeType: "INCREASE",
                changeDate: { gte: dayStart, lte: dayEnd },
            },
            _sum: { changeInStock: true },
        }),
        prisma_1.prisma.stockRecord.groupBy({
            by: ["productId"],
            where: {
                productId: { in: productIds },
                changeType: "DECREASE",
                createdAt: { gte: dayStart, lte: dayEnd },
            },
            _sum: { changeInStock: true },
        }),
    ]);
    const inwardByProduct = new Map(inwardAgg.map((r) => [r.productId, r._sum.changeInStock ?? 0]));
    const outwardByProduct = new Map(outwardAgg.map((r) => [r.productId, Math.abs(r._sum.changeInStock ?? 0)]));
    const rows = [];
    for (const [productId, entry] of openingByProduct) {
        const opening = entry.quantity;
        const inward = inwardByProduct.get(productId) ?? 0;
        const outward = outwardByProduct.get(productId) ?? 0;
        rows.push({
            productId,
            productName: entry.product.name,
            productCode: entry.product.productCode,
            mrp: entry.product.mrp,
            openingStock: opening,
            inwardQuantity: inward,
            outwardQuantity: outward,
            closingStock: opening + inward - outward,
            allocation: entry.extras.allocation,
            dip: entry.extras.dip,
            pendingQuantity: entry.extras.pendingQuantity,
            requirement: entry.extras.requirement,
            tallyQuantity: entry.extras.tallyQuantity,
            remarks: entry.extras.remarks,
        });
    }
    rows.sort((a, b) => a.productCode.localeCompare(b.productCode));
    return rows;
}
function parseOptionalNonNegativeInt(value) {
    if (value === null || value === undefined)
        return undefined;
    if (typeof value === "number" && Number.isInteger(value) && value >= 0)
        return value;
    return undefined;
}
function buildProductLookupMaps(products) {
    const productByCode = new Map();
    const productByName = new Map();
    for (const p of products) {
        productByCode.set(p.productCode.trim().toLowerCase(), p);
        productByCode.set(p.productCode.trim(), p);
        const nameKey = p.name.trim().toLowerCase();
        const existing = productByName.get(nameKey);
        if (existing === "ambiguous" || (existing && existing.id !== p.id)) {
            productByName.set(nameKey, "ambiguous");
        }
        else {
            productByName.set(nameKey, p);
        }
    }
    return { productByCode, productByName };
}
function resolveProductForBulkRow(row, productByCode, productByName) {
    const productCode = (row.productCode ?? "").trim();
    const productName = (row.productName ?? "").trim();
    if (!productCode && !productName) {
        return { product: null, reason: "Product code or product name is required" };
    }
    if (productCode) {
        const byCode = productByCode.get(productCode) ?? productByCode.get(productCode.toLowerCase());
        if (byCode)
            return { product: byCode };
        if (!productName) {
            return { product: null, reason: "Unknown product code" };
        }
    }
    if (productName) {
        const byName = productByName.get(productName.toLowerCase());
        if (byName === "ambiguous") {
            return { product: null, reason: "Multiple products match this name; use product code" };
        }
        if (byName)
            return { product: byName };
        return {
            product: null,
            reason: productCode ? "Unknown product code and product name" : "Unknown product name",
        };
    }
    return { product: null, reason: "Unknown product code" };
}
/**
 * Internal: record opening stock for a given date. Used by HTTP handler and by cron.
 * Rebuilds the full snapshot for the given date in bulk to avoid per-item writes.
 */
async function recordOpeningStockForDate(snapshotDate) {
    const batches = await prisma_1.prisma.stockBatch.groupBy({
        by: ["productId"],
        _sum: { stockQuantity: true },
    });
    const productIds = new Set(batches.map((b) => b.productId));
    const allProducts = await prisma_1.prisma.product.findMany({
        select: { id: true },
    });
    const missing = allProducts.filter((p) => !productIds.has(p.id));
    const existingRows = await prisma_1.prisma.openingStock.findMany({
        where: { snapshotDate },
        select: {
            productId: true,
            allocation: true,
            dip: true,
            pendingQuantity: true,
            requirement: true,
            tallyQuantity: true,
            remarks: true,
        },
    });
    const extrasByProduct = new Map(existingRows.map((r) => [
        r.productId,
        {
            allocation: r.allocation,
            dip: r.dip,
            pendingQuantity: r.pendingQuantity,
            requirement: r.requirement,
            tallyQuantity: r.tallyQuantity,
            remarks: r.remarks,
        },
    ]));
    const snapshotRows = [
        ...batches.map((b) => {
            const extras = extrasByProduct.get(b.productId);
            return {
                snapshotDate,
                productId: b.productId,
                quantity: b._sum.stockQuantity ?? 0,
                allocation: extras?.allocation ?? null,
                dip: extras?.dip ?? null,
                pendingQuantity: extras?.pendingQuantity ?? null,
                requirement: extras?.requirement ?? null,
                tallyQuantity: extras?.tallyQuantity ?? null,
                remarks: extras?.remarks ?? null,
            };
        }),
        ...missing.map((p) => {
            const extras = extrasByProduct.get(p.id);
            return {
                snapshotDate,
                productId: p.id,
                quantity: 0,
                allocation: extras?.allocation ?? null,
                dip: extras?.dip ?? null,
                pendingQuantity: extras?.pendingQuantity ?? null,
                requirement: extras?.requirement ?? null,
                tallyQuantity: extras?.tallyQuantity ?? null,
                remarks: extras?.remarks ?? null,
            };
        }),
    ];
    await prisma_1.prisma.$transaction([
        prisma_1.prisma.openingStock.deleteMany({ where: { snapshotDate } }),
        ...(snapshotRows.length
            ? [prisma_1.prisma.openingStock.createMany({ data: snapshotRows })]
            : []),
    ]);
    return { productCount: batches.length + missing.length };
}
/**
 * Record opening stock for a given date (default: today). Used by "Record opening stock" button and by cron.
 */
const recordCurrentStockWithDate = async (req, res) => {
    try {
        // const dateStr = (req.query.date as string) || req.body?.date;
        // const raw = dateStr ? dateStr.trim() : null;
        // const [y, m, d] = raw
        //   ? raw.split("-").map(Number)
        //   : [new Date().getFullYear(), new Date().getMonth() + 1, new Date().getDate()];
        const snapshotDate = new Date();
        // console.log("snapshotDate", snapshotDate)
        const { productCount } = await recordOpeningStockForDate(snapshotDate);
        res.json({
            message: "Opening stock recorded successfully",
            date: snapshotDate.toISOString().slice(0, 10),
            productCount,
        });
    }
    catch (error) {
        console.error("Error recording opening stock:\n", error);
        res.status(500).json({ message: "Internal server error" });
    }
};
exports.recordCurrentStockWithDate = recordCurrentStockWithDate;
/** Sum planned purchase qty per product for active purchases not yet added to stock. */
async function fetchOnPassageQuantityByProduct() {
    const agg = await prisma_1.prisma.purchaseStockBatch.groupBy({
        by: ["productId"],
        where: {
            Purchase: {
                purchaseTransportStatus: { not: "COMPLETED" },
                // MongoDB/Prisma does not match `stockAddedAt: null`; use live batch absence instead.
                stockBatches: { none: {} },
            },
        },
        _sum: { stockQuantity: true },
    });
    return new Map(agg.map((r) => [r.productId, r._sum.stockQuantity ?? 0]));
}
/**
 * GET /api/opening-stock/report?date=YYYY-MM-DD
 * Returns for the selected date, per product: openingStock, inwardQuantity, outwardQuantity, closingStock, onPassageQuantity.
 * closingStock = openingStock + inwardQuantity - outwardQuantity.
 * onPassageQuantity = current qty on active purchases not yet added to stock (not date-scoped).
 */
const getDailyStockReport = async (req, res) => {
    try {
        // console.log(req.query.date);
        const dateStr = req.query.date?.trim();
        // console.log("dateStr", dateStr)
        if (!dateStr) {
            return res.status(400).json({ message: "Query parameter 'date' (YYYY-MM-DD) is required" });
        }
        const { dayStart, dayEnd } = getDayBounds(dateStr);
        // console.log("dayStart", dayStart, "dayEnd", dayEnd)
        const [products, openingRows, inwardAgg, outwardAgg, onPassageByProduct] = await Promise.all([
            prisma_1.prisma.product.findMany({
                select: {
                    id: true,
                    name: true,
                    productCode: true,
                    mrp: true,
                },
                orderBy: { productCode: "asc" },
            }),
            prisma_1.prisma.openingStock.findMany({
                where: { snapshotDate: { gte: dayStart, lte: dayEnd } },
                select: {
                    productId: true,
                    quantity: true,
                    allocation: true,
                    dip: true,
                    pendingQuantity: true,
                    requirement: true,
                    tallyQuantity: true,
                    remarks: true,
                },
            }),
            prisma_1.prisma.stockRecord.groupBy({
                by: ["productId"],
                where: {
                    changeType: "INCREASE",
                    changeDate: { gte: dayStart, lte: dayEnd },
                },
                _sum: { changeInStock: true },
            }),
            prisma_1.prisma.stockRecord.groupBy({
                by: ["productId"],
                where: {
                    changeType: "DECREASE",
                    createdAt: { gte: dayStart, lte: dayEnd },
                },
                _sum: { changeInStock: true },
            }),
            fetchOnPassageQuantityByProduct(),
        ]);
        const openingByProduct = new Map(openingRows.map((r) => [r.productId, r.quantity]));
        const openingExtrasByProduct = new Map();
        for (const r of openingRows) {
            openingExtrasByProduct.set(r.productId, mapOpeningStockExtras(r));
        }
        const inwardByProduct = new Map(inwardAgg.map((r) => [r.productId, r._sum.changeInStock ?? 0]));
        const outwardByProduct = new Map(outwardAgg.map((r) => [r.productId, Math.abs(r._sum.changeInStock ?? 0)]));
        const rows = products.map((p) => {
            const opening = openingByProduct.get(p.id) ?? 0;
            const inward = inwardByProduct.get(p.id) ?? 0;
            const outward = outwardByProduct.get(p.id) ?? 0;
            const closing = opening + inward - outward;
            const extras = openingExtrasByProduct.get(p.id) ?? emptyOpeningExtras();
            return {
                productId: p.id,
                productName: p.name,
                productCode: p.productCode,
                mrp: p.mrp,
                openingStock: opening,
                inwardQuantity: inward,
                outwardQuantity: outward,
                closingStock: closing,
                onPassageQuantity: onPassageByProduct.get(p.id) ?? 0,
                allocation: extras.allocation,
                dip: extras.dip,
                pendingQuantity: extras.pendingQuantity,
                requirement: extras.requirement,
                tallyQuantity: extras.tallyQuantity,
                remarks: extras.remarks,
            };
        });
        res.json({
            date: dateStr,
            dayStart: dayStart.toISOString(),
            dayEnd: dayEnd.toISOString(),
            rows,
        });
    }
    catch (error) {
        console.error("Error fetching daily stock report:\n", error);
        res.status(500).json({ message: "Internal server error" });
    }
};
exports.getDailyStockReport = getDailyStockReport;
const OBJECT_ID_RE = /^[a-f\d]{24}$/i;
function mapOpeningStockExtras(row) {
    return {
        allocation: toNullableInt(row.allocation),
        dip: toNullableInt(row.dip),
        pendingQuantity: toNullableInt(row.pendingQuantity),
        requirement: toNullableInt(row.requirement),
        tallyQuantity: toNullableInt(row.tallyQuantity),
        remarks: toNullableString(row.remarks),
    };
}
/**
 * PATCH /api/opening-stock/fields
 * Set one optional opening-stock metric for a product on a calendar day.
 */
const openingStockExtrasSelect = {
    productId: true,
    allocation: true,
    dip: true,
    pendingQuantity: true,
    requirement: true,
    tallyQuantity: true,
    remarks: true,
};
const updateOpeningStockField = async (req, res) => {
    try {
        const dateStr = req.body?.date?.trim();
        const productId = req.body?.productId?.trim();
        const field = req.body?.field;
        const value = req.body?.value;
        if (!dateStr) {
            return res.status(400).json({ message: "Body field 'date' (YYYY-MM-DD) is required" });
        }
        if (!productId) {
            return res.status(400).json({ message: "Body field 'productId' is required" });
        }
        if (!OBJECT_ID_RE.test(productId)) {
            return res.status(400).json({ message: "Invalid productId" });
        }
        if (!OPENING_STOCK_EDITABLE_FIELDS.includes(field)) {
            return res.status(400).json({ message: "Invalid field" });
        }
        let dataValue;
        if (field === "remarks") {
            if (typeof value !== "string") {
                return res.status(400).json({ message: "Remarks must be a string" });
            }
            const trimmed = value.trim();
            if (trimmed.length > REMARKS_MAX_LENGTH) {
                return res.status(400).json({
                    message: `Remarks must be at most ${REMARKS_MAX_LENGTH} characters`,
                });
            }
            dataValue = trimmed === "" ? null : trimmed;
        }
        else {
            if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
                return res.status(400).json({ message: "Value must be a non-negative integer" });
            }
            dataValue = value;
        }
        const product = await prisma_1.prisma.product.findUnique({
            where: { id: productId },
            select: { id: true },
        });
        if (!product) {
            return res.status(404).json({ message: "Product not found" });
        }
        const { dayStart, dayEnd } = getDayBounds(dateStr);
        const existing = await prisma_1.prisma.openingStock.findFirst({
            where: {
                productId,
                snapshotDate: { gte: dayStart, lte: dayEnd },
            },
        });
        const updated = existing
            ? await prisma_1.prisma.openingStock.update({
                where: { id: existing.id },
                data: { [field]: dataValue },
                select: openingStockExtrasSelect,
            })
            : await prisma_1.prisma.openingStock.create({
                data: {
                    snapshotDate: dayStart,
                    productId,
                    quantity: 0,
                    [field]: dataValue,
                },
                select: openingStockExtrasSelect,
            });
        const extras = mapOpeningStockExtras(updated);
        res.json({
            productId: updated.productId,
            ...extras,
        });
    }
    catch (error) {
        console.error("Error updating opening stock field:\n", error);
        res.status(500).json({ message: "Internal server error" });
    }
};
exports.updateOpeningStockField = updateOpeningStockField;
/**
 * GET /api/opening-stock/bulk-update-template?date=YYYY-MM-DD
 */
const getBulkUpdateTemplate = async (req, res) => {
    try {
        const dateStr = req.query.date?.trim();
        if (!dateStr) {
            return res.status(400).json({ message: "Query parameter 'date' (YYYY-MM-DD) is required" });
        }
        const { dayStart, dayEnd } = getDayBounds(dateStr);
        const count = await countOpeningStockForDate(dayStart, dayEnd);
        if (count === 0) {
            return res.status(400).json({ message: OPENING_STOCK_NOT_RECORDED_MESSAGE });
        }
        const rows = await buildBulkTemplateRows(dateStr);
        res.json({
            date: dateStr,
            openingStockRecorded: true,
            rows,
        });
    }
    catch (error) {
        console.error("Error fetching bulk update template:\n", error);
        res.status(500).json({ message: "Internal server error" });
    }
};
exports.getBulkUpdateTemplate = getBulkUpdateTemplate;
/**
 * POST /api/opening-stock/bulk-update-fields
 */
const bulkUpdateOpeningStockFields = async (req, res) => {
    try {
        const dateStr = req.body?.date?.trim();
        const inputRows = req.body?.rows;
        if (!dateStr) {
            return res.status(400).json({ message: "Body field 'date' (YYYY-MM-DD) is required" });
        }
        if (!Array.isArray(inputRows) || inputRows.length === 0) {
            return res.status(400).json({ message: "Body field 'rows' must be a non-empty array" });
        }
        const { dayStart, dayEnd } = getDayBounds(dateStr);
        const count = await countOpeningStockForDate(dayStart, dayEnd);
        if (count === 0) {
            return res.status(400).json({ message: OPENING_STOCK_NOT_RECORDED_MESSAGE });
        }
        const openingRows = await prisma_1.prisma.openingStock.findMany({
            where: { snapshotDate: { gte: dayStart, lte: dayEnd } },
            select: { productId: true },
        });
        const openingProductIds = new Set(openingRows.map((r) => r.productId));
        const errors = [];
        const uniqueCodes = [
            ...new Set(inputRows.map((r) => (r.productCode ?? "").trim()).filter(Boolean)),
        ];
        const uniqueNames = [
            ...new Set(inputRows.map((r) => (r.productName ?? "").trim()).filter(Boolean)),
        ];
        if (uniqueCodes.length === 0 && uniqueNames.length === 0) {
            return res.status(400).json({
                message: "Bulk update validation failed",
                errors: inputRows.map((_, index) => ({
                    row: index + 1,
                    reason: "Product code or product name is required",
                })),
            });
        }
        const productWhere = uniqueCodes.length && uniqueNames.length
            ? {
                OR: [
                    { productCode: { in: uniqueCodes } },
                    { name: { in: uniqueNames } },
                ],
            }
            : uniqueCodes.length
                ? { productCode: { in: uniqueCodes } }
                : { name: { in: uniqueNames } };
        const products = await prisma_1.prisma.product.findMany({
            where: productWhere,
            select: { id: true, productCode: true, name: true },
        });
        const { productByCode, productByName } = buildProductLookupMaps(products);
        const validated = [];
        inputRows.forEach((row, index) => {
            const rowNum = index + 1;
            const productCode = (row.productCode ?? "").trim();
            const productName = (row.productName ?? "").trim();
            const { product, reason } = resolveProductForBulkRow(row, productByCode, productByName);
            if (!product) {
                errors.push({
                    row: rowNum,
                    ...(productCode ? { productCode } : {}),
                    ...(productName ? { productName } : {}),
                    reason: reason ?? "Product not found",
                });
                return;
            }
            if (!openingProductIds.has(product.id)) {
                errors.push({
                    row: rowNum,
                    productCode: product.productCode,
                    productName: product.name,
                    reason: "No opening stock record for this product on the selected date",
                });
                return;
            }
            const patch = {};
            const allocation = parseOptionalNonNegativeInt(row.allocation);
            const dip = parseOptionalNonNegativeInt(row.dip);
            const pendingQuantity = parseOptionalNonNegativeInt(row.pendingQuantity);
            const requirement = parseOptionalNonNegativeInt(row.requirement);
            const tallyQuantity = parseOptionalNonNegativeInt(row.tallyQuantity);
            if (row.allocation !== undefined && allocation === undefined) {
                errors.push({
                    row: rowNum,
                    productCode: product.productCode,
                    productName: product.name,
                    reason: "Allocation must be a non-negative integer",
                });
                return;
            }
            if (row.dip !== undefined && dip === undefined) {
                errors.push({
                    row: rowNum,
                    productCode: product.productCode,
                    productName: product.name,
                    reason: "DIP must be a non-negative integer",
                });
                return;
            }
            if (row.pendingQuantity !== undefined && pendingQuantity === undefined) {
                errors.push({
                    row: rowNum,
                    productCode: product.productCode,
                    productName: product.name,
                    reason: "Pending Qty must be a non-negative integer",
                });
                return;
            }
            if (row.requirement !== undefined && requirement === undefined) {
                errors.push({
                    row: rowNum,
                    productCode: product.productCode,
                    productName: product.name,
                    reason: "Requirement must be a non-negative integer",
                });
                return;
            }
            if (row.tallyQuantity !== undefined && tallyQuantity === undefined) {
                errors.push({
                    row: rowNum,
                    productCode: product.productCode,
                    productName: product.name,
                    reason: "Tally Quantity must be a non-negative integer",
                });
                return;
            }
            if (row.remarks !== undefined) {
                if (row.remarks !== null && typeof row.remarks !== "string") {
                    errors.push({
                        row: rowNum,
                        productCode: product.productCode,
                        productName: product.name,
                        reason: "Remarks must be a string",
                    });
                    return;
                }
                const remarksStr = row.remarks === null ? "" : row.remarks.trim();
                if (remarksStr.length > REMARKS_MAX_LENGTH) {
                    errors.push({
                        row: rowNum,
                        productCode: product.productCode,
                        productName: product.name,
                        reason: `Remarks must be at most ${REMARKS_MAX_LENGTH} characters`,
                    });
                    return;
                }
                patch.remarks = remarksStr === "" ? null : remarksStr;
            }
            if (allocation !== undefined)
                patch.allocation = allocation;
            if (dip !== undefined)
                patch.dip = dip;
            if (pendingQuantity !== undefined)
                patch.pendingQuantity = pendingQuantity;
            if (requirement !== undefined)
                patch.requirement = requirement;
            if (tallyQuantity !== undefined)
                patch.tallyQuantity = tallyQuantity;
            if (Object.keys(patch).length === 0) {
                errors.push({
                    row: rowNum,
                    productCode: product.productCode,
                    productName: product.name,
                    reason: "At least one of Allocation, DIP, Pending Qty, Requirement, Tally Quantity, or Remarks must be provided",
                });
                return;
            }
            validated.push({ productId: product.id, productCode: product.productCode, patch });
        });
        if (errors.length > 0) {
            return res.status(400).json({
                message: "Bulk update validation failed",
                errors,
            });
        }
        await prisma_1.prisma.$transaction(validated.map((item) => prisma_1.prisma.openingStock.updateMany({
            where: {
                productId: item.productId,
                snapshotDate: { gte: dayStart, lte: dayEnd },
            },
            data: item.patch,
        })));
        res.json({
            date: dateStr,
            updatedProductCount: validated.length,
        });
    }
    catch (error) {
        console.error("Error bulk updating opening stock fields:\n", error);
        res.status(500).json({ message: "Internal server error" });
    }
};
exports.bulkUpdateOpeningStockFields = bulkUpdateOpeningStockFields;
function mapMovementRow(r) {
    const when = r.changeDate ?? r.createdAt;
    const orderDbName = r.Order?.Customer?.CustomerDetail?.[0]?.dbName ?? null;
    return {
        id: r.id,
        changeType: r.changeType,
        changeInStock: r.changeInStock,
        reason: r.reason,
        changeDate: when.toISOString(),
        userName: r.User.name ?? "",
        stockBatchId: r.StockBatch.id,
        batchArrivalDate: r.StockBatch.arrivalDate.toISOString(),
        purchaseId: r.StockBatch.purchaseId ?? null,
        orderId: r.Order?.id ?? null,
        orderCustomId: r.Order?.customeOrderId ?? null,
        orderDbName,
        orderDate: r.Order?.orderDate?.toISOString() ?? null,
    };
}
/**
 * GET /api/opening-stock/report/movements?date=YYYY-MM-DD&productId=...
 * Line-level stock records for one product on that calendar day (filtered by changeDate; same changeType rules as the daily report).
 */
const getDailyStockMovements = async (req, res) => {
    try {
        const dateStr = req.query.date?.trim();
        const productId = req.query.productId?.trim();
        if (!dateStr) {
            return res.status(400).json({ message: "Query parameter 'date' (YYYY-MM-DD) is required" });
        }
        if (!productId) {
            return res.status(400).json({ message: "Query parameter 'productId' is required" });
        }
        if (!OBJECT_ID_RE.test(productId)) {
            return res.status(400).json({ message: "Invalid productId" });
        }
        const product = await prisma_1.prisma.product.findUnique({
            where: { id: productId },
            select: { id: true, name: true, productCode: true },
        });
        if (!product) {
            return res.status(404).json({ message: "Product not found" });
        }
        const { dayStart, dayEnd } = getDayBounds(dateStr);
        const [inwardRecords, outwardRecords] = await Promise.all([
            prisma_1.prisma.stockRecord.findMany({
                where: {
                    productId,
                    changeDate: { gte: dayStart, lte: dayEnd },
                    changeType: "INCREASE",
                },
                include: {
                    User: { select: { name: true } },
                    StockBatch: { select: { id: true, arrivalDate: true, purchaseId: true } },
                    Order: {
                        select: {
                            id: true,
                            customeOrderId: true,
                            orderDate: true,
                            Customer: { select: { CustomerDetail: { select: { dbName: true } } } },
                        },
                    },
                },
                orderBy: { changeDate: "asc" },
            }),
            prisma_1.prisma.stockRecord.findMany({
                where: {
                    productId,
                    createdAt: { gte: dayStart, lte: dayEnd },
                    changeType: "DECREASE",
                },
                include: {
                    User: { select: { name: true } },
                    StockBatch: { select: { id: true, arrivalDate: true, purchaseId: true } },
                    Order: {
                        select: {
                            id: true,
                            customeOrderId: true,
                            orderDate: true,
                            Customer: { select: { CustomerDetail: { select: { dbName: true } } } },
                        },
                    },
                },
                orderBy: { createdAt: "asc" },
            }),
        ]);
        res.json({
            date: dateStr,
            dayStart: dayStart.toISOString(),
            dayEnd: dayEnd.toISOString(),
            productId: product.id,
            productName: product.name,
            productCode: product.productCode,
            inward: inwardRecords.map(mapMovementRow),
            outward: outwardRecords.map(mapMovementRow),
        });
    }
    catch (error) {
        console.error("Error fetching daily stock movements:\n", error);
        res.status(500).json({ message: "Internal server error" });
    }
};
exports.getDailyStockMovements = getDailyStockMovements;
//# sourceMappingURL=openingStock.controller.js.map