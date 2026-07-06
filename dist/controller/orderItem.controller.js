"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.getOrderItemStats = exports.deleteOrderItem = exports.updateOrderItem = exports.getCustomerProductOrderHistory = exports.getProducOrderHistory = exports.getOrderItems = exports.createOrderItem = void 0;
const prisma_1 = require("../lib/prisma");
const stockRecordChangeMeta_1 = require("../lib/stockRecordChangeMeta");
const COMPLETED_ORDER_STATUS_TYPE_ID = "699fac111dcdb78a50623ee9";
// Create a new order item
const createOrderItem = async (req, res) => {
    try {
        const { orderId, productId, quantity, customerId, orderCompleted = false, } = req.body;
        // Check if order exists
        const order = await prisma_1.prisma.order.findUnique({
            where: { id: orderId },
        });
        if (!order) {
            return res.status(404).json({ message: "Order not found" });
        }
        // Check if customer exists
        if (customerId) {
            const customer = await prisma_1.prisma.user.findUnique({
                where: { id: customerId },
            });
            if (!customer) {
                return res.status(404).json({ message: "Customer not found" });
            }
        }
        // Check if product exists
        const product = await prisma_1.prisma.product.findUnique({
            where: { id: productId },
        });
        if (!product) {
            return res.status(404).json({ message: "Product not found" });
        }
        // Calculate current stock from stock records
        const stockRecords = await prisma_1.prisma.stockRecord.findMany({
            where: { productId },
        });
        const currentStock = stockRecords.reduce((total, record) => total + record.changeInStock, 0);
        // Check if product has sufficient stock
        if (currentStock < quantity) {
            return res.status(400).json({
                message: `Insufficient stock. Available: ${currentStock}, Requested: ${quantity}`
            });
        }
        // Create order item
        const orderItem = await prisma_1.prisma.orderItem.create({
            data: {
                orderId,
                productId,
                quantity,
                customerId,
                orderCompleted,
            },
            include: {
                Order: true,
                Product: {
                    include: {
                        Category: true,
                    },
                },
                Customer: true,
            },
        });
        res.status(201).json({ orderItem });
    }
    catch (error) {
        console.error("Error creating order item:\n", error);
        res.status(500).json({ message: "Internal server error" });
    }
};
exports.createOrderItem = createOrderItem;
// Get all order items with pagination and filtering
const getOrderItems = async (req, res) => {
    try {
        const { page = "1", limit = "10", orderId, productId, orderCompleted, } = req.query;
        // Convert string parameters to numbers
        const pageNum = parseInt(page, 10);
        const limitNum = parseInt(limit, 10);
        // Validate parameters
        if (isNaN(pageNum) || isNaN(limitNum) || pageNum < 1 || limitNum < 1) {
            return res.status(400).json({
                message: "Invalid pagination parameters. Page and limit must be positive numbers."
            });
        }
        const skip = (pageNum - 1) * limitNum;
        // Build where clause
        const where = {};
        if (orderId) {
            where.orderId = orderId;
        }
        if (productId) {
            where.productId = productId;
        }
        if (orderCompleted !== undefined) {
            where.orderCompleted = orderCompleted;
        }
        const [orderItems, total] = await Promise.all([
            prisma_1.prisma.orderItem.findMany({
                where,
                skip,
                take: limitNum,
                include: {
                    Order: true,
                    Product: {
                        include: {
                            Category: true,
                        },
                    },
                    Customer: true,
                },
                orderBy: { createdAt: "desc" },
            }),
            prisma_1.prisma.orderItem.count({ where }),
        ]);
        const totalPages = Math.ceil(total / limitNum);
        res.json({
            orderItems,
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
        console.error("Error fetching order items:\n", error);
        res.status(500).json({ message: "Internal server error" });
    }
};
exports.getOrderItems = getOrderItems;
// Get a single order item by ID
const getProducOrderHistory = async (req, res) => {
    try {
        const { productId } = req.params;
        const productOrderHistory = await prisma_1.prisma.orderItem.findMany({
            where: { productId },
            include: {
                Order: true,
                Product: {
                    include: {
                        Category: true,
                    },
                },
                Customer: {
                    include: {
                        CustomerDetail: true,
                    },
                },
            },
        });
        if (!productOrderHistory) {
            return res.status(404).json({ message: "Product order history not found" });
        }
        res.json({ productOrderHistory });
    }
    catch (error) {
        console.error("Error fetching produc order history:\n", error);
        res.status(500).json({ message: "Internal server error" });
    }
};
exports.getProducOrderHistory = getProducOrderHistory;
function getDateRangeForRange(range) {
    const end = new Date();
    const start = new Date();
    if (range === "3months") {
        start.setMonth(start.getMonth() - 3);
    }
    else if (range === "6months") {
        start.setMonth(start.getMonth() - 6);
    }
    else {
        start.setFullYear(2000, 0, 1);
    }
    start.setHours(0, 0, 0, 0);
    end.setHours(23, 59, 59, 999);
    return { start, end };
}
// Get a history of product order by customer id and product id
const getCustomerProductOrderHistory = async (req, res) => {
    try {
        const { customerId, productId } = req.params;
        const range = req.query.range || "3months";
        const validRanges = ["3months", "6months", "lifetime"];
        const historyRange = validRanges.includes(range) ? range : "3months";
        const conditions = [
            { customerId },
            { productId },
            {
                OR: [
                    { orderCompleted: true },
                    { Order: { orderStatusTypeId: COMPLETED_ORDER_STATUS_TYPE_ID } },
                ],
            },
        ];
        if (historyRange !== "lifetime") {
            const { start, end } = getDateRangeForRange(historyRange);
            conditions.push({
                OR: [
                    { orderDate: { gte: start, lte: end } },
                    { orderDate: null, createdAt: { gte: start, lte: end } },
                ],
            });
        }
        const where = { AND: conditions };
        const customerProductOrderHistory = await prisma_1.prisma.orderItem.findMany({
            where,
            orderBy: { createdAt: "desc" },
        });
        customerProductOrderHistory.sort((a, b) => {
            const dateA = new Date(a.orderDate ?? a.createdAt).getTime();
            const dateB = new Date(b.orderDate ?? b.createdAt).getTime();
            return dateB - dateA;
        });
        res.json({ customerProductOrderHistory });
    }
    catch (error) {
        console.error("Error fetching customer product order history:\n", error);
        res.status(500).json({ message: "Internal server error" });
    }
};
exports.getCustomerProductOrderHistory = getCustomerProductOrderHistory;
// Update an order item
const updateOrderItem = async (req, res) => {
    try {
        const { id } = req.params;
        const updateData = req.body;
        // Check if order item exists
        const existingOrderItem = await prisma_1.prisma.orderItem.findUnique({
            where: { id },
            include: {
                Product: true,
                Order: true,
            },
        });
        if (!existingOrderItem) {
            return res.status(404).json({ message: "Order item not found" });
        }
        const stockChangeDate = existingOrderItem.orderDate ??
            existingOrderItem.Order?.orderDate ??
            (0, stockRecordChangeMeta_1.defaultChangeDateIst)();
        // If quantity is being updated, handle stock changes
        if (updateData.quantity !== undefined) {
            const quantityDifference = updateData.quantity - existingOrderItem.quantity;
            if (quantityDifference > 0) {
                // Calculate current stock from stock records
                const stockRecords = await prisma_1.prisma.stockRecord.findMany({
                    where: { productId: existingOrderItem.productId },
                });
                const currentStock = stockRecords.reduce((total, record) => total + record.changeInStock, 0);
                // Check if product has sufficient stock for increase
                if (currentStock < quantityDifference) {
                    return res.status(400).json({
                        message: `Insufficient stock. Available: ${currentStock}, Additional needed: ${quantityDifference}`
                    });
                }
            }
            // Stock is managed through StockRecord, no direct update needed
            const changeMeta = (0, stockRecordChangeMeta_1.buildStockRecordChangeFields)({
                changeInStock: -quantityDifference,
                changeDate: stockChangeDate,
            });
            // Create stock entry record
            await prisma_1.prisma.stockRecord.create({
                data: {
                    productId: existingOrderItem.productId,
                    changeInStock: -quantityDifference,
                    createdBy: "system", // TODO: Replace with actual user ID when auth is implemented
                    stockBatchId: "default", // TODO: Replace with actual stock batch ID
                    reason: "ASSIGNED_TO_ORDER",
                    orderId: existingOrderItem.orderId,
                    ...changeMeta,
                },
            });
        }
        // Convert date string to Date object if provided
        if (updateData.deliveryDate) {
            updateData.deliveryDate = new Date(updateData.deliveryDate);
        }
        const orderItem = await prisma_1.prisma.orderItem.update({
            where: { id },
            data: updateData,
            include: {
                Order: true,
                Product: {
                    include: {
                        Category: true,
                    },
                },
                Customer: true,
            },
        });
        res.json({ orderItem });
    }
    catch (error) {
        console.error("Error updating order item:\n", error);
        res.status(500).json({ message: "Internal server error" });
    }
};
exports.updateOrderItem = updateOrderItem;
// Delete an order item
const deleteOrderItem = async (req, res) => {
    try {
        const { id } = req.params;
        // Check if order item exists
        const existingOrderItem = await prisma_1.prisma.orderItem.findUnique({
            where: { id },
            include: {
                Product: true,
                Order: true,
            },
        });
        if (!existingOrderItem) {
            return res.status(404).json({ message: "Order item not found" });
        }
        const stockChangeDate = existingOrderItem.orderDate ??
            existingOrderItem.Order?.orderDate ??
            (0, stockRecordChangeMeta_1.defaultChangeDateIst)();
        // Stock is managed through StockRecord, no direct update needed
        const changeMeta = (0, stockRecordChangeMeta_1.buildStockRecordChangeFields)({
            changeInStock: existingOrderItem.quantity,
            changeDate: stockChangeDate,
        });
        // Create stock entry record
        await prisma_1.prisma.stockRecord.create({
            data: {
                productId: existingOrderItem.productId,
                changeInStock: existingOrderItem.quantity,
                createdBy: "system", // TODO: Replace with actual user ID when auth is implemented
                stockBatchId: "default", // TODO: Replace with actual stock batch ID
                reason: "CORRECTION_BY_ADMIN",
                orderId: existingOrderItem.orderId,
                ...changeMeta,
            },
        });
        // Delete the order item
        await prisma_1.prisma.orderItem.delete({
            where: { id },
        });
        res.json({ message: "Order item deleted successfully" });
    }
    catch (error) {
        console.error("Error deleting order item:\n", error);
        res.status(500).json({ message: "Internal server error" });
    }
};
exports.deleteOrderItem = deleteOrderItem;
// Get order item statistics
const getOrderItemStats = async (req, res) => {
    try {
        const [totalOrderItems, completedOrderItems, pendingOrderItems] = await Promise.all([
            prisma_1.prisma.orderItem.count(),
            prisma_1.prisma.orderItem.count({
                where: { orderCompleted: true },
            }),
            prisma_1.prisma.orderItem.count({
                where: { orderCompleted: false },
            }),
        ]);
        const completionRate = totalOrderItems > 0 ? (completedOrderItems / totalOrderItems) * 100 : 0;
        res.json({
            stats: {
                totalOrderItems,
                completedOrderItems,
                pendingOrderItems,
                completionRate: Math.round(completionRate * 100) / 100,
            },
        });
    }
    catch (error) {
        console.error("Error fetching order item stats:\n", error);
        res.status(500).json({ message: "Internal server error" });
    }
};
exports.getOrderItemStats = getOrderItemStats;
//# sourceMappingURL=orderItem.controller.js.map