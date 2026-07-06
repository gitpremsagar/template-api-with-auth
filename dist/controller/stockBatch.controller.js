"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.getStockAlerts = exports.getStockBatchesByProductId = exports.getStockStats = exports.toggleStockArchive = exports.deleteStockBatch = exports.updateStockBatch = exports.getStockBatchById = exports.getStockBatches = exports.createStockBatch = void 0;
const prisma_1 = require("../lib/prisma");
const getCreatedByForStockRecord_1 = require("../lib/getCreatedByForStockRecord");
const stockRecordChangeMeta_1 = require("../lib/stockRecordChangeMeta");
// Order status: "loaded" = completed; reserved = assigned to orders not yet completed (same as order.controller)
const COMPLETED_ORDER_STATUS_TYPE_ID = "699fac111dcdb78a50623ee9";
// Create a new stock entry
const createStockBatch = async (req, res) => {
    try {
        const { productId, manufacturingDate, arrivalDate, stockQuantity, isArchived, } = req.body;
        const quantity = Number(stockQuantity) || 0;
        // Verify that product exists
        const product = await prisma_1.prisma.product.findUnique({ where: { id: productId } });
        if (!product) {
            return res.status(404).json({ message: "Product not found" });
        }
        // Calculate expiry date based on manufacturing date and product's life
        if (!product.lifeOfProduct) {
            return res.status(400).json({
                message: "Product does not have a lifeOfProduct value. Cannot calculate expiry date."
            });
        }
        const manufacturingDateObj = new Date(manufacturingDate);
        const expiryDate = new Date(manufacturingDateObj);
        expiryDate.setMonth(expiryDate.getMonth() + product.lifeOfProduct);
        // Create stock entry
        const stock = await prisma_1.prisma.stockBatch.create({
            data: {
                productId,
                manufacturingDate: manufacturingDateObj,
                arrivalDate: new Date(arrivalDate),
                expiryDate: expiryDate,
                stockQuantity: quantity,
                isArchived: isArchived || false,
            },
            include: {
                product: {
                    include: {
                        Category: true,
                    },
                },
            },
        });
        // Record arrival in StockRecord so daily report inward quantity is correct
        if (quantity > 0) {
            const createdBy = await (0, getCreatedByForStockRecord_1.getCreatedByForStockRecord)(req);
            const arrival = new Date(arrivalDate);
            const changeMeta = (0, stockRecordChangeMeta_1.buildStockRecordChangeFields)({
                changeInStock: quantity,
                changeDate: arrival,
            });
            await prisma_1.prisma.stockRecord.create({
                data: {
                    productId,
                    stockBatchId: stock.id,
                    changeInStock: quantity,
                    reason: "ARRIVAL_FROM_SUPPLIER",
                    createdBy,
                    ...changeMeta,
                },
            });
        }
        res.status(201).json({ stock });
    }
    catch (error) {
        console.error("Error creating stock:\n", error);
        res.status(500).json({ message: "Internal server error" });
    }
};
exports.createStockBatch = createStockBatch;
// Get all stock entries with pagination and filtering
const getStockBatches = async (req, res) => {
    try {
        const { page = 1, limit = 10, search, productId, isArchived, expired, lowStock, } = req.query;
        // Convert string values to numbers
        const pageNum = parseInt(page, 10) || 1;
        const limitNum = parseInt(limit, 10) || 10;
        const skip = (pageNum - 1) * limitNum;
        // Build where clause
        const where = {};
        if (search) {
            where.OR = [
                { product: { name: { contains: search, mode: "insensitive" } } },
                { product: { productCode: { contains: search, mode: "insensitive" } } },
            ];
        }
        if (productId) {
            where.productId = productId;
        }
        if (isArchived !== undefined) {
            where.isArchived = isArchived;
        }
        if (expired !== undefined) {
            if (expired) {
                where.expiryDate = { lt: new Date() };
            }
            else {
                where.expiryDate = { gte: new Date() };
            }
        }
        if (lowStock !== undefined) {
            if (lowStock) {
                where.AND = [
                    { stockQuantity: { gt: 0 } },
                    {
                        product: {
                            lowStockLimit: { gt: 0 },
                        },
                    },
                ];
                // This is a simplified check - you might want to implement more sophisticated logic
                where.stockQuantity = { lte: 10 }; // Example threshold
            }
        }
        const [stockBatches, total] = await Promise.all([
            prisma_1.prisma.stockBatch.findMany({
                where,
                skip,
                take: limitNum,
                include: {
                    product: {
                        include: {
                            Category: {
                                select: {
                                    id: true,
                                    name: true,
                                },
                            },
                        },
                    },
                    StockRecord: {
                        orderBy: { createdAt: "desc" },
                        // take: 5, // Get last 5 stock records
                    },
                },
                orderBy: { createdAt: "desc" },
            }),
            prisma_1.prisma.stockBatch.count({ where }),
        ]);
        const totalPages = Math.ceil(total / limitNum);
        res.json({
            stockBatches,
            pagination: {
                page: pageNum,
                limit: limitNum,
                total,
                totalPages,
                hasNext: pageNum < totalPages,
                hasPrev: pageNum > 1,
            },
        });
    }
    catch (error) {
        console.error("Error fetching stocks:\n", error);
        res.status(500).json({ message: "Internal server error" });
    }
};
exports.getStockBatches = getStockBatches;
// Get a single stock entry by ID
const getStockBatchById = async (req, res) => {
    try {
        const { id } = req.params;
        const stockBatch = await prisma_1.prisma.stockBatch.findUnique({
            where: { id },
            include: {
                product: {
                    include: {
                        Category: true,
                    },
                },
                StockRecord: {
                    orderBy: { createdAt: "desc" },
                    include: {
                        User: {
                            select: {
                                id: true,
                                name: true,
                                email: true,
                            },
                        },
                    },
                },
            },
        });
        if (!stockBatch) {
            return res.status(404).json({ message: "Stock not found" });
        }
        res.json({ stockBatch });
    }
    catch (error) {
        console.error("Error fetching stock:\n", error);
        res.status(500).json({ message: "Internal server error" });
    }
};
exports.getStockBatchById = getStockBatchById;
// Update a stock entry
const updateStockBatch = async (req, res) => {
    try {
        const { id } = req.params;
        const updateData = req.body;
        // Check if stock exists
        const existingStockBatch = await prisma_1.prisma.stockBatch.findUnique({
            where: { id },
        });
        if (!existingStockBatch) {
            return res.status(404).json({ message: "Stock not found" });
        }
        // Get product for expiry date calculation (use updated productId or existing one)
        const productIdToUse = updateData.productId || existingStockBatch.productId;
        const product = await prisma_1.prisma.product.findUnique({
            where: { id: productIdToUse },
        });
        if (!product) {
            return res.status(404).json({ message: "Product not found" });
        }
        // Recalculate expiry date if manufacturing date is being updated or product is being changed
        if (updateData.manufacturingDate || updateData.productId) {
            // Convert manufacturing date to Date object if provided
            const manufacturingDateToUse = updateData.manufacturingDate
                ? new Date(updateData.manufacturingDate)
                : existingStockBatch.manufacturingDate;
            if (!product.lifeOfProduct) {
                return res.status(400).json({
                    message: "Product does not have a lifeOfProduct value. Cannot calculate expiry date."
                });
            }
            const expiryDate = new Date(manufacturingDateToUse);
            expiryDate.setMonth(expiryDate.getMonth() + product.lifeOfProduct);
            updateData.expiryDate = expiryDate;
            updateData.manufacturingDate = manufacturingDateToUse;
        }
        // Convert date strings to Date objects for other dates
        if (updateData.arrivalDate) {
            updateData.arrivalDate = new Date(updateData.arrivalDate);
        }
        const stockBatch = await prisma_1.prisma.stockBatch.update({
            where: { id },
            data: updateData,
            include: {
                product: {
                    include: {
                        Category: true,
                    },
                },
            },
        });
        res.json({ stockBatch });
    }
    catch (error) {
        console.error("Error updating stock:\n", error);
        res.status(500).json({ message: "Internal server error" });
    }
};
exports.updateStockBatch = updateStockBatch;
// OrderStatusType IDs that block stock batch deletion (from anshGroupErp.OrderStatusType)
const BLOCKED_ORDER_STATUS_TYPE_IDS = new Set([
    "699f1bcc58a2f2472223b361", // PENDING
    "699f1bff58a2f2472223b362", // MODIFYING
    "699f1c3458a2f2472223b363", // FINALIZED
    "699f1c8658a2f2472223b364", // PULLING
    "699f1c9f58a2f2472223b365", // LOADING
]);
// Delete a stock entry
const deleteStockBatch = async (req, res) => {
    try {
        const { id } = req.params;
        // Check if stock exists
        const existingStockBatch = await prisma_1.prisma.stockBatch.findUnique({
            where: { id },
        });
        if (!existingStockBatch) {
            return res.status(404).json({ message: "Stock not found" });
        }
        // Get stock records linked to this batch, with order (for orderStatusTypeId)
        const stockRecords = await prisma_1.prisma.stockRecord.findMany({
            where: {
                stockBatchId: existingStockBatch.id,
            },
            include: { Order: true },
        });
        const blockedOrderIds = Array.from(new Set(stockRecords
            .filter((rec) => !!rec.Order?.id &&
            !!rec.Order.orderStatusTypeId &&
            BLOCKED_ORDER_STATUS_TYPE_IDS.has(rec.Order.orderStatusTypeId))
            .map((rec) => rec.Order.id)));
        // If any record is linked to an order whose status is blocked, do not allow delete
        const hasBlockedOrder = blockedOrderIds.length > 0;
        // const hasBlockedOrder = false;
        if (hasBlockedOrder) {
            //send error with associated order ids
            return res.status(400).json({
                associatedOrderIds: blockedOrderIds,
                message: "Cannot delete stock batch until associated order(s) are loaded or deleted!",
            });
        }
        // Delete related stock records first
        await prisma_1.prisma.stockRecord.deleteMany({
            where: { stockBatchId: existingStockBatch.id },
        });
        // Then delete the stock batch
        await prisma_1.prisma.stockBatch.delete({
            where: { id },
        });
        res.json({ message: "Stock batch deleted successfully" });
    }
    catch (error) {
        console.error("Error deleting stock:\n", error);
        res.status(500).json({ message: "Internal server error" });
    }
};
exports.deleteStockBatch = deleteStockBatch;
// Archive/Unarchive stock
const toggleStockArchive = async (req, res) => {
    try {
        const { id } = req.params;
        const { isArchived } = req.body;
        // Check if stock exists
        const existingStockBatch = await prisma_1.prisma.stockBatch.findUnique({
            where: { id },
        });
        if (!existingStockBatch) {
            return res.status(404).json({ message: "Stock not found" });
        }
        const stockBatch = await prisma_1.prisma.stockBatch.update({
            where: { id },
            data: { isArchived },
            include: {
                product: {
                    include: {
                        Category: true,
                    },
                },
            },
        });
        res.json({ stockBatch });
    }
    catch (error) {
        console.error("Error toggling stock archive:\n", error);
        res.status(500).json({ message: "Internal server error" });
    }
};
exports.toggleStockArchive = toggleStockArchive;
// Get stock statistics
const getStockStats = async (req, res) => {
    try {
        const [totalStockBatches, totalValue, expiredStocks, lowStockCount, archivedStockBatches,] = await Promise.all([
            prisma_1.prisma.stockBatch.count(),
            prisma_1.prisma.stockBatch.aggregate({
                _sum: {
                    stockQuantity: true,
                },
            }),
            prisma_1.prisma.stockBatch.count({
                where: {
                    expiryDate: { lt: new Date() },
                },
            }),
            prisma_1.prisma.stockBatch.count({
                where: {
                    stockQuantity: { lte: 10 }, // Example threshold
                },
            }),
            prisma_1.prisma.stockBatch.count({
                where: {
                    isArchived: true,
                },
            }),
        ]);
        // Calculate total inventory value
        const stocksWithProducts = await prisma_1.prisma.stockBatch.findMany({
            include: {
                product: {
                    select: {
                        mrp: true,
                    },
                },
            },
        });
        const totalInventoryValue = stocksWithProducts.reduce((sum, stock) => sum + (stock.product.mrp * stock.stockQuantity), 0);
        res.json({
            stats: {
                totalStockBatches,
                totalQuantity: totalValue._sum.stockQuantity || 0,
                totalInventoryValue,
                expiredStocks,
                lowStockCount,
                archivedStockBatches,
                activeStockBatches: totalStockBatches - archivedStockBatches,
            },
        });
    }
    catch (error) {
        console.error("Error fetching stock stats:\n", error);
        res.status(500).json({ message: "Internal server error" });
    }
};
exports.getStockStats = getStockStats;
// Get stock batches by product ID
const getStockBatchesByProductId = async (req, res) => {
    try {
        const { productId } = req.params;
        const { page = 1, limit = 100, isArchived, expired, lowStock, } = req.query;
        // Convert string values to numbers
        const pageNum = parseInt(page, 10) || 1;
        const limitNum = parseInt(limit, 10) || 10;
        const skip = (pageNum - 1) * limitNum;
        // Verify that product exists
        const product = await prisma_1.prisma.product.findUnique({
            where: { id: productId },
            include: {
                Category: {
                    select: {
                        id: true,
                        name: true,
                    },
                },
            },
        });
        if (!product) {
            return res.status(404).json({ message: "Product not found" });
        }
        // Build where clause
        const where = {
            productId: productId,
        };
        if (isArchived !== undefined) {
            where.isArchived = isArchived === 'true';
        }
        if (expired !== undefined) {
            if (expired === 'true') {
                where.expiryDate = { lt: new Date() };
            }
            else {
                where.expiryDate = { gte: new Date() };
            }
        }
        if (lowStock !== undefined && lowStock === 'true') {
            where.AND = [
                { stockQuantity: { gt: 0 } },
                {
                    product: {
                        lowStockLimit: { gt: 0 },
                    },
                },
            ];
            // This is a simplified check - you might want to implement more sophisticated logic
            where.stockQuantity = { lte: 10 }; // Example threshold
        }
        const [stockBatches, total] = await Promise.all([
            prisma_1.prisma.stockBatch.findMany({
                where,
                skip,
                take: limitNum,
                include: {
                    product: {
                        include: {
                            Category: {
                                select: {
                                    id: true,
                                    name: true,
                                },
                            },
                        },
                    },
                    StockRecord: {
                        orderBy: { createdAt: "desc" },
                        take: 5, // Get last 5 stock records
                    },
                },
                orderBy: { createdAt: "desc" },
            }),
            prisma_1.prisma.stockBatch.count({ where }),
        ]);
        // Reserved = quantity assigned to orders that are not yet completed (not "loaded")
        const batchIds = stockBatches.map((b) => b.id);
        let reservedByBatchId = {};
        let reservedOrdersByBatchId = {};
        if (batchIds.length > 0) {
            const assignedRecords = await prisma_1.prisma.stockRecord.findMany({
                where: {
                    reason: "ASSIGNED_TO_ORDER",
                    stockBatchId: { in: batchIds },
                    orderId: { not: null },
                    Order: {
                        orderStatusTypeId: { not: COMPLETED_ORDER_STATUS_TYPE_ID },
                    },
                },
                select: {
                    stockBatchId: true,
                    changeInStock: true,
                    Order: {
                        select: {
                            id: true,
                            customeOrderId: true,
                            orderDate: true,
                            OrderStatusType: {
                                select: {
                                    name: true,
                                },
                            },
                            Customer: {
                                select: {
                                    CustomerDetail: {
                                        select: {
                                            dbName: true,
                                        },
                                        take: 1,
                                    },
                                },
                            },
                        },
                    },
                },
            });
            const perBatchOrderMap = {};
            reservedByBatchId = assignedRecords.reduce((acc, r) => {
                const batchId = r.stockBatchId;
                const qty = Math.abs(r.changeInStock);
                acc[batchId] = (acc[batchId] ?? 0) + qty;
                if (r.Order?.id) {
                    if (!perBatchOrderMap[batchId])
                        perBatchOrderMap[batchId] = {};
                    const existingOrder = perBatchOrderMap[batchId][r.Order.id];
                    if (existingOrder) {
                        existingOrder.reservedQuantity += qty;
                    }
                    else {
                        perBatchOrderMap[batchId][r.Order.id] = {
                            orderId: r.Order.id,
                            orderNo: r.Order.customeOrderId,
                            dbName: r.Order.Customer?.CustomerDetail?.[0]?.dbName ?? null,
                            orderDate: r.Order.orderDate,
                            orderStatusTypeName: r.Order.OrderStatusType?.name ?? null,
                            reservedQuantity: qty,
                        };
                    }
                }
                return acc;
            }, {});
            reservedOrdersByBatchId = Object.fromEntries(Object.entries(perBatchOrderMap).map(([batchId, orderMap]) => {
                const orders = Object.values(orderMap).sort((a, b) => new Date(b.orderDate).getTime() - new Date(a.orderDate).getTime());
                return [batchId, orders];
            }));
        }
        const stockBatchesWithQuantities = stockBatches.map((batch) => {
            const reserved = reservedByBatchId[batch.id] ?? 0;
            const remaining = batch.stockQuantity;
            const inWarehouse = remaining + reserved;
            return {
                ...batch,
                reservedQuantity: reserved,
                inWarehouseQuantity: inWarehouse,
                reservedOrders: reservedOrdersByBatchId[batch.id] ?? [],
            };
        });
        const totalPages = Math.ceil(total / limitNum);
        res.json({
            product,
            stockBatches: stockBatchesWithQuantities,
            pagination: {
                page: pageNum,
                limit: limitNum,
                total,
                totalPages,
                hasNext: pageNum < totalPages,
                hasPrev: pageNum > 1,
            },
        });
    }
    catch (error) {
        console.error("Error fetching stock batches by product ID:\n", error);
        res.status(500).json({ message: "Internal server error" });
    }
};
exports.getStockBatchesByProductId = getStockBatchesByProductId;
// Get stock alerts (expired, low stock, etc.)
const getStockAlerts = async (req, res) => {
    try {
        const [expiredStocks, lowStockItems, expiringSoon] = await Promise.all([
            // Expired stocks
            prisma_1.prisma.stockBatch.findMany({
                where: {
                    expiryDate: { lt: new Date() },
                    isArchived: false,
                },
                include: {
                    product: {
                        select: {
                            name: true,
                            productCode: true,
                        },
                    },
                },
                orderBy: { expiryDate: "asc" },
            }),
            // Low stock items
            prisma_1.prisma.stockBatch.findMany({
                where: {
                    stockQuantity: { lte: 10 }, // Example threshold
                    isArchived: false,
                },
                include: {
                    product: {
                        select: {
                            name: true,
                            productCode: true,
                            lowStockLimit: true,
                        },
                    },
                },
                orderBy: { stockQuantity: "asc" },
            }),
            // Expiring soon (within 30 days)
            prisma_1.prisma.stockBatch.findMany({
                where: {
                    expiryDate: {
                        gte: new Date(),
                        lte: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000), // 30 days from now
                    },
                    isArchived: false,
                },
                include: {
                    product: {
                        select: {
                            name: true,
                            productCode: true,
                        },
                    },
                },
                orderBy: { expiryDate: "asc" },
            }),
        ]);
        res.json({
            alerts: {
                expired: expiredStocks,
                lowStock: lowStockItems,
                expiringSoon,
                totalAlerts: expiredStocks.length + lowStockItems.length + expiringSoon.length,
            },
        });
    }
    catch (error) {
        console.error("Error fetching stock alerts:\n", error);
        res.status(500).json({ message: "Internal server error" });
    }
};
exports.getStockAlerts = getStockAlerts;
//# sourceMappingURL=stockBatch.controller.js.map